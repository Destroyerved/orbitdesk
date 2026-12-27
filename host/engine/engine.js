// OrbitDesk host engine: keeps the device online on the server and runs every
// incoming remote session. Runs in a hidden, local-only renderer.
import { ControlSocket, importIdentityPrivate } from './protocol/index.js';
import { HostSession } from './session.js';

const { ipcRenderer } = require('electron');

const boot = await ipcRenderer.invoke('engine:boot');
let config = boot.config;
const identity = await importIdentityPrivate(boot.privateJwk);
const sessions = new Map();
let iceCache = null;

const ctx = {
  get config() { return config; },
  identity,
  token: boot.token,
  ipc: ipcRenderer,
  async iceServers() {
    if (iceCache && Date.now() - iceCache.at < 10 * 60e3) return iceCache.list;
    try {
      const r = await fetch(config.serverUrl + '/api/ice', { headers: { Authorization: 'Bearer ' + boot.token } });
      const list = (await r.json()).iceServers || [];
      iceCache = { at: Date.now(), list };
      return list;
    } catch { return [{ urls: 'stun:stun.l.google.com:19302' }]; }
  },
  changed: publishSessions,
  logSession: (sid, event, detail = null) => {
    if (control.connected) control.send({ t: 'session-log', sid, event, detail });
  },
};

function publishSessions() {
  ipcRenderer.send('engine:state', {
    sessions: [...sessions.values()].filter((s) => s.ready).map((s) => s.describe()),
  });
}

async function statusInfo() {
  const info = await ipcRenderer.invoke('engine:sysinfo', false);
  return { ...info, version: boot.version, sessions: [...sessions.values()].filter((s) => s.ready).length };
}

const control = new ControlSocket(config.serverUrl, boot.token, { hello: { info: await statusInfo() } });

control.on('open', (m) => ipcRenderer.send('engine:state', { control: 'online', owner: m.owner }));
control.on('close', () => ipcRenderer.send('engine:state', { control: 'offline' }));
control.on('auth-failed', (err) => {
  ipcRenderer.send('engine:state', { control: 'error', error: err });
  ipcRenderer.send('engine:revoked');
});
control.on('revoked', () => ipcRenderer.send('engine:revoked'));
control.on('renamed', (m) => ipcRenderer.send('engine:renamed', m.name));

control.on('incoming', (msg) => {
  if (sessions.size >= 8) return; // hard cap on concurrent sessions
  const s = new HostSession(msg, ctx);
  sessions.set(msg.sid, s);
  s.run()
    .catch((e) => console.warn('[session]', msg.sid, e.message))
    .finally(() => { sessions.delete(msg.sid); publishSessions(); });
});

setInterval(async () => {
  if (control.connected) control.send({ t: 'status', info: await statusInfo() });
}, 15000);

ipcRenderer.on('config', (_e, c) => {
  config = c;
  for (const s of sessions.values()) s.configChanged();
});

ipcRenderer.on('kick', (_e, sid) => {
  for (const s of sessions.values()) if (sid === '*' || s.sid === sid) s.close('Someone at that computer ended the connection.');
});

ipcRenderer.on('full-access-ended', (_e, ids) => {
  for (const s of sessions.values()) if (ids.includes(s.fullId)) s.close('The full access you had on that computer has ended.');
});

window.addEventListener('beforeunload', () => {
  for (const s of sessions.values()) s.close('OrbitDesk Host was closed there.');
  control.close();
});
