import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  OrbitApi, ControlSocket, connectToDevice, generateIdentity, importIdentityPrivate,
  openRelay, SecurePipe, Mux, CH, CHUNK_SIZE,
} from '../../packages/protocol/src/index.js';
import { TunnelClient } from '../../packages/protocol/src/node/index.js';
import { HostSession } from '../engine/session.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-host-test-'));
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-host-files-'));

let srvProc;
let api;
let userToken;
let deviceId;
let deviceToken;
let hostIdentity;
let hostControl;
let echoServer;
let echoPort;

const PW = 'Correct-Horse-9-battery';
const testShell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh';

// In-memory PIN verifier with scrypt + lockout matching host/lib/config.js
function makePinStore(initialPin = null) {
  let pinHash = null;
  let fails = [];
  const setPin = (p) => {
    if (!p) { pinHash = null; return; }
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(p, salt, 32, { N: 16384, r: 8, p: 1 });
    pinHash = salt.toString('base64') + ':' + hash.toString('base64');
  };
  if (initialPin) setPin(initialPin);
  return {
    setPin,
    checkPin(pin) {
      const now = Date.now();
      fails = fails.filter((t) => now - t < 10 * 60e3);
      if (fails.length >= 8) return 'locked';
      if (!pinHash) return 'unset';
      const [salt, hash] = pinHash.split(':');
      const got = crypto.scryptSync(String(pin || ''), Buffer.from(salt, 'base64'), 32, { N: 16384, r: 8, p: 1 });
      if (crypto.timingSafeEqual(got, Buffer.from(hash, 'base64'))) return 'ok';
      fails.push(now);
      return 'bad';
    },
  };
}

let hostCtxConfig = {
  serverUrl: base,
  deviceName: 'Test-Host',
  unattended: false,
  paused: false,
  permissions: { view: true, control: true, clipboard: true, terminal: true, files: true, tunnels: true, power: true, audio: false },
  tunnelTargets: [],
};

let approvalBehavior = () => ({ accept: true, viewOnly: false });
let clipboardValue = 'initial clipboard';
let lastPowerAction = null;
let lastInputEvents = [];
let lastSession = null;
const history = [];
const withdrawn = [];
let pinStore = makePinStore('SecretPin123');

before(async () => {
  srvProc = spawn(process.execPath, [path.join(repoRoot, 'server', 'src', 'index.js')], {
    env: { ...process.env, ORBIT_PORT: String(port), ORBIT_DATA: dataDir },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  await new Promise((resolve, reject) => {
    srvProc.on('message', (m) => m?.t === 'listening' && resolve());
    srvProc.on('exit', (c) => reject(new Error('server exited ' + c)));
  });

  const reg = await new OrbitApi(base).post('/api/auth/register', {
    email: 'hosttester@example.com', password: PW, name: 'Host Tester',
  });
  userToken = reg.token;
  api = new OrbitApi(base, userToken);

  hostIdentity = await generateIdentity();
  const { code } = await api.post('/api/devices/enroll-code');
  const dev = await new OrbitApi(base).post('/api/devices/enroll', {
    code, name: 'Test-Host', platform: process.platform, pubkey: hostIdentity.publicKey,
  });
  deviceId = dev.deviceId;
  deviceToken = dev.token;

  // Start local TCP echo server for tunnel tests
  echoServer = net.createServer((sock) => sock.pipe(sock));
  await new Promise((r) => echoServer.listen(0, '127.0.0.1', r));
  echoPort = echoServer.address().port;
  hostCtxConfig.tunnelTargets = [`127.0.0.1:${echoPort}`];

  const identityPrivate = await importIdentityPrivate(hostIdentity.privateJwk);
  hostControl = new ControlSocket(base, deviceToken, { hello: { info: { cpu: 10 } } });
  await hostControl.ready();

  const ctx = {
    get config() { return hostCtxConfig; },
    identity: identityPrivate,
    token: deviceToken,
    ipc: {
      send(ch, ...args) {
        if (ch === 'engine:input') lastInputEvents.push(args[0]);
        if (ch === 'engine:history') history.push(args[0]);
        if (ch === 'engine:withdraw') withdrawn.push(args[0]);
      },
      async invoke(ch, ...args) {
        if (ch === 'engine:approve') return approvalBehavior(args[0]);
        if (ch === 'engine:checkPin') return pinStore.checkPin(args[0]);
        if (ch === 'engine:sources') return [{ id: 'screen:0', name: 'Primary', displayId: '0', primary: true, rect: { x: 0, y: 0, width: 1920, height: 1080 }, scale: 1 }];
        if (ch === 'engine:clipboard') {
          if (args[0] === 'write') { clipboardValue = args[1]; return true; }
          return clipboardValue;
        }
        if (ch === 'engine:power') { lastPowerAction = args[0]; return true; }
        if (ch === 'engine:trash') { fs.rmSync(args[0], { recursive: true, force: true }); return true; }
        if (ch === 'engine:sysinfo') return { hostname: 'test-box', os: 'Linux', cores: 4 };
        return null;
      },
    },
    changed: () => {},
    logSession: (sid, event, detail) => hostControl.send({ t: 'session-log', sid, event, detail }),
  };

  hostControl.on('incoming', (msg) => {
    lastSession = new HostSession(msg, ctx);
    lastSession.run().catch(() => {});
  });
});

after(async () => {
  hostControl?.close();
  await new Promise((r) => echoServer?.close(r));
  await new Promise((r) => {
    if (!srvProc || srvProc.exitCode !== null) return r();
    srvProc.once('exit', r);
    srvProc.kill();
  });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(workDir, { recursive: true, force: true });
});

test('HostSession rejects unauthenticated requests on CTRL, TERM, FILES, and TUNNEL', async () => {
  hostCtxConfig.unattended = false;
  approvalBehavior = () => ({ accept: true, viewOnly: false });

  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const s = await ctl.request({ t: 'connect', deviceId, purpose: 'files' });
  const ws = await openRelay(base, s.ticket);
  const pipe = new SecurePipe(ws, { role: 'client', sid: s.sid });
  await pipe.clientHandshake({ hostPublicKey: s.pubkey });
  const mux = new Mux(pipe);

  await assert.rejects(mux.request(CH.CTRL, { t: 'sysinfo' }), /Not let in yet/);
  await assert.rejects(mux.request(CH.TERM, { t: 'open', cols: 80, rows: 24 }), /Not let in yet/);
  await assert.rejects(mux.request(CH.FILES, { t: 'drives' }), /Not let in yet/);
  await assert.rejects(mux.request(CH.TUNNEL, { t: 'open', id: 1, target: `127.0.0.1:${echoPort}` }), /Not let in yet/);

  mux.close();
  ctl.close();
});

test('unattended PIN auth flow, wrong PIN, and lockout after 8 failures', async () => {
  pinStore = makePinStore('MyStrongPin99');
  hostCtxConfig.unattended = true;

  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();

  // Correct PIN via askPin after one wrong attempt
  let attempts = 0;
  const mux = await connectToDevice({
    server: base,
    control: ctl,
    deviceId,
    purpose: 'desktop',
    askPin: async () => (++attempts === 1 ? 'wrong-pin' : 'MyStrongPin99'),
  });
  assert.equal(attempts, 2);
  assert.equal(mux.host.status, 'ready');
  mux.close();

  // Trigger lockout (8 bad attempts)
  for (let i = 0; i < 2; i++) {
    await assert.rejects(connectToDevice({
      server: base,
      control: ctl,
      deviceId,
      purpose: 'desktop',
      askPin: async () => 'bad-pin',
    }), /Cancelled|Too many wrong passwords/);
  }
  await assert.rejects(connectToDevice({
    server: base,
    control: ctl,
    deviceId,
    purpose: 'desktop',
    pin: 'MyStrongPin99',
  }), /Too many wrong passwords/);

  hostCtxConfig.unattended = false;
  ctl.close();
});

test('password and Allow: the box only opens for the right password, and still decides', async () => {
  pinStore = makePinStore('MyStrongPin99');
  hostCtxConfig.unattended = true;
  hostCtxConfig.allowToo = true;
  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const join = (pin) => connectToDevice({ server: base, control: ctl, deviceId, purpose: 'desktop', pin });
  const boxes = [];

  approvalBehavior = (info) => { boxes.push(info); return { accept: true, viewOnly: false }; };
  await assert.rejects(join('wrong-pin'), { code: 'NEED_PIN' });
  assert.equal(boxes.length, 0);

  approvalBehavior = (info) => { boxes.push(info); return { accept: false, reason: 'No one answered at the host.' }; };
  await assert.rejects(join('MyStrongPin99'), /No one answered/);
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].passwordOk, true);

  approvalBehavior = () => ({ accept: true, viewOnly: true });
  const watching = await join('MyStrongPin99');
  assert.equal(watching.host.control, false);
  watching.close();

  approvalBehavior = () => ({ accept: true, viewOnly: false });
  const using = await join('MyStrongPin99');
  assert.equal(using.host.control, true);
  using.close();

  hostCtxConfig.unattended = false;
  hostCtxConfig.allowToo = false;
  ctl.close();
});

test('interactive approval: view-only blocks input, deny rejects, full-control works', async () => {
  hostCtxConfig.unattended = false;
  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();

  approvalBehavior = () => ({ accept: false, reason: 'Busy right now' });
  await assert.rejects(connectToDevice({ server: base, control: ctl, deviceId, purpose: 'desktop' }), /Busy right now/);

  lastInputEvents = [];
  approvalBehavior = () => ({ accept: true, viewOnly: true });
  const viewMux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'desktop' });
  assert.equal(viewMux.host.control, false);
  viewMux.sendJson(CH.INPUT, ['m', 0.5, 0.5]);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(lastInputEvents.length, 0);
  viewMux.close();

  approvalBehavior = () => ({ accept: true, viewOnly: false });
  const ctrlMux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'desktop' });
  assert.equal(ctrlMux.host.control, true);
  ctrlMux.sendJson(CH.INPUT, ['m', 0.25, 0.75]);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(lastInputEvents[0], ['m', 0.25, 0.75]);

  // Clipboard, sysinfo, power
  await ctrlMux.request(CH.CTRL, { t: 'clipboard:write', text: 'hello from test' });
  assert.equal((await ctrlMux.request(CH.CTRL, { t: 'clipboard:read' })).text, 'hello from test');
  const sys = await ctrlMux.request(CH.CTRL, { t: 'sysinfo' });
  assert.equal(sys.info.hostname, 'test-box');
  await ctrlMux.request(CH.CTRL, { t: 'power', action: 'lock' });
  assert.equal(lastPowerAction, 'lock');

  ctrlMux.close();
  ctl.close();
});

test('File manager round-trip: drives, mkdir, upload, list, download, rename, delete', async () => {
  hostCtxConfig.unattended = false;
  approvalBehavior = () => ({ accept: true, viewOnly: false });

  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const mux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'files' });

  const drives = await mux.request(CH.FILES, { t: 'drives' });
  assert.ok(drives.drives.length >= 1);
  assert.equal(drives.sep, path.sep);

  const subDir = path.join(workDir, 'subdir');
  await mux.request(CH.FILES, { t: 'mkdir', path: subDir });

  // Upload binary payload > 1 chunk (150 KB)
  const payload = crypto.randomBytes(150 * 1024);
  const remoteFile = path.join(subDir, 'sample.bin');
  const upSid = mux.nextStreamId();
  await mux.request(CH.FILES, { t: 'upload:start', sid: upSid, path: remoteFile });
  for (let i = 0; i < payload.length; i += CHUNK_SIZE) {
    mux.sendBin(CH.FILES, upSid, payload.subarray(i, i + CHUNK_SIZE));
    await mux.drain();
  }
  await mux.request(CH.FILES, { t: 'upload:end', sid: upSid });

  const listed = await mux.request(CH.FILES, { t: 'list', path: subDir });
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0].name, 'sample.bin');
  assert.equal(listed.items[0].size, payload.length);

  // Download and compare byte-for-byte
  const dlSid = mux.nextStreamId();
  const chunks = [];
  const dlDone = new Promise((resolve, reject) => {
    mux.on('bin:' + CH.FILES, (sid, chunk) => { if (sid === dlSid) chunks.push(Buffer.from(chunk)); });
    mux.on('json:' + CH.FILES, (m) => {
      if (m.sid !== dlSid) return;
      if (m.t === 'download:end') resolve(Buffer.concat(chunks));
      else if (m.t === 'download:error') reject(new Error(m.error));
    });
  });
  await mux.request(CH.FILES, { t: 'download:start', sid: dlSid, path: remoteFile });
  const downloaded = await dlDone;
  assert.ok(downloaded.equals(payload));

  // Rename and delete
  const renamedFile = path.join(subDir, 'renamed.bin');
  await mux.request(CH.FILES, { t: 'rename', from: remoteFile, to: renamedFile });
  assert.equal(fs.existsSync(renamedFile), true);
  await mux.request(CH.FILES, { t: 'delete', path: renamedFile, trash: false });
  assert.equal(fs.existsSync(renamedFile), false);

  mux.close();
  ctl.close();
});

test('TunnelClient end-to-end echo round-trip and whitelist enforcement', async () => {
  hostCtxConfig.unattended = false;
  approvalBehavior = () => ({ accept: true, viewOnly: false });

  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const mux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'tunnel' });
  const tc = new TunnelClient(mux);

  // Whitelisted target succeeds
  const tcpServer = await tc.listen(0, `127.0.0.1:${echoPort}`);
  const localPort = tcpServer.address().port;

  const echoed = await new Promise((resolve, reject) => {
    const client = net.createConnection({ host: '127.0.0.1', port: localPort }, () => {
      client.write('OrbitDesk-Tunnel-Ping');
    });
    client.on('data', (d) => {
      const s = d.toString();
      client.destroy();
      resolve(s);
    });
    client.on('error', reject);
  });
  assert.equal(echoed, 'OrbitDesk-Tunnel-Ping');

  // Non-whitelisted target is rejected
  const blocked = tc.openStream('127.0.0.1:65432');
  await assert.rejects(blocked.opened, /does not allow tunnels to/);

  tcpServer.close();
  mux.close();
  ctl.close();
});

test('Terminal round-trip spawns shell, runs command, resizes, and closes', async () => {
  hostCtxConfig.unattended = false;
  approvalBehavior = () => ({ accept: true, viewOnly: false });

  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const mux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'shell' });

  const sid = mux.nextStreamId();
  let output = '';
  const gotMarker = new Promise((resolve) => {
    mux.on('bin:' + CH.TERM, (id, data) => {
      if (id === sid) {
        output += Buffer.from(data).toString('utf8');
        if (output.includes('ORBIT_SHELL_OK')) resolve();
      }
    });
  });

  await mux.request(CH.TERM, { t: 'open', sid, cols: 80, rows: 24, shell: testShell });
  mux.sendJson(CH.TERM, { t: 'resize', sid, cols: 100, rows: 30 });
  mux.sendBin(CH.TERM, sid, Buffer.from('echo ORBIT_SHELL_OK\r'));
  await gotMarker;
  assert.match(output, /ORBIT_SHELL_OK/);

  mux.sendJson(CH.TERM, { t: 'close', sid });
  mux.close();
  ctl.close();
});

test('switching permissions off ends running shells and tunnels and tells the viewer', { timeout: 20000 }, async () => {
  hostCtxConfig.unattended = false;
  approvalBehavior = () => ({ accept: true, viewOnly: false });
  const allowed = hostCtxConfig.permissions;

  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const mux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'shell' });
  const session = lastSession;
  const tunnelMux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'tunnel' });
  const tunnelSession = lastSession;

  const sid = mux.nextStreamId();
  await mux.request(CH.TERM, { t: 'open', sid, cols: 80, rows: 24, shell: testShell });
  const tunnel = new TunnelClient(tunnelMux).openStream(`127.0.0.1:${echoPort}`);
  await tunnel.opened;
  assert.equal(session.terminals.size, 1);
  assert.equal(tunnelSession.tunnels.size, 1);

  const told = new Promise((r) => mux.on('json:' + CH.CTRL, (m) => m.t === 'permissions' && r(m.permissions)));
  const exits = [];
  mux.on('json:' + CH.TERM, (m) => m.t === 'exit' && exits.push(m));
  const tunnelClosed = new Promise((r) => tunnel.once('end', r));
  tunnel.resume();

  try {
    hostCtxConfig.permissions = { ...allowed, terminal: false, tunnels: false, control: false };
    session.configChanged();
    tunnelSession.configChanged();

    const perms = await told;
    assert.equal(perms.terminal, false);
    await tunnelClosed;
    assert.equal(session.terminals.size, 0);
    assert.equal(tunnelSession.tunnels.size, 0);
    await assert.rejects(mux.request(CH.TERM, { t: 'open', cols: 80, rows: 24 }), /turned off on that computer/);

    await new Promise((r) => setTimeout(r, 500)); // the killed shell must not report a second exit
    assert.deepEqual(exits, [{ t: 'exit', sid, code: null, reason: 'disabled' }]);
  } finally {
    hostCtxConfig.permissions = allowed;
    mux.close();
    tunnelMux.close();
    ctl.close();
  }
});

/** What someone gets when they ask for everything, whatever their app would offer them. */
async function tryEverything(mux) {
  const file = path.join(workDir, 'untouched.txt');
  fs.writeFileSync(file, 'x');
  const got = [];
  const ask = async (name, ch, msg) => { try { await mux.request(ch, msg, 8000); got.push(name); } catch {} };
  await ask('shell', CH.TERM, { t: 'open', cols: 80, rows: 24, shell: testShell });
  await ask('files', CH.FILES, { t: 'list', path: workDir });
  await ask('files', CH.FILES, { t: 'delete', path: file });
  await ask('tunnel', CH.TUNNEL, { t: 'open', id: 900, target: `127.0.0.1:${echoPort}` });
  await ask('clipboard', CH.CTRL, { t: 'clipboard:read' });
  await ask('clipboard', CH.CTRL, { t: 'clipboard:write', text: 'changed' });
  await ask('power', CH.CTRL, { t: 'power', action: 'lock' });
  await ask('screen', CH.CTRL, { t: 'screen:sources' });
  lastInputEvents = [];
  mux.sendJson(CH.INPUT, ['m', 0.5, 0.5]);
  await new Promise((r) => setTimeout(r, 80));
  if (lastInputEvents.length) got.push('input');
  if (!fs.existsSync(file)) got.push('deleted');
  return [...new Set(got)].sort();
}

test('a connection may only be used for what the box at the PC said', { timeout: 30000 }, async () => {
  hostCtxConfig.unattended = false;
  approvalBehavior = () => ({ accept: true, viewOnly: false });
  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const may = {
    desktop: ['clipboard', 'input', 'power', 'screen'],
    shell: ['shell'],
    files: ['deleted', 'files'],
    tunnel: ['tunnel'],
  };
  for (const [purpose, expected] of Object.entries(may)) {
    const mux = await connectToDevice({ server: base, control: ctl, deviceId, purpose });
    assert.deepEqual(await tryEverything(mux), expected, purpose);
    mux.close();
  }
  ctl.close();
});

test('someone who may only watch gets the screen and nothing else', { timeout: 20000 }, async () => {
  hostCtxConfig.unattended = false;
  approvalBehavior = () => ({ accept: true, viewOnly: true });
  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const mux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'desktop' });
  assert.deepEqual(Object.keys(mux.host.permissions).filter((k) => mux.host.permissions[k]), ['view']);
  lastPowerAction = null;
  clipboardValue = 'private';
  assert.deepEqual(await tryEverything(mux), ['screen']);
  assert.equal(lastPowerAction, null);
  assert.equal(clipboardValue, 'private');
  await assert.rejects(mux.request(CH.CTRL, { t: 'clipboard:read' }), /only watch/);
  mux.close();
  ctl.close();
});

test('one connection opens one box, and leaving takes it back', async () => {
  hostCtxConfig.unattended = false;
  let boxes = 0;
  let answer;
  approvalBehavior = () => { boxes++; return new Promise((r) => { answer = r; }); };
  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const s = await ctl.request({ t: 'connect', deviceId, purpose: 'desktop' });
  const pipe = new SecurePipe(await openRelay(base, s.ticket), { role: 'client', sid: s.sid });
  await pipe.clientHandshake({ hostPublicKey: s.pubkey });
  const mux = new Mux(pipe);
  mux.request(CH.CTRL, { t: 'auth' }).catch(() => {});
  for (let i = 0; i < 20; i++) await assert.rejects(mux.request(CH.CTRL, { t: 'auth' }), /still deciding/);
  assert.equal(boxes, 1);

  const session = lastSession;
  history.length = 0;
  mux.close();
  await new Promise((r) => session.pipe?.on('close', r) ?? r());
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(withdrawn.includes(s.sid));
  answer({ accept: true, viewOnly: false }); // too late
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(session.ready, false);
  assert.deepEqual(history, []);
  ctl.close();
});

test('the visitor reads why the PC ended the connection', async () => {
  approvalBehavior = () => ({ accept: true, viewOnly: false });
  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  const mux = await connectToDevice({ server: base, control: ctl, deviceId, purpose: 'files' });
  const ended = new Promise((r) => mux.on('close', r));
  lastSession.close('Someone at that computer ended the connection.');
  assert.equal(await ended, 'Someone at that computer ended the connection.');
  ctl.close();
});

test('wrong access passwords are written down', async () => {
  pinStore = makePinStore('MyStrongPin99');
  hostCtxConfig.unattended = true;
  history.length = 0;
  const ctl = new ControlSocket(base, userToken);
  await ctl.ready();
  await assert.rejects(connectToDevice({ server: base, control: ctl, deviceId, pin: 'a-wrong-one' }), { code: 'NEED_PIN' });
  assert.deepEqual(history.map((e) => [e.event, e.email]), [['wrong_password', 'hosttester@example.com']]);
  await new Promise((r) => setTimeout(r, 100));
  const { events } = await api.get('/api/me/audit');
  const logged = events.find((e) => e.event === 'session.wrong_password');
  assert.equal(logged.device_id, deviceId);
  assert.ok(!JSON.stringify(events).includes('a-wrong-one'));
  hostCtxConfig.unattended = false;
  ctl.close();
});
