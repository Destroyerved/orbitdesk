// Taking access away must also end what is already connected, not only block the next attempt.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket as WsClient } from 'ws';
import { OrbitApi, ControlSocket, generateIdentity, openRelay } from '../../packages/protocol/src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-access-'));
const PW = 'Correct-Horse-9-battery';

let proc, owner, friend, friendUser, device, host;

before(async () => {
  proc = spawn(process.execPath, [path.join(here, '..', 'src', 'index.js')], {
    env: { ...process.env, ORBIT_PORT: String(port), ORBIT_DATA: dataDir },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  await new Promise((resolve, reject) => {
    proc.on('message', (m) => m?.t === 'listening' && resolve());
    proc.on('exit', (c) => reject(new Error('server exited ' + c)));
  });

  const o = await new OrbitApi(base).post('/api/auth/register', { email: 'owner@example.com', password: PW });
  owner = new OrbitApi(base, o.token);
  const inv = await owner.post('/api/admin/invites', {});
  const f = await new OrbitApi(base).post('/api/auth/register', { email: 'friend@example.com', password: PW, invite: inv.code });
  friend = new OrbitApi(base, f.token);
  friendUser = f.user;

  const { code } = await owner.post('/api/devices/enroll-code');
  const id = await generateIdentity();
  device = await new OrbitApi(base).post('/api/devices/enroll', { code, name: 'Shared PC', pubkey: id.publicKey });
  host = new ControlSocket(base, device.token);
  await host.ready();
});

after(async () => {
  host?.close();
  if (proc && proc.exitCode === null) await new Promise((r) => { proc.once('exit', r); proc.kill(); });
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
});

/** Connect `api`'s user to the device; resolves once the relay has paired both ends. */
async function openSession(api) {
  const ctl = new ControlSocket(base, api.token);
  const incoming = host.wait('incoming', 5000);
  const s = await ctl.request({ t: 'connect', deviceId: device.deviceId });
  const { ticket, from } = await incoming;
  const client = await openRelay(base, s.ticket);
  const paired = new Promise((r) => { client.onmessage = (e) => JSON.parse(e.data).t === 'peer-joined' && r(); });
  const closed = new Promise((r) => { client.onclose = (e) => r(e.reason); });
  await openRelay(base, ticket);
  await paired;
  return { ctl, closed, from };
}

test('unsharing a device disconnects the person who is using it', async () => {
  await owner.post(`/api/devices/${device.deviceId}/shares`, { email: 'friend@example.com' });
  const s = await openSession(friend);
  const told = s.ctl.wait('devices-changed', 5000);
  await owner.del(`/api/devices/${device.deviceId}/shares/${friendUser.id}`);
  assert.equal(await s.closed, 'This computer is no longer shared with you.');
  await told;
  s.ctl.close();
});

test('unsharing leaves the owner connected', async () => {
  await owner.post(`/api/devices/${device.deviceId}/shares`, { email: 'friend@example.com' });
  const mine = await openSession(owner);
  await owner.del(`/api/devices/${device.deviceId}/shares/${friendUser.id}`);
  const first = await Promise.race([mine.closed, new Promise((r) => setTimeout(r, 400, 'still open'))]);
  assert.equal(first, 'still open');
  mine.ctl.close();
});

test('revoking a login ends the remote sessions it opened, and only its own', async () => {
  const other = await new OrbitApi(base).post('/api/auth/login', { email: 'owner@example.com', password: PW });
  const otherApi = new OrbitApi(base, other.token);
  const s = await openSession(otherApi);

  // Someone else can't revoke it by guessing the id.
  const { sessions } = await otherApi.get('/api/me/sessions');
  const id = sessions.find((x) => x.current).id;
  await friend.del(`/api/me/sessions/${id}`);
  const first = await Promise.race([s.closed, new Promise((r) => setTimeout(r, 400, 'still open'))]);
  assert.equal(first, 'still open');

  await owner.del(`/api/me/sessions/${id}`);
  assert.equal(await s.closed, 'You were signed out.');
  s.ctl.close();
});

test('the host sees the address the proxy reported, not one the caller made up', async () => {
  const ws = new WsClient(`${base.replace('http', 'ws')}/ws`, { headers: { 'X-Forwarded-For': '6.6.6.6, 203.0.113.9' } });
  await new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ t: 'auth', token: owner.token })));
    ws.once('message', resolve);
    ws.on('error', reject);
  });
  const incoming = host.wait('incoming', 5000);
  ws.send(JSON.stringify({ t: 'connect', deviceId: device.deviceId, rid: 1 }));
  assert.equal((await incoming).from.ip, '203.0.113.9');
  ws.close();
});
