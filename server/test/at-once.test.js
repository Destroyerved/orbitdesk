// Limits have to hold for requests that arrive at the same moment, not only one after the other.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { OrbitApi, ControlSocket, generateIdentity } from '../../packages/protocol/src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-at-once-'));
const PW = 'Correct-Horse-9-battery';
let proc, admin, address = 0;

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

after(async () => {
  if (proc && proc.exitCode === null) await new Promise((r) => { proc.once('exit', r); proc.kill(); });
  try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
});

// Every test comes from an address of its own, so that they don't use up each other's limits.
beforeEach(() => { address++; });

/** Sends them all at once and counts the answers. */
async function atOnce(url, bodies, token) {
  const answers = await Promise.all(bodies.map((body) => fetch(base + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${address}`, ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, ...(await r.json()) }))));
  const count = {};
  for (const a of answers) count[a.status] = (count[a.status] || 0) + 1;
  return { answers, count };
}
const many = (n, body) => Array.from({ length: n }, (_, i) => body(i));

function totp(secret, step) {
  let bits = 0, value = 0; const bytes = [];
  for (const c of secret) { value = (value << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c); bits += 5; if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

test('only one of several first accounts becomes the administrator', async () => {
  const { answers, count } = await atOnce('/api/auth/register', many(4, (i) => ({ email: `first${i}@example.com`, password: PW })));
  assert.deepEqual(count, { 200: 1, 403: 3 });
  const first = answers.find((a) => a.token);
  assert.equal(first.user.role, 'admin');
  admin = new OrbitApi(base, first.token);
});

test('an invite makes one account', async () => {
  const { code } = await admin.post('/api/admin/invites', {});
  const { count } = await atOnce('/api/auth/register', many(5, (i) => ({ email: `guest${i}@example.com`, password: PW, invite: code })));
  assert.deepEqual(count, { 200: 1, 403: 4 });
});

test('sixty passwords at once are eight guesses', async () => {
  const { count } = await atOnce('/api/auth/login', many(60, (i) => ({ email: 'nobody@example.com', password: `guess ${i}` })));
  assert.deepEqual(count, { 401: 8, 429: 52 });
});

test('signing in correctly does not use up the limit', async () => {
  const { user } = await admin.get('/api/me');
  for (let i = 0; i < 4; i++) {
    const { count } = await atOnce('/api/auth/login', many(6, () => ({ email: user.email, password: PW })));
    assert.deepEqual(count, { 200: 6 });
  }
});

test('a sign-in code works once, and guessing it is limited', async () => {
  const { user } = await admin.get('/api/me');
  const { secret } = await admin.post('/api/me/totp/setup');
  // Two codes are needed from within one half minute.
  const left = 30000 - (Date.now() % 30000);
  if (left < 4000) await new Promise((r) => setTimeout(r, left + 50));
  const step = Math.floor(Date.now() / 30000);
  await admin.post('/api/me/totp/enable', { code: totp(secret, step - 1) });

  const same = await atOnce('/api/auth/login', many(6, () => ({ email: user.email, password: PW, totp: totp(secret, step) })));
  assert.deepEqual(same.count, { 200: 1, 401: 5 });

  address = 100;
  const taken = new Set([step, step + 1, step + 2].map((s) => totp(secret, s)));
  const wrong = many(70, (i) => String(100000 + i)).filter((c) => !taken.has(c)).slice(0, 60);
  const guesses = await atOnce('/api/auth/login', wrong.map((code) => ({ email: user.email, password: PW, totp: code })));
  assert.equal(guesses.count[200], undefined);
  assert.ok(guesses.count[401] <= 8, `${guesses.count[401]} codes were tried`);
});

test('changing the password with a wrong one is limited too', async () => {
  const { count } = await atOnce('/api/me/password', many(30, (i) => ({ current: `guess ${i}`, next: PW })), admin.token);
  assert.deepEqual(count, { 401: 10, 429: 20 });
});

test('a sign-in that ran out opens nothing new, also on a socket that was already open', async () => {
  const id = await generateIdentity();
  const { code } = await admin.post('/api/devices/enroll-code');
  const device = await new OrbitApi(base).post('/api/devices/enroll', { code, name: 'PC', pubkey: id.publicKey });
  const pc = new ControlSocket(base, device.token);
  const control = new ControlSocket(base, admin.token);
  await Promise.all([pc.ready(), control.ready()]);
  await control.request({ t: 'connect', deviceId: device.deviceId });

  const db = new DatabaseSync(path.join(dataDir, 'orbitdesk.db'));
  db.exec('PRAGMA busy_timeout = 3000');
  db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1);
  db.close();

  const signedOut = new Promise((r) => control.on('auth-failed', r));
  await assert.rejects(control.request({ t: 'connect', deviceId: device.deviceId }), /sign-in has ended/);
  assert.match(await signedOut, /Sign in again/);
  pc.close();
});
