import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { q, db, audit, getSetting, setSetting } from './db.js';
import { config } from './config.js';
import {
  hashPassword, verifyPassword, DUMMY_HASH, passwordProblem, newId, newToken, sha256,
  shortCode, newTotpSecret, verifyTotp, RateLimiter,
} from './security.js';
import { hub } from './hub.js';

export const api = express.Router();
api.use(express.json({ limit: '64kb' }));

// Bearer tokens only (no cookies) → permissive CORS is safe and lets the
// desktop (file://) and mobile (capacitor://) apps call the API.
api.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Orbit-Client');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (res, status, error, extra = {}) => res.status(status).json({ error, ...extra });
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const clientLabel = (req) => String(req.headers['x-orbit-client'] || req.headers['user-agent'] || 'unknown').slice(0, 120);

const loginIp = new RateLimiter({ windowMs: 15 * 60e3, max: 20 });
const loginAccount = new RateLimiter({ windowMs: 15 * 60e3, max: 8 });
const registerIp = new RateLimiter({ windowMs: 60 * 60e3, max: 10 });
const sensitive = new RateLimiter({ windowMs: 15 * 60e3, max: 10 });

// ---------------------------------------------------------------- helpers
export function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, totpEnabled: !!u.totp_enabled, createdAt: u.created_at };
}

function createSession(user, req) {
  const token = newToken('ods_');
  const now = Date.now();
  q('INSERT INTO sessions(id,user_id,token_hash,client,ip,created_at,last_seen,expires_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(newId(), user.id, sha256(token), clientLabel(req), req.ip, now, now, now + config.sessionTtlDays * 864e5);
  return token;
}

export function userFromToken(token) {
  if (!token || !token.startsWith('ods_')) return null;
  const row = q(`SELECT s.id AS sid, s.last_seen, u.* FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ? AND s.expires_at > ?`).get(sha256(token), Date.now());
  if (!row || row.disabled) return null;
  if (Date.now() - row.last_seen > 60e3) q('UPDATE sessions SET last_seen=? WHERE id=?').run(Date.now(), row.sid);
  return row;
}

/** Whether a sign-in that was fine when its socket opened still is. */
export function signInHolds(sessionId) {
  return !!q('SELECT 1 FROM sessions WHERE id=? AND expires_at>?').get(sessionId, Date.now());
}

export function deviceFromToken(token) {
  if (!token || !token.startsWith('odd_')) return null;
  const row = q(`SELECT d.*, u.disabled AS owner_disabled FROM devices d JOIN users u ON u.id = d.user_id
                 WHERE d.token_hash = ?`).get(sha256(token));
  if (!row || row.owner_disabled) return null;
  return row;
}

const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();

function requireUser(req, res, next) {
  const u = userFromToken(bearer(req));
  if (!u) return bad(res, 401, 'Not signed in. Sign in again.');
  req.user = u;
  next();
}

function requireAdmin(req, res, next) {
  requireUser(req, res, () => (req.user.role === 'admin' ? next() : bad(res, 403, 'Only an administrator can do this.')));
}

function requireDevice(req, res, next) {
  const d = deviceFromToken(bearer(req));
  if (!d) return bad(res, 401, 'This server does not know that computer.');
  req.device = d;
  next();
}

/** Devices a user may connect to: their own plus ones shared with them. */
export function accessibleDevice(userId, deviceId) {
  return q(`SELECT d.* FROM devices d WHERE d.id = ? AND (d.user_id = ?
            OR EXISTS (SELECT 1 FROM shares s WHERE s.device_id = d.id AND s.user_id = ?))`).get(deviceId, userId, userId);
}

/** Uses up a sign-in code. The database has the last word, so a code sent twice at the same moment works once. */
function useTotp(user, code) {
  const step = verifyTotp(user.totp_secret, code, user.totp_last_step);
  return !!step && q('UPDATE users SET totp_last_step=? WHERE id=? AND totp_last_step<?').run(step, user.id, step).changes === 1;
}

async function checkCredentials(req, res, { email, password, totp }) {
  const ipKey = req.ip;
  const acctKey = String(email || '').toLowerCase();
  const tooMany = (limit, key) => {
    bad(res, 429, `Too many attempts. Try again in ${Math.ceil(limit.retryAfter(key) / 60)} min.`);
    return null;
  };
  // Checking a password takes a moment, so the attempt counts from the start and is given back when it was right.
  if (!loginIp.take(ipKey)) return tooMany(loginIp, ipKey);
  if (!loginAccount.take(acctKey)) { loginIp.give(ipKey); return tooMany(loginAccount, acctKey); }
  const fine = () => { loginIp.give(ipKey); loginAccount.give(acctKey); };
  const user = q('SELECT * FROM users WHERE email = ?').get(String(email || ''));
  const ok = await verifyPassword(String(password || ''), user ? user.pass_hash : DUMMY_HASH);
  if (!user || !ok || user.disabled) {
    audit('login.failed', { userId: user?.id, ip: req.ip, detail: { email: acctKey } });
    bad(res, 401, ok && user?.disabled ? 'This account is disabled. Ask the person who runs the server.' : 'Wrong email or password.');
    return null;
  }
  if (user.totp_enabled) {
    if (!totp) { fine(); res.json({ needTotp: true }); return null; }
    if (!useTotp(user, totp)) {
      audit('login.failed_2fa', { userId: user.id, ip: req.ip });
      bad(res, 401, 'That code is not right. Use the newest one from your authenticator app.');
      return null;
    }
  }
  fine();
  loginAccount.reset(acctKey);
  return user;
}

// ---------------------------------------------------------------- public
api.get('/config', (req, res) => {
  const users = q('SELECT COUNT(*) AS n FROM users').get().n;
  res.json({
    name: getSetting('serverName'),
    version: config.version,
    setupRequired: users === 0,
    registration: getSetting('registration'),
    publicUrl: config.publicUrl || null,
  });
});

api.get('/downloads', (req, res) => {
  const files = fs.readdirSync(config.downloadsDir, { withFileTypes: true })
    .filter((f) => f.isFile() && !f.name.startsWith('.'))
    .map((f) => {
      const st = fs.statSync(path.join(config.downloadsDir, f.name));
      const n = f.name.toLowerCase();
      // 'host' is the app for a PC. The one with "client" in its name only opened other computers, until 1.6.0.
      const kind = n.endsWith('.apk') ? 'android' : n.endsWith('.tgz') ? 'cli' : /\.(exe|deb|appimage)$/.test(n) && !n.includes('client') ? 'host' : 'other';
      return { name: f.name, size: st.size, updated: st.mtimeMs, kind, url: '/downloads/' + encodeURIComponent(f.name) };
    })
    .sort((a, b) => b.updated - a.updated);
  res.json({ files });
});

// ---------------------------------------------------------------- auth
api.post('/auth/register', wrap(async (req, res) => {
  if (registerIp.blocked(req.ip)) return bad(res, 429, 'Too many accounts were created from this address. Try again in an hour.');
  const { email, password, name, invite } = req.body || {};
  const cleanEmail = String(email || '').trim();
  /** Whether this account may be made right now: { role, invite } or { status, error }. */
  const admission = () => {
    const first = q('SELECT COUNT(*) AS n FROM users').get().n === 0;
    const mode = getSetting('registration');
    let row = null;
    if (!first && mode === 'closed') return { status: 403, error: 'This server does not take new accounts.' };
    if (!first && mode === 'invite') {
      row = invite && q('SELECT * FROM invites WHERE code_hash=? AND used_by IS NULL AND expires_at>?')
        .get(sha256(String(invite).trim().toUpperCase()), Date.now());
      if (!row) return { status: 403, error: 'You need a valid invite code to create an account here.' };
    }
    if (!EMAIL_RE.test(cleanEmail)) return { status: 400, error: 'Enter a valid email address.' };
    const problem = passwordProblem(password);
    if (problem) return { status: 400, error: problem };
    if (q('SELECT 1 FROM users WHERE email=?').get(cleanEmail)) return { status: 409, error: 'There is already an account with this email. Sign in instead.' };
    return { role: first ? 'admin' : (row?.role || 'user'), invite: row };
  };
  const early = admission();
  if (early.error) return bad(res, early.status, early.error);
  registerIp.hit(req.ip);
  const passHash = await hashPassword(password);
  // Hashing took a moment. Someone else may have used the invite, or become the first account, since then.
  const may = admission();
  if (may.error) return bad(res, may.status, may.error);

  const user = {
    id: newId(), email: cleanEmail, name: String(name || cleanEmail.split('@')[0]).trim().slice(0, 60),
    pass_hash: passHash,
    role: may.role,
    created_at: Date.now(),
  };
  q('INSERT INTO users(id,email,name,pass_hash,role,created_at) VALUES(?,?,?,?,?,?)')
    .run(user.id, user.email, user.name, user.pass_hash, user.role, user.created_at);
  if (may.invite) q('UPDATE invites SET used_by=? WHERE code_hash=?').run(user.id, may.invite.code_hash);
  audit('account.created', { userId: user.id, ip: req.ip, detail: { role: user.role } });
  res.json({ token: createSession(user, req), user: publicUser(user) });
}));

api.post('/auth/login', wrap(async (req, res) => {
  const user = await checkCredentials(req, res, req.body || {});
  if (!user) return;
  audit('login', { userId: user.id, ip: req.ip, detail: { client: clientLabel(req) } });
  res.json({ token: createSession(user, req), user: publicUser(user) });
}));

api.post('/auth/logout', requireUser, (req, res) => {
  q('DELETE FROM sessions WHERE id=?').run(req.user.sid);
  hub.revokeUserSession(req.user.sid);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- account
api.get('/me', requireUser, (req, res) => res.json({ user: publicUser(req.user) }));

api.patch('/me', requireUser, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return bad(res, 400, 'Type a name first.');
  q('UPDATE users SET name=? WHERE id=?').run(name, req.user.id);
  res.json({ ok: true });
});

api.post('/me/password', requireUser, wrap(async (req, res) => {
  if (!sensitive.take(req.user.id)) return bad(res, 429, 'Too many attempts. Try again in a few minutes.');
  const { current, next: nextPw } = req.body || {};
  if (!(await verifyPassword(String(current || ''), req.user.pass_hash))) return bad(res, 401, 'The current password is wrong.');
  sensitive.give(req.user.id);
  const problem = passwordProblem(nextPw);
  if (problem) return bad(res, 400, problem);
  const others = q('SELECT id FROM sessions WHERE user_id=? AND id<>?').all(req.user.id, req.user.sid);
  q('UPDATE users SET pass_hash=? WHERE id=?').run(await hashPassword(nextPw), req.user.id);
  q('DELETE FROM sessions WHERE user_id=? AND id<>?').run(req.user.id, req.user.sid);
  others.forEach((s) => hub.revokeUserSession(s.id));
  audit('account.password_changed', { userId: req.user.id, ip: req.ip });
  res.json({ ok: true });
}));

api.post('/me/totp/setup', requireUser, wrap(async (req, res) => {
  if (req.user.totp_enabled) return bad(res, 400, 'Two-step sign-in is already on.');
  const secret = newTotpSecret();
  q('UPDATE users SET totp_secret=? WHERE id=?').run(secret, req.user.id);
  const label = encodeURIComponent(`${getSetting('serverName')}:${req.user.email}`);
  const otpauth = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(getSetting('serverName'))}&period=30&digits=6`;
  res.json({ secret, otpauth, qr: await QRCode.toDataURL(otpauth, { margin: 1, width: 240 }) });
}));

api.post('/me/totp/enable', requireUser, (req, res) => {
  if (!req.user.totp_secret) return bad(res, 400, 'Press Set up first.');
  const step = verifyTotp(req.user.totp_secret, req.body?.code);
  if (!step) return bad(res, 400, 'That code is not right. If it keeps failing, check that the time on your phone is correct.');
  q('UPDATE users SET totp_enabled=1, totp_last_step=? WHERE id=?').run(step, req.user.id);
  audit('account.2fa_enabled', { userId: req.user.id, ip: req.ip });
  res.json({ ok: true });
});

api.post('/me/totp/disable', requireUser, wrap(async (req, res) => {
  if (!sensitive.take(req.user.id)) return bad(res, 429, 'Too many attempts. Try again in a few minutes.');
  const okPw = await verifyPassword(String(req.body?.password || ''), req.user.pass_hash);
  if (!okPw || !req.user.totp_enabled || !useTotp(req.user, req.body?.code)) return bad(res, 401, 'The password or the code is wrong.');
  sensitive.give(req.user.id);
  q('UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?').run(req.user.id);
  audit('account.2fa_disabled', { userId: req.user.id, ip: req.ip });
  res.json({ ok: true });
}));

api.get('/me/sessions', requireUser, (req, res) => {
  const rows = q('SELECT id, client, ip, created_at, last_seen FROM sessions WHERE user_id=? AND expires_at>? ORDER BY last_seen DESC')
    .all(req.user.id, Date.now());
  res.json({ sessions: rows.map((r) => ({ ...r, current: r.id === req.user.sid })) });
});

api.delete('/me/sessions/:id', requireUser, (req, res) => {
  const removed = q('DELETE FROM sessions WHERE id=? AND user_id=?').run(req.params.id, req.user.id);
  if (removed.changes) hub.revokeUserSession(req.params.id);
  res.json({ ok: true });
});

api.post('/me/sessions/revoke-others', requireUser, (req, res) => {
  const others = q('SELECT id FROM sessions WHERE user_id=? AND id<>?').all(req.user.id, req.user.sid);
  q('DELETE FROM sessions WHERE user_id=? AND id<>?').run(req.user.id, req.user.sid);
  others.forEach((s) => hub.revokeUserSession(s.id));
  res.json({ ok: true, revoked: others.length });
});

api.get('/me/audit', requireUser, (req, res) => {
  const rows = q(`SELECT a.*, d.name AS device_name FROM audit a LEFT JOIN devices d ON d.id = a.device_id
                  WHERE a.user_id = ? OR a.device_id IN (SELECT id FROM devices WHERE user_id = ?)
                  ORDER BY a.ts DESC LIMIT 300`).all(req.user.id, req.user.id);
  res.json({ events: rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })) });
});

// ---------------------------------------------------------------- devices
function deviceView(d, userId) {
  const live = hub.deviceState(d.id);
  return {
    id: d.id, name: d.name, platform: d.platform, pubkey: d.pubkey,
    owner: d.user_id === userId, ownerEmail: d.owner_email,
    createdAt: d.created_at, lastSeen: live.online ? Date.now() : d.last_seen,
    online: live.online, info: live.info || (d.info ? JSON.parse(d.info) : null),
    activeSessions: live.sessions,
  };
}

api.get('/devices', requireUser, (req, res) => {
  const rows = q(`SELECT d.*, u.email AS owner_email FROM devices d JOIN users u ON u.id = d.user_id
                  WHERE d.user_id = ? OR d.id IN (SELECT device_id FROM shares WHERE user_id = ?)
                  ORDER BY d.name COLLATE NOCASE`).all(req.user.id, req.user.id);
  res.json({ devices: rows.map((d) => deviceView(d, req.user.id)) });
});

api.patch('/devices/:id', requireUser, (req, res) => {
  const d = q('SELECT * FROM devices WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!d) return bad(res, 404, 'This computer was not found.');
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return bad(res, 400, 'Type a name first.');
  q('UPDATE devices SET name=? WHERE id=?').run(name, d.id);
  hub.notifyDevice(d.id, { t: 'renamed', name });
  res.json({ ok: true });
});

api.delete('/devices/:id', requireUser, (req, res) => {
  const d = q('SELECT * FROM devices WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!d) return bad(res, 404, 'This computer was not found.');
  hub.notifyDevice(d.id, { t: 'revoked' });
  hub.dropDevice(d.id);
  q('DELETE FROM devices WHERE id=?').run(d.id);
  audit('device.removed', { userId: req.user.id, deviceId: d.id, ip: req.ip, detail: { name: d.name } });
  res.json({ ok: true });
});

api.get('/devices/:id/shares', requireUser, (req, res) => {
  const d = q('SELECT * FROM devices WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!d) return bad(res, 404, 'This computer was not found.');
  res.json({ shares: q('SELECT u.id, u.email, u.name, s.created_at FROM shares s JOIN users u ON u.id=s.user_id WHERE s.device_id=?').all(d.id) });
});

api.post('/devices/:id/shares', requireUser, (req, res) => {
  const d = q('SELECT * FROM devices WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!d) return bad(res, 404, 'This computer was not found.');
  const u = q('SELECT * FROM users WHERE email=?').get(String(req.body?.email || '').trim());
  if (!u) return bad(res, 404, 'Nobody on this server has that email.');
  if (u.id === req.user.id) return bad(res, 400, 'This computer is already yours.');
  q('INSERT OR IGNORE INTO shares(device_id,user_id,created_at) VALUES(?,?,?)').run(d.id, u.id, Date.now());
  audit('device.shared', { userId: req.user.id, deviceId: d.id, ip: req.ip, detail: { with: u.email } });
  hub.notifyUser(u.id, { t: 'devices-changed' });
  res.json({ ok: true });
});

api.delete('/devices/:id/shares/:uid', requireUser, (req, res) => {
  const d = q('SELECT * FROM devices WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!d) return bad(res, 404, 'This computer was not found.');
  const removed = q('DELETE FROM shares WHERE device_id=? AND user_id=?').run(d.id, req.params.uid);
  if (removed.changes) {
    hub.dropUserDeviceSessions(req.params.uid, d.id);
    hub.notifyUser(req.params.uid, { t: 'devices-changed' });
    audit('device.unshared', { userId: req.user.id, deviceId: d.id, ip: req.ip, detail: { user: req.params.uid } });
  }
  res.json({ ok: true });
});

/** Short-lived code to link a new host PC without typing your password on it. */
api.post('/devices/enroll-code', requireUser, (req, res) => {
  const code = shortCode(8);
  const expires = Date.now() + 10 * 60e3;
  q('DELETE FROM enroll_codes WHERE expires_at < ?').run(Date.now());
  q('INSERT INTO enroll_codes(code_hash,user_id,expires_at) VALUES(?,?,?)').run(sha256(code), req.user.id, expires);
  res.json({ code, expires });
});

api.post('/devices/enroll', wrap(async (req, res) => {
  const b = req.body || {};
  let user;
  if (b.code) {
    if (loginIp.blocked(req.ip)) return bad(res, 429, 'Too many attempts. Try again in a few minutes.');
    const row = q('SELECT * FROM enroll_codes WHERE code_hash=? AND expires_at>?').get(sha256(String(b.code).trim().toUpperCase()), Date.now());
    if (!row) { loginIp.hit(req.ip); return bad(res, 401, 'That code is wrong or has expired. Get a new one with Add a computer.'); }
    q('DELETE FROM enroll_codes WHERE code_hash=?').run(row.code_hash);
    user = q('SELECT * FROM users WHERE id=? AND disabled=0').get(row.user_id);
  } else {
    user = await checkCredentials(req, res, b);
    if (!user) return;
  }
  if (!user) return bad(res, 401, 'This account is no longer available.');

  // Validate the host identity key is a real P-256 public key.
  try {
    await crypto.subtle.importKey('raw', Buffer.from(String(b.pubkey), 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  } catch { return bad(res, 400, 'This computer sent a key the server cannot read.'); }

  const token = newToken('odd_');
  const id = newId();
  const name = String(b.name || 'My PC').trim().slice(0, 60);
  q('INSERT INTO devices(id,user_id,name,platform,pubkey,token_hash,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(id, user.id, name, String(b.platform || 'windows').slice(0, 30), String(b.pubkey), sha256(token), Date.now());
  audit('device.enrolled', { userId: user.id, deviceId: id, ip: req.ip, detail: { name } });
  hub.notifyUser(user.id, { t: 'devices-changed' });
  res.json({ deviceId: id, token, name, owner: { email: user.email, name: user.name }, serverName: getSetting('serverName') });
}));

api.get('/device/self', requireDevice, (req, res) => {
  const owner = q('SELECT email, name FROM users WHERE id=?').get(req.device.user_id);
  res.json({ id: req.device.id, name: req.device.name, owner });
});

api.post('/device/self/unlink', requireDevice, (req, res) => {
  hub.dropDevice(req.device.id);
  q('DELETE FROM devices WHERE id=?').run(req.device.id);
  audit('device.unlinked', { userId: req.device.user_id, deviceId: req.device.id, ip: req.ip });
  hub.notifyUser(req.device.user_id, { t: 'devices-changed' });
  res.json({ ok: true });
});

api.get('/ice', (req, res) => {
  const d = deviceFromToken(bearer(req));
  if (!d && !userFromToken(bearer(req))) return bad(res, 401, 'Not signed in.');
  res.json({ iceServers: JSON.parse(getSetting('iceServers')) });
});

// ---------------------------------------------------------------- admin
api.get('/admin/users', requireAdmin, (req, res) => {
  const rows = q(`SELECT u.*, (SELECT COUNT(*) FROM devices d WHERE d.user_id=u.id) AS devices,
                  (SELECT MAX(last_seen) FROM sessions s WHERE s.user_id=u.id) AS last_active
                  FROM users u ORDER BY u.created_at`).all();
  res.json({ users: rows.map((u) => ({ ...publicUser(u), disabled: !!u.disabled, devices: u.devices, lastActive: u.last_active })) });
});

api.patch('/admin/users/:id', requireAdmin, (req, res) => {
  const u = q('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) return bad(res, 404, 'This account was not found.');
  if (u.id === req.user.id) return bad(res, 400, 'You cannot change your own rights. Ask another administrator.');
  const { role, disabled } = req.body || {};
  if (role && ['admin', 'user'].includes(role)) q('UPDATE users SET role=? WHERE id=?').run(role, u.id);
  if (disabled !== undefined) {
    q('UPDATE users SET disabled=? WHERE id=?').run(disabled ? 1 : 0, u.id);
    if (disabled) { q('DELETE FROM sessions WHERE user_id=?').run(u.id); hub.dropUser(u.id); }
  }
  audit('admin.user_updated', { userId: req.user.id, ip: req.ip, detail: { target: u.email, role, disabled } });
  res.json({ ok: true });
});

api.delete('/admin/users/:id', requireAdmin, (req, res) => {
  if (req.params.id === req.user.id) return bad(res, 400, 'You cannot delete your own account here.');
  const u = q('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) return bad(res, 404, 'This account was not found.');
  hub.dropUser(u.id);
  for (const d of q('SELECT id FROM devices WHERE user_id=?').all(u.id)) { hub.notifyDevice(d.id, { t: 'revoked' }); hub.dropDevice(d.id); }
  q('DELETE FROM users WHERE id=?').run(u.id);
  audit('admin.user_deleted', { userId: req.user.id, ip: req.ip, detail: { target: u.email } });
  res.json({ ok: true });
});

api.get('/admin/invites', requireAdmin, (req, res) => {
  const rows = q(`SELECT i.rowid AS id, i.role, i.note, i.created_at, i.expires_at, u.email AS used_by_email
                  FROM invites i LEFT JOIN users u ON u.id = i.used_by ORDER BY i.created_at DESC LIMIT 100`).all();
  res.json({ invites: rows });
});

api.post('/admin/invites', requireAdmin, (req, res) => {
  const code = shortCode(8);
  const role = req.body?.role === 'admin' ? 'admin' : 'user';
  const days = Math.min(Math.max(Number(req.body?.days || 7), 1), 90);
  q('INSERT INTO invites(code_hash,created_by,role,note,created_at,expires_at) VALUES(?,?,?,?,?,?)')
    .run(sha256(code), req.user.id, role, String(req.body?.note || '').slice(0, 100), Date.now(), Date.now() + days * 864e5);
  audit('admin.invite_created', { userId: req.user.id, ip: req.ip, detail: { role, days } });
  res.json({ code, role, expires: Date.now() + days * 864e5 });
});

api.delete('/admin/invites/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return bad(res, 400, 'This invite code was not found.');
  q('DELETE FROM invites WHERE rowid=?').run(id);
  res.json({ ok: true });
});

api.get('/admin/settings', requireAdmin, (req, res) => {
  res.json({
    serverName: getSetting('serverName'),
    registration: getSetting('registration'),
    iceServers: JSON.parse(getSetting('iceServers')),
    stats: {
      users: q('SELECT COUNT(*) AS n FROM users').get().n,
      devices: q('SELECT COUNT(*) AS n FROM devices').get().n,
      ...hub.stats(),
    },
  });
});

api.put('/admin/settings', requireAdmin, (req, res) => {
  const b = req.body || {};
  if (b.serverName !== undefined) setSetting('serverName', String(b.serverName).trim().slice(0, 40) || 'OrbitDesk');
  if (b.registration !== undefined) {
    if (!['open', 'invite', 'closed'].includes(b.registration)) return bad(res, 400, 'Invalid registration mode.');
    setSetting('registration', b.registration);
  }
  if (b.iceServers !== undefined) {
    if (!Array.isArray(b.iceServers) || b.iceServers.some((s) => !s || !s.urls)) return bad(res, 400, 'iceServers must be an array of {urls, username?, credential?}.');
    setSetting('iceServers', JSON.stringify(b.iceServers));
  }
  audit('admin.settings_changed', { userId: req.user.id, ip: req.ip, detail: Object.keys(b) });
  res.json({ ok: true });
});

api.get('/admin/audit', requireAdmin, (req, res) => {
  const rows = q(`SELECT a.*, u.email, d.name AS device_name FROM audit a
                  LEFT JOIN users u ON u.id=a.user_id LEFT JOIN devices d ON d.id=a.device_id
                  ORDER BY a.ts DESC LIMIT 500`).all();
  res.json({ events: rows.map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })) });
});

api.use((req, res) => bad(res, 404, 'Not found.'));
// eslint-disable-next-line no-unused-vars
api.use((err, req, res, _next) => {
  if (err.type === 'entity.parse.failed') return bad(res, 400, 'Malformed JSON.');
  console.error('[api]', err);
  bad(res, 500, 'Something went wrong on the server. Its log says what.');
});

export { db };
