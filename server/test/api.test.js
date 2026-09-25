import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { OrbitApi, ControlSocket, generateIdentity } from '../../packages/protocol/src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-test-'));
let proc;

function totp(secret) {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0; const bytes = [];
  for (const c of secret) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = crypto.createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

before(async () => {
  proc = spawn(process.execPath, [path.join(here, '..', 'src', 'index.js')], {
    env: { ...process.env, ORBIT_PORT: String(port), ORBIT_DATA: dataDir },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  await new Promise((resolve, reject) => {
    proc.on('message', (m) => m?.t === 'listening' && resolve());
    proc.on('exit', (c) => reject(new Error('server exited ' + c)));
  });
});

const stop = (p) => new Promise((r) => { if (!p || p.exitCode !== null) return r(); p.once('exit', r); p.kill(); });
const rm = (d) => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {} };

after(async () => { await stop(proc); rm(dataDir); });

const PW = 'Correct-Horse-9-battery';

test('first account becomes admin, registration then needs an invite', async () => {
  const api = new OrbitApi(base);
  assert.equal((await api.get('/api/config')).setupRequired, true);
  const r = await api.post('/api/auth/register', { email: 'owner@example.com', password: PW, name: 'Owner' });
  assert.equal(r.user.role, 'admin');
  assert.match(r.token, /^ods_/);
  await assert.rejects(api.post('/api/auth/register', { email: 'x@example.com', password: PW }), /invite code/);
  await assert.rejects(api.post('/api/auth/register', { email: 'y@example.com', password: 'short' }), /invite|characters/);
});

test('login, weak-password rejection, 2FA enrollment and 2FA login', async () => {
  const anon = new OrbitApi(base);
  await assert.rejects(anon.post('/api/auth/login', { email: 'owner@example.com', password: 'nope' }), /Wrong email or password/);
  const { token } = await anon.post('/api/auth/login', { email: 'owner@example.com', password: PW });
  const api = new OrbitApi(base, token);
  const setup = await api.post('/api/me/totp/setup');
  assert.match(setup.qr, /^data:image\/png/);
  await api.post('/api/me/totp/enable', { code: totp(setup.secret) });
  assert.deepEqual(await anon.post('/api/auth/login', { email: 'owner@example.com', password: PW }), { needTotp: true });
  await assert.rejects(anon.post('/api/auth/login', { email: 'owner@example.com', password: PW, totp: '000000' }), /two-factor/);
  await assert.rejects(api.post('/api/me/totp/disable', { password: PW, code: '000000' }), /wrong/);
  // The pre-2FA session keeps working; sessions list shows it as current.
  const { sessions } = await api.get('/api/me/sessions');
  assert.ok(sessions.some((s) => s.current));
});

test('invites, link-code enrollment, sharing, control socket and session tickets', async () => {
  // Separate server instance so this test starts from an empty database.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-test2-'));
  const p2 = 20000 + Math.floor(Math.random() * 20000);
  const b2 = `http://127.0.0.1:${p2}`;
  const srv = spawn(process.execPath, [path.join(here, '..', 'src', 'index.js')], {
    env: { ...process.env, ORBIT_PORT: String(p2), ORBIT_DATA: dir }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  await new Promise((r) => srv.on('message', (m) => m?.t === 'listening' && r()));
  try {
    const { token } = await new OrbitApi(b2).post('/api/auth/register', { email: 'a@example.com', password: PW });
    const api = new OrbitApi(b2, token);

    const inv = await api.post('/api/admin/invites', { role: 'user', days: 1 });
    const friend = await new OrbitApi(b2).post('/api/auth/register', { email: 'friend@example.com', password: PW, invite: inv.code });
    assert.equal(friend.user.role, 'user');

    const { code } = await api.post('/api/devices/enroll-code');
    const id = await generateIdentity();
    const dev = await new OrbitApi(b2).post('/api/devices/enroll', { code, name: 'Main PC', pubkey: id.publicKey });
    assert.match(dev.token, /^odd_/);
    await assert.rejects(new OrbitApi(b2).post('/api/devices/enroll', { code, name: 'again', pubkey: id.publicKey }), /invalid or expired/);

    // Host comes online â†’ owner sees it online.
    const host = new ControlSocket(b2, dev.token, { hello: { info: { cpu: 3 } } });
    await host.ready();
    const devices = (await api.get('/api/devices')).devices;
    assert.equal(devices.length, 1);
    assert.equal(devices[0].online, true);
    assert.equal(devices[0].pubkey, id.publicKey);

    // Friend cannot see or connect until shared.
    const friendApi = new OrbitApi(b2, friend.token);
    assert.equal((await friendApi.get('/api/devices')).devices.length, 0);
    const fctl = new ControlSocket(b2, friend.token);
    await assert.rejects(fctl.request({ t: 'connect', deviceId: dev.deviceId }), /not found/);
    await api.post(`/api/devices/${dev.deviceId}/shares`, { email: 'friend@example.com' });

    // Owner requests a session â†’ host receives the matching incoming ticket.
    const ctl = new ControlSocket(b2, token);
    const incoming = host.wait('incoming', 5000);
    const s = await ctl.request({ t: 'connect', deviceId: dev.deviceId });
    const inc = await incoming;
    assert.equal(inc.sid, s.sid);
    assert.notEqual(inc.ticket, s.ticket);
    assert.equal(inc.from.email, 'a@example.com');

    // Revoking the device drops it.
    await api.del('/api/devices/' + dev.deviceId);
    assert.equal((await api.get('/api/devices')).devices.length, 0);
    host.close(); ctl.close(); fctl.close();
  } finally {
    await stop(srv);
    rm(dir);
  }
});
