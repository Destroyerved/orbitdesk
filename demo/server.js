// A pretend OrbitDesk server that lives inside the page. It answers the same HTTP
// calls and WebSocket messages as server/src, so the web app runs unmodified.
// Nothing leaves the browser, and reloading the page starts over.
import {
  openRelay, SecurePipe, generateIdentity, importIdentityPrivate,
} from '../lib/protocol/index.js';

const DAY = 864e5;
const GB = 1024 ** 3;
const id = () => Math.random().toString(36).slice(2, 12);
const code = () => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const s = Array.from({ length: 8 }, () => abc[Math.floor(Math.random() * abc.length)]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/**
 * @param {Array} machines  [{ id, name, platform, info, online, owner, serve(mux, device) }]
 */
export async function createDemoServer({ machines, token = 'ods_demo' }) {
  const now = Date.now();
  const me = { id: 'u-you', email: 'you@orbitdesk.demo', name: 'Demo User', role: 'admin', totpEnabled: false, createdAt: now - 90 * DAY };
  const users = [
    { ...me, disabled: false, lastActive: now },
    { id: 'u-maya', email: 'maya@orbitdesk.demo', name: 'Maya', role: 'user', totpEnabled: true, createdAt: now - 60 * DAY, disabled: false, lastActive: now - 3 * 3600e3 },
    { id: 'u-jonas', email: 'jonas@orbitdesk.demo', name: 'Jonas', role: 'user', totpEnabled: false, createdAt: now - 21 * DAY, disabled: false, lastActive: now - 2 * DAY },
  ];
  const settings = { serverName: 'OrbitDesk Demo', registration: 'invite', iceServers: [] };
  const invites = [
    { id: 1, role: 'user', note: 'Design team laptop', created_at: now - 2 * DAY, expires_at: now + 5 * DAY, used_by_email: null },
    { id: 2, role: 'user', note: 'Jonas', created_at: now - 22 * DAY, expires_at: now - 15 * DAY, used_by_email: 'jonas@orbitdesk.demo' },
  ];
  const logins = [
    { id: 'login-now', client: 'This browser', ip: '203.0.113.24', created_at: now, last_seen: now, current: true },
    { id: 'login-phone', client: 'OrbitDesk on Android', ip: '198.51.100.7', created_at: now - 6 * DAY, last_seen: now - 5 * 3600e3, current: false },
  ];
  const audit = [];
  const log = (event, { device = null, email = me.email, ip = '203.0.113.24', ts = Date.now() } = {}) => {
    audit.unshift({ id: audit.length + 1, ts, user_id: null, email, event, ip, device_name: device, detail: null });
  };

  const devices = new Map();
  for (const m of machines) {
    const identity = await generateIdentity();
    devices.set(m.id, {
      ...m,
      pubkey: identity.publicKey,
      privateKey: await importIdentityPrivate(identity.privateJwk),
      shares: m.shares || [],
      createdAt: now - 40 * DAY,
      lastSeen: m.online ? now : now - 9 * 3600e3,
      active: 0,
    });
  }
  log('account.created', { ts: now - 90 * DAY });
  for (const d of devices.values()) log('device.enrolled', { device: d.name, ts: now - 40 * DAY });
  log('session.connected', { device: machines[0].name, email: 'maya@orbitdesk.demo', ip: '198.51.100.31', ts: now - 3 * 3600e3 });
  log('login', { ts: now });

  // ---------------------------------------------------------------- live state
  const controls = new Set();   // open control sockets
  const tickets = new Map();    // relay ticket -> { session, side }
  const push = (msg) => { for (const c of controls) c.deliver(JSON.stringify(msg)); };
  const presence = (d) => push({ t: 'presence', deviceId: d.id, online: d.online, info: d.info, sessions: d.active });

  setInterval(() => {
    for (const d of devices.values()) {
      if (!d.online) continue;
      const cpu = Math.round(d.info.cpu * 0.7 + (4 + Math.random() * 40) * 0.3);
      d.info = { ...d.info, cpu, uptime: d.info.uptime + 5, memFree: d.info.memFree + (Math.random() - 0.5) * 0.2 * GB };
      presence(d);
    }
  }, 5000);

  const view = (d) => ({
    id: d.id, name: d.name, platform: d.platform, pubkey: d.pubkey, owner: d.owner !== false, ownerEmail: d.ownerEmail || me.email,
    createdAt: d.createdAt, lastSeen: d.online ? Date.now() : d.lastSeen, online: d.online, info: d.info, activeSessions: d.active,
  });

  const mine = (deviceId) => {
    const d = devices.get(deviceId);
    if (!d || d.owner === false) throw new HttpError(404, 'This computer was not found.');
    return d;
  };

  // ---------------------------------------------------------------- HTTP API
  const notInDemo = (what) => { throw new HttpError(403, `${what} is turned off in the demo.`); };
  const routes = {
    'GET /config': () => ({ name: settings.serverName, version: 'demo', setupRequired: false, registration: settings.registration, publicUrl: null }),
    'GET /downloads': () => ({ files: [] }),
    'POST /auth/login': () => ({ token, user: me }),
    'POST /auth/register': () => ({ token, user: me }),
    'POST /auth/logout': () => ({ ok: true }),
    'GET /me': () => ({ user: me }),
    'PATCH /me': ({ body }) => { me.name = users[0].name = String(body.name).slice(0, 60); return { ok: true }; },
    'POST /me/password': () => notInDemo('Changing the password'),
    'POST /me/totp/setup': () => notInDemo('Two-factor setup'),
    'POST /me/totp/enable': () => notInDemo('Two-factor setup'),
    'POST /me/totp/disable': () => notInDemo('Two-factor setup'),
    'GET /me/sessions': () => ({ sessions: logins }),
    'DELETE /me/sessions/:id': ({ p }) => { const i = logins.findIndex((l) => l.id === p && !l.current); if (i >= 0) logins.splice(i, 1); return { ok: true }; },
    'POST /me/sessions/revoke-others': () => ({ ok: true, revoked: logins.splice(0, logins.length, ...logins.filter((l) => l.current)).length - 1 }),
    'GET /me/audit': () => ({ events: audit.filter((a) => a.email === me.email) }),
    'GET /ice': () => ({ iceServers: [] }),

    'GET /devices': () => ({ devices: [...devices.values()].map(view).sort((a, b) => a.name.localeCompare(b.name)) }),
    'POST /devices/enroll-code': () => ({ code: code(), expires: Date.now() + 10 * 60e3 }),
    'PATCH /devices/:id': ({ p, body }) => { mine(p).name = String(body.name).slice(0, 60); return { ok: true }; },
    'DELETE /devices/:id': ({ p }) => { log('device.removed', { device: mine(p).name }); devices.delete(p); return { ok: true }; },
    'GET /devices/:id/shares': ({ p }) => ({ shares: users.filter((u) => mine(p).shares.includes(u.id)) }),
    'POST /devices/:id/shares': ({ p, body }) => {
      const u = users.find((x) => x.email === String(body.email).toLowerCase());
      if (!u) throw new HttpError(404, 'No account with that email here. Try maya@orbitdesk.demo.');
      if (u.id === me.id) throw new HttpError(400, 'You already own this device.');
      const d = mine(p);
      if (!d.shares.includes(u.id)) d.shares.push(u.id);
      log('device.shared', { device: d.name });
      return { ok: true };
    },
    'DELETE /devices/:id/shares/:uid': ({ p, p2 }) => { const d = mine(p); d.shares = d.shares.filter((u) => u !== p2); return { ok: true }; },

    'GET /admin/settings': () => ({
      ...settings,
      stats: {
        users: users.length, devices: devices.size, onlineDevices: [...devices.values()].filter((d) => d.online).length,
        connectedClients: controls.size, activeSessions: [...devices.values()].reduce((n, d) => n + d.active, 0),
      },
    }),
    'PUT /admin/settings': ({ body }) => { Object.assign(settings, body); log('admin.settings_changed'); return { ok: true }; },
    'GET /admin/users': () => ({ users: users.map((u) => ({ ...u, devices: u.id === me.id ? [...devices.values()].filter((d) => d.owner !== false).length : 0 })) }),
    'PATCH /admin/users/:id': ({ p, body }) => { const u = users.find((x) => x.id === p); if (u && p !== me.id) Object.assign(u, body); return { ok: true }; },
    'DELETE /admin/users/:id': ({ p }) => { const i = users.findIndex((u) => u.id === p); if (i > 0) users.splice(i, 1); return { ok: true }; },
    'GET /admin/invites': () => ({ invites }),
    'POST /admin/invites': ({ body }) => {
      const days = Number(body.days) || 7;
      invites.unshift({ id: Date.now(), role: body.role === 'admin' ? 'admin' : 'user', note: body.note || '', created_at: Date.now(), expires_at: Date.now() + days * DAY, used_by_email: null });
      log('admin.invite_created');
      return { code: code(), role: body.role, expires: Date.now() + days * DAY };
    },
    'DELETE /admin/invites/:id': ({ p }) => { const i = invites.findIndex((v) => String(v.id) === p); if (i >= 0) invites.splice(i, 1); return { ok: true }; },
    'GET /admin/audit': () => ({ events: audit }),
  };
  const table = Object.entries(routes).map(([key, fn]) => {
    const [method, path] = key.split(' ');
    return { method, re: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), fn };
  });

  /** Stands in for fetch() on /api/… */
  async function handle(method, path, body) {
    for (const r of table) {
      const m = r.method === method && r.re.exec(path);
      if (!m) continue;
      try { return { status: 200, data: r.fn({ body: body || {}, p: m[1] && decodeURIComponent(m[1]), p2: m[2] && decodeURIComponent(m[2]) }) }; }
      catch (e) { return { status: e.status || 500, data: { error: e.message } }; }
    }
    return { status: 404, data: { error: 'Not found.' } };
  }

  // ---------------------------------------------------------------- WebSockets
  /** Just enough of the WebSocket interface for ControlSocket and SecurePipe. */
  class DemoSocket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    constructor(url) {
      this.url = String(url);
      this.readyState = 0;
      this.bufferedAmount = 0;
      this.inbox = [];
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      queueMicrotask(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.({}); } });
    }
    send(data) {
      if (this.readyState !== 1) return;
      if (this.url.endsWith('/ws')) fromControl(this, JSON.parse(data));
      else fromRelay(this, data);
    }
    /** Server → page. Asynchronous and strictly in order, like a real socket. */
    deliver(data) {
      this.inbox.push(data);
      if (this.inbox.length > 1) return;
      setTimeout(() => {
        const batch = this.inbox;
        this.inbox = [];
        for (const d of batch) if (this.readyState === 1) this.onmessage?.({ data: d });
      }, 0);
    }
    close(codeNr = 1000, reason = '') { this.shut(reason, codeNr); }
    shut(reason, codeNr = 1000) {
      if (this.readyState >= 2) return;
      this.readyState = 2;
      controls.delete(this);
      if (this.session) endSession(this.session, `${this.side} left`);
      setTimeout(() => { this.readyState = 3; this.onclose?.({ code: codeNr, reason }); }, 0);
    }
  }

  function fromControl(ws, m) {
    if (m.t === 'auth') {
      controls.add(ws);
      ws.deliver(JSON.stringify({ t: 'auth-ok', kind: 'user', user: me }));
      return;
    }
    if (m.t !== 'connect') return;
    const reply = (ok, data) => ws.deliver(JSON.stringify({ t: 'res', rid: m.rid, ok, ...data }));
    const d = devices.get(m.deviceId);
    if (!d) return reply(false, { error: 'This computer was not found, or it is no longer shared with you.' });
    if (!d.online) return reply(false, { error: `${d.name} is offline.` });
    const session = { sid: id() + id(), device: d, sides: {}, waiting: { client: [], host: [] }, open: true };
    const ticket = { client: id(), host: id() };
    tickets.set(ticket.client, { session, side: 'client' });
    tickets.set(ticket.host, { session, side: 'host' });
    log('session.requested', { device: d.name });
    hostSession(session, ticket.host, m.purpose);
    reply(true, { sid: session.sid, ticket: ticket.client, pubkey: d.pubkey, deviceName: d.name });
  }

  /** The blind relay: passes on whatever arrives, which after the handshake is ciphertext. */
  function fromRelay(ws, data) {
    if (!ws.session) {
      const t = tickets.get(JSON.parse(data).ticket);
      if (!t) return ws.shut('invalid ticket', 4003);
      tickets.delete(JSON.parse(data).ticket);
      ws.session = t.session;
      ws.side = t.side;
      t.session.sides[t.side] = ws;
      const { client, host } = t.session.sides;
      if (client && host) {
        t.session.paired = true;
        for (const side of ['client', 'host']) {
          const peer = side === 'client' ? host : client;
          t.session.waiting[side].splice(0).forEach((d) => peer.deliver(d));
        }
        t.session.device.active++;
        presence(t.session.device);
      }
      return;
    }
    const { session, side } = ws;
    const copy = typeof data === 'string' ? data : new Uint8Array(data).slice().buffer;
    if (session.paired) session.sides[side === 'client' ? 'host' : 'client'].deliver(copy);
    else session.waiting[side].push(copy);
  }

  function endSession(session, reason) {
    if (!session.open) return;
    session.open = false;
    if (session.paired) {
      session.device.active--;
      log('session.closed', { device: session.device.name });
      presence(session.device);
    }
    for (const ws of Object.values(session.sides)) ws.shut(reason);
  }

  /** What the host agent does for an incoming session: prove its identity, then serve it. */
  async function hostSession(session, ticket, purpose) {
    try {
      const ws = await openRelay('demo:', ticket, DemoSocket);
      const pipe = new SecurePipe(ws, { role: 'host', sid: session.sid });
      await pipe.hostHandshake({ identityPrivate: session.device.privateKey });
      session.device.serve({ pipe, purpose, device: session.device });
    } catch (e) {
      console.warn('[demo host]', e.message);
    }
  }

  function setOnline(deviceId, online) {
    const d = devices.get(deviceId);
    if (!d) return;
    d.online = online;
    d.lastSeen = Date.now();
    if (online) { d.info = { ...d.info, uptime: 0 }; log('device.online', { device: d.name }); }
    presence(d);
  }

  return { handle, DemoSocket, token, devices, setOnline };
}
