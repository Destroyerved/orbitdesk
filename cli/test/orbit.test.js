import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  OrbitApi, ControlSocket, generateIdentity, importIdentityPrivate,
} from '../../packages/protocol/src/index.js';
import { HostSession } from '../../host/engine/session.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const cliBin = path.join(repoRoot, 'cli', 'bin', 'orbit.js');
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-cli-srv-'));
const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-cli-home-'));
const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-cli-remote-'));
const localWork = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-cli-local-'));

let srvProc;
let hostControl;
let echoServer;
let echoPort;

const PW = 'Correct-Horse-9-battery';

const runCli = (args) => new Promise((resolve, reject) => {
  execFile(process.execPath, [cliBin, ...args], {
    env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir },
    encoding: 'utf8',
    timeout: 15000,
  }, (err, stdout, stderr) => {
    if (err) return reject(Object.assign(err, { stdout, stderr }));
    resolve({ stdout, stderr });
  });
});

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
    email: 'cli@example.com', password: PW, name: 'CLI User',
  });

  const cfgDir = path.join(homeDir, '.orbitdesk');
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({
    server: base,
    token: reg.token,
    user: reg.user,
  }));

  const api = new OrbitApi(base, reg.token);
  const hostIdentity = await generateIdentity();
  const { code } = await api.post('/api/devices/enroll-code');
  const dev = await new OrbitApi(base).post('/api/devices/enroll', {
    code, name: 'CLI-Host', platform: process.platform, pubkey: hostIdentity.publicKey,
  });

  echoServer = net.createServer((sock) => sock.pipe(sock));
  await new Promise((r) => echoServer.listen(0, '127.0.0.1', r));
  echoPort = echoServer.address().port;

  const hostCfg = {
    serverUrl: base,
    deviceName: 'CLI-Host',
    unattended: false,
    paused: false,
    permissions: { view: true, control: true, clipboard: true, terminal: true, files: true, tunnels: true, power: true, audio: false },
    tunnelTargets: [`127.0.0.1:${echoPort}`],
  };

  const identityPrivate = await importIdentityPrivate(hostIdentity.privateJwk);
  hostControl = new ControlSocket(base, dev.token, { hello: { info: { hostname: 'cli-host', os: 'Linux' } } });
  await hostControl.ready();

  const ctx = {
    get config() { return hostCfg; },
    identity: identityPrivate,
    token: dev.token,
    ipc: {
      send() {},
      async invoke(ch, arg) {
        if (ch === 'engine:approve') return { accept: true, viewOnly: false };
        if (ch === 'engine:sources') return [];
        if (ch === 'engine:trash') { fs.rmSync(arg, { recursive: true, force: true }); return true; }
        if (ch === 'engine:sysinfo') return { hostname: 'cli-host', os: 'Linux' };
        return null;
      },
    },
    changed: () => {},
  };
  hostControl.on('incoming', (msg) => new HostSession(msg, ctx).run().catch(() => {}));
});

after(async () => {
  hostControl?.close();
  await new Promise((r) => echoServer?.close(r));
  await new Promise((r) => {
    if (!srvProc || srvProc.exitCode !== null) return r();
    srvProc.once('exit', r);
    srvProc.kill();
  });
  for (const d of [dataDir, homeDir, remoteDir, localWork]) {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('orbit --help, whoami, and devices', async () => {
  const help = await runCli(['--help']);
  assert.match(help.stdout, /OrbitDesk CLI/);

  const who = await runCli(['whoami', '--json']);
  const whoJson = JSON.parse(who.stdout);
  assert.equal(whoJson.user.email, 'cli@example.com');

  const devs = await runCli(['devices', '--json']);
  const devsJson = JSON.parse(devs.stdout);
  assert.equal(devsJson.length, 1);
  assert.equal(devsJson[0].name, 'CLI-Host');
  assert.equal(devsJson[0].online, true);
});

test('a computer is found by its name the way SSH writes it', async () => {
  for (const name of ['cli-host', 'orbit-cli-host', 'CLI Host']) {
    const ls = await runCli(['files', name, 'ls', localWork, '--json']);
    assert.ok(Array.isArray(JSON.parse(ls.stdout).items), name);
  }
});

test('orbit files mkdir, put, ls, get, and rm', async () => {
  const targetSub = path.join(remoteDir, 'cli-sub');
  await runCli(['files', 'CLI-Host', 'mkdir', targetSub]);

  const srcFile = path.join(localWork, 'upload.txt');
  fs.writeFileSync(srcFile, 'hello from orbit cli');
  const remoteFile = path.join(targetSub, 'upload.txt');
  await runCli(['files', 'CLI-Host', 'put', srcFile, remoteFile]);

  const lsOut = await runCli(['files', 'CLI-Host', 'ls', targetSub, '--json']);
  const lsJson = JSON.parse(lsOut.stdout);
  assert.equal(lsJson.items.length, 1);
  assert.equal(lsJson.items[0].name, 'upload.txt');

  const dlFile = path.join(localWork, 'downloaded.txt');
  await runCli(['files', 'CLI-Host', 'get', remoteFile, dlFile]);
  assert.equal(fs.readFileSync(dlFile, 'utf8'), 'hello from orbit cli');

  await runCli(['files', 'CLI-Host', 'rm', remoteFile, '--permanent']);
  assert.equal(fs.existsSync(remoteFile), false);
});

test('orbit tunnel --stdio pipes traffic end-to-end', async () => {
  const child = spawn(process.execPath, [cliBin, 'tunnel', 'CLI-Host', `127.0.0.1:${echoPort}`, '--stdio'], {
    env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const echoed = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('tunnel stdio timeout')); }, 10000);
    child.stdout.on('data', (d) => {
      out += d.toString();
      if (out.includes('SSH-2.0-OrbitTest')) {
        clearTimeout(timer);
        resolve(out);
      }
    });
    child.on('error', reject);
    child.stdin.write('SSH-2.0-OrbitTest\n');
  });

  assert.match(echoed, /SSH-2\.0-OrbitTest/);
  child.kill();
});
