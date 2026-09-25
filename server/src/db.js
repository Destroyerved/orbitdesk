// SQLite via Node's built-in node:sqlite — zero native dependencies.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { config } from './config.js';

export const db = new DatabaseSync(path.join(config.dataDir, 'orbitdesk.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const MIGRATIONS = [
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     pass_hash TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'user',
     totp_secret TEXT,
     totp_enabled INTEGER NOT NULL DEFAULT 0,
     totp_last_step INTEGER NOT NULL DEFAULT 0,
     disabled INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE sessions (
     id TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     token_hash TEXT NOT NULL UNIQUE,
     client TEXT,
     ip TEXT,
     created_at INTEGER NOT NULL,
     last_seen INTEGER NOT NULL,
     expires_at INTEGER NOT NULL
   );
   CREATE TABLE devices (
     id TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     platform TEXT,
     pubkey TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE,
     info TEXT,
     created_at INTEGER NOT NULL,
     last_seen INTEGER
   );
   CREATE TABLE shares (
     device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL,
     PRIMARY KEY (device_id, user_id)
   );
   CREATE TABLE invites (
     code_hash TEXT PRIMARY KEY,
     created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
     role TEXT NOT NULL DEFAULT 'user',
     note TEXT,
     created_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     used_by TEXT
   );
   CREATE TABLE enroll_codes (
     code_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL
   );
   CREATE TABLE audit (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     ts INTEGER NOT NULL,
     user_id TEXT,
     device_id TEXT,
     event TEXT NOT NULL,
     ip TEXT,
     detail TEXT
   );
   CREATE INDEX audit_user ON audit(user_id, ts);
   CREATE INDEX audit_device ON audit(device_id, ts);
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
];

db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
const current = Number(db.prepare("SELECT value FROM meta WHERE key='schema'").get()?.value || 0);
for (let v = current; v < MIGRATIONS.length; v++) {
  db.exec('BEGIN');
  try {
    db.exec(MIGRATIONS[v]);
    db.prepare("INSERT INTO meta(key,value) VALUES('schema',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(v + 1));
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const stmtCache = new Map();
export function q(sql) {
  let s = stmtCache.get(sql);
  if (!s) { s = db.prepare(sql); stmtCache.set(sql, s); }
  return s;
}

const DEFAULT_SETTINGS = {
  registration: 'invite',          // 'open' | 'invite' | 'closed'  (first account is always allowed)
  serverName: 'OrbitDesk',
  iceServers: JSON.stringify([{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }]),
  require2faForAdmins: 'false',
};

export function getSetting(key) {
  const row = q('SELECT value FROM settings WHERE key=?').get(key);
  return row ? row.value : DEFAULT_SETTINGS[key];
}

export function setSetting(key, value) {
  q('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}

export function audit(event, { userId = null, deviceId = null, ip = null, detail = null } = {}) {
  q('INSERT INTO audit(ts,user_id,device_id,event,ip,detail) VALUES(?,?,?,?,?,?)')
    .run(Date.now(), userId, deviceId, event, ip, detail ? JSON.stringify(detail) : null);
}

// Retention: keep 180 days of audit history.
setInterval(() => q('DELETE FROM audit WHERE ts < ?').run(Date.now() - 180 * 864e5), 6 * 3600e3).unref();
