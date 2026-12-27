// A real server with real computers on it, for the CLI's tests.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { OrbitApi, ControlSocket, generateIdentity, importIdentityPrivate } from '../../packages/protocol/src/index.js';
import { HostSession } from '../../host/engine/session.js';

const root = path.resolve(import.meta.dirname, '..', '..');
export const cliBin = path.join(root, 'cli', 'bin', 'orbit.js');
export const EMAIL = 'cli@example.com';
export const PASSWORD = 'Correct-Horse-9-battery';

/** @param {{ name:string, online?:boolean, info?:object, sound?:object }[]} computers  @param {string} [accessPassword]  @param {(request:object)=>Promise<object>} [approve]  instead of the box with Allow */
export async function startRig(computers, accessPassword = '', approve = async () => ({ accept: true, viewOnly: false })) {
  const folders = [];
  const folder = (name) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `orbit-cli-${name}-`)); folders.push(d); return d; };
  const port = 20000 + Math.floor(Math.random() * 20000);
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(root, 'server', 'src', 'index.js')], {
    env: { ...process.env, ORBIT_PORT: String(port), ORBIT_DATA: folder('server') }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  await new Promise((resolve, reject) => {
    server.on('message', (m) => m?.t === 'listening' && resolve());
    server.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  });
  const account = await new OrbitApi(base).post('/api/auth/register', { email: EMAIL, password: PASSWORD, name: 'CLI User' });
  const api = new OrbitApi(base, account.token);

  const echo = net.createServer((sock) => { sock.on('error', () => {}); sock.pipe(sock); });
  await new Promise((r) => echo.listen(0, '127.0.0.1', r));
  const echoPort = echo.address().port;

  const controls = [];
  const configs = {}; // each computer's settings, by name, to change them in a test
  const history = []; // what the computers wrote down
  const sessions = []; // every connection to them, the newest last
  const keys = {};
  for (const { name, online = true, info = { hostname: 'cli-host', os: 'Linux' }, sound } of computers) {
    const identity = await generateIdentity();
    const { code } = await api.post('/api/devices/enroll-code');
    const device = await new OrbitApi(base).post('/api/devices/enroll', { code, name, platform: process.platform, pubkey: identity.publicKey });
    keys[device.deviceId] = identity.publicKey;
    if (!online) continue;
    const config = {
      serverUrl: base, deviceName: name, unattended: !!accessPassword, paused: false,
      permissions: { view: true, control: true, clipboard: true, terminal: true, files: true, tunnels: true, power: true, audio: false },
      tunnelTargets: [`127.0.0.1:${echoPort}`],
    };
    configs[name] = config;
    const control = new ControlSocket(base, device.token, { hello: { info } });
    await control.ready();
    const ctx = {
      config, identity: await importIdentityPrivate(identity.privateJwk), token: device.token, sound, changed: () => {},
      ipc: {
        send(ch, arg) { if (ch === 'engine:history') history.push(arg); },
        async invoke(ch, arg) {
          if (ch === 'engine:approve') return approve(arg);
          if (ch === 'engine:checkPin') return arg === accessPassword ? 'ok' : 'bad';
          if (ch === 'engine:sources') return [];
          if (ch === 'engine:trash') { fs.rmSync(arg, { recursive: true, force: true }); return true; }
          if (ch === 'engine:sysinfo') return info;
          return null;
        },
      },
    };
    control.on('incoming', (msg) => { const s = new HostSession(msg, ctx); sessions.push(s); s.run().catch(() => {}); });
    controls.push(control);
  }

  /** A home folder for the CLI, signed in or not. It has connected to the computers before, unless `firstTime`. */
  const home = (signedIn, { firstTime = false } = {}) => {
    const dir = folder('home');
    fs.mkdirSync(path.join(dir, '.orbitdesk'));
    fs.writeFileSync(path.join(dir, '.orbitdesk', 'config.json'), JSON.stringify(signedIn ? { server: base, token: account.token, user: account.user } : { server: base, token: null }));
    if (!firstTime) fs.writeFileSync(path.join(dir, '.orbitdesk', 'known_hosts.json'), JSON.stringify(keys));
    return { dir, env: { ...process.env, HOME: dir, USERPROFILE: dir, ORBIT_NO_UPDATE_CHECK: '1' } };
  };
  const stop = async () => {
    for (const c of controls) c.close();
    echo.close();
    if (server.exitCode === null) await new Promise((r) => { server.once('exit', r); server.kill(); });
    for (const d of folders) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  return { base, api, echoPort, configs, history, sessions, folder, home, stop };
}
