// Real-time hub: authenticated control sockets (clients + hosts), session
// brokering, and the blind E2E relay that pipes ciphertext between the two ends.

import { WebSocketServer } from 'ws';
import crypto from 'node:crypto';
import { q, audit } from './db.js';
import { config } from './config.js';
import { RateLimiter } from './security.js';

const rand = () => crypto.randomBytes(24).toString('base64url');
const connectLimiter = new RateLimiter({ windowMs: 60e3, max: 30 });
const TICKET_TTL = 60e3;
const PRE_PAIR_BUFFER = 1024 * 1024;

/**
 * The visitor's address, resolved like Express does for HTTP: walk back from the
 * socket through X-Forwarded-For and stop at the first hop that isn't a trusted
 * proxy. Anything further left was written by the client and can't be believed.
 */
export function clientAddress(req, trust) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const hops = [req.socket.remoteAddress, ...forwarded.reverse()];
  for (let i = 0; i < hops.length - 1; i++) if (!trust(hops[i], i)) return hops[i];
  return hops[hops.length - 1];
}

class Hub {
  constructor() {
    this.trustProxy = () => false; // set by index.js from ORBIT_TRUST_PROXY
    this.userConns = new Map();   // userId -> Set<ws>
    this.devices = new Map();     // deviceId -> ws
    this.deviceInfo = new Map();  // deviceId -> latest status info
    this.sessions = new Map();    // sid -> session
    this.tickets = new Map();     // ticket -> {sid, side}
    // Wired later by index.js to avoid a circular import.
    this.lookup = { userFromToken: () => null, signInHolds: () => false, deviceFromToken: () => null, accessibleDevice: () => null };
  }

  attach(httpServer) {
    this.ctl = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
    this.relay = new WebSocketServer({ noServer: true, maxPayload: config.maxRelayMessage, perMessageDeflate: false });
    httpServer.on('upgrade', (req, socket, head) => {
      const { pathname } = new URL(req.url, 'http://x');
      req.clientIp = clientAddress(req, this.trustProxy);
      if (pathname === '/ws') this.ctl.handleUpgrade(req, socket, head, (ws) => this._onControl(ws, req));
      else if (pathname === '/relay') this.relay.handleUpgrade(req, socket, head, (ws) => this._onRelay(ws, req));
      else socket.destroy();
    });
    // Liveness: protocol-level pings, terminate dead peers.
    setInterval(() => {
      for (const wss of [this.ctl, this.relay]) {
        for (const ws of wss.clients) {
          if (ws.isAlive === false) { ws.terminate(); continue; }
          ws.isAlive = false;
          try { ws.ping(); } catch {}
        }
      }
      const now = Date.now();
      for (const [t, v] of this.tickets) if (now - v.created > TICKET_TTL) this.tickets.delete(t);
      for (const [sid, s] of this.sessions) {
        if (!s.paired && now - s.created > TICKET_TTL * 2) this._endSession(sid, 'not joined');
        else if (s.paired && now - (s.lastActivity || s.pairedAt) > config.relayIdleTimeoutMs) this._endSession(sid, 'idle timeout');
      }
      // A sign-in lasts a set number of days, also for whoever stays connected all that time.
      const signIns = new Set([...this.userConns.values()].flatMap((set) => [...set].map((ws) => ws.loginSession)));
      for (const id of signIns) if (!this.lookup.signInHolds(id)) this.revokeUserSession(id);
    }, 25e3).unref();
  }

  // ------------------------------------------------------------ control sockets
  _onControl(ws, req) {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.ip = req.clientIp;
    const authTimer = setTimeout(() => ws.close(4001, 'auth timeout'), 10e3);

    ws.once('message', (raw) => {
      clearTimeout(authTimer);
      let m;
      try { m = JSON.parse(raw); } catch { return ws.close(4000, 'bad message'); }
      if (m.t !== 'auth') return ws.close(4000, 'auth expected');
      const user = this.lookup.userFromToken(m.token);
      const device = user ? null : this.lookup.deviceFromToken(m.token);
      if (!user && !device) {
        ws.send(JSON.stringify({ t: 'auth-failed', error: 'Your sign-in has ended. Sign in again.' }));
        return ws.close(4003, 'auth failed');
      }
      if (user) this._userOnline(ws, user);
      else this._deviceOnline(ws, device, m);
      ws.on('message', (data) => {
        let msg;
        try { msg = JSON.parse(data); } catch { return; }
        if (user) this._fromUser(ws, user, msg); else this._fromDevice(ws, device, msg);
      });
    });
  }

  _userOnline(ws, user) {
    ws.kind = 'user';
    ws.userId = user.id;
    ws.loginSession = user.sid;
    if (!this.userConns.has(user.id)) this.userConns.set(user.id, new Set());
    this.userConns.get(user.id).add(ws);
    ws.on('close', () => {
      const set = this.userConns.get(user.id);
      set?.delete(ws);
      if (set && !set.size) this.userConns.delete(user.id);
    });
    ws.send(JSON.stringify({ t: 'auth-ok', kind: 'user', user: { id: user.id, email: user.email, name: user.name } }));
  }

  _deviceOnline(ws, device, m) {
    ws.kind = 'device';
    ws.deviceId = device.id;
    const prev = this.devices.get(device.id);
    if (prev && prev !== ws) prev.close(4009, 'replaced by a newer connection');
    this.devices.set(device.id, ws);
    if (m.info) this.deviceInfo.set(device.id, m.info);
    q('UPDATE devices SET last_seen=? WHERE id=?').run(Date.now(), device.id);
    const owner = q('SELECT email, name FROM users WHERE id=?').get(device.user_id);
    ws.send(JSON.stringify({ t: 'auth-ok', kind: 'device', device: { id: device.id, name: device.name }, owner }));
    audit('device.online', { deviceId: device.id, userId: device.user_id, ip: ws.ip });
    this._presence(device.id);
    ws.on('close', () => {
      if (this.devices.get(device.id) !== ws) return;
      this.devices.delete(device.id);
      const info = this.deviceInfo.get(device.id);
      q('UPDATE devices SET last_seen=?, info=? WHERE id=?').run(Date.now(), info ? JSON.stringify(info) : null, device.id);
      this._presence(device.id);
    });
  }

  _fromUser(ws, user, m) {
    const reply = (ok, data) => ws.send(JSON.stringify({ t: 'res', rid: m.rid, ok, ...data }));
    if (m.t === 'pong') return;
    if (m.t === 'connect') {
      if (!this.lookup.signInHolds(user.sid)) {
        reply(false, { error: 'Your sign-in has ended. Sign in again.' });
        return this.revokeUserSession(user.sid);
      }
      if (connectLimiter.blocked(user.id)) return reply(false, { error: 'That was a lot of connections at once. Wait a minute, then try again.' });
      connectLimiter.hit(user.id);
      const device = this.lookup.accessibleDevice(user.id, String(m.deviceId));
      if (!device) return reply(false, { error: 'This computer was not found, or it is no longer shared with you.' });
      const host = this.devices.get(device.id);
      if (!host) return reply(false, { error: `${device.name} is offline.` });

      const sid = rand();
      const ticketC = rand();
      const ticketH = rand();
      const purpose = ['desktop', 'tunnel', 'shell', 'files'].includes(m.purpose) ? m.purpose : 'desktop';
      this.sessions.set(sid, {
        sid, userId: user.id, loginSession: user.sid, deviceId: device.id, email: user.email, purpose,
        created: Date.now(), sides: {}, buffers: { client: [], host: [] }, bufSize: { client: 0, host: 0 }, paired: false,
      });
      this.tickets.set(ticketC, { sid, side: 'client', created: Date.now() });
      this.tickets.set(ticketH, { sid, side: 'host', created: Date.now() });
      host.send(JSON.stringify({
        t: 'incoming', sid, ticket: ticketH, purpose,
        from: { userId: user.id, email: user.email, name: user.name, ip: ws.ip, owner: device.user_id === user.id },
      }));
      audit('session.requested', { userId: user.id, deviceId: device.id, ip: ws.ip, detail: { purpose } });
      return reply(true, { sid, ticket: ticketC, pubkey: device.pubkey, deviceName: device.name });
    }
    reply(false, { error: 'unknown request' });
  }

  _fromDevice(ws, device, m) {
    if (m.t === 'status' && m.info && typeof m.info === 'object') {
      this.deviceInfo.set(device.id, m.info);
      const now = Date.now();
      if (!ws.lastPresence || now - ws.lastPresence > 5e3) { ws.lastPresence = now; this._presence(device.id); }
    } else if (m.t === 'session-log') {
      audit('session.' + String(m.event || 'event').slice(0, 30), {
        deviceId: device.id, userId: this.sessions.get(m.sid)?.userId || null, detail: m.detail || null,
      });
    }
  }

  _audience(deviceId) {
    const d = q('SELECT user_id FROM devices WHERE id=?').get(deviceId);
    if (!d) return [];
    return [d.user_id, ...q('SELECT user_id FROM shares WHERE device_id=?').all(deviceId).map((r) => r.user_id)];
  }

  _presence(deviceId) {
    const msg = { t: 'presence', ...this.deviceState(deviceId), deviceId };
    for (const uid of this._audience(deviceId)) this.notifyUser(uid, msg);
  }

  deviceState(deviceId) {
    let sessions = 0;
    for (const s of this.sessions.values()) if (s.deviceId === deviceId && s.paired) sessions++;
    return { online: this.devices.has(deviceId), info: this.deviceInfo.get(deviceId) || null, sessions };
  }

  notifyUser(userId, msg) {
    const data = JSON.stringify(msg);
    for (const ws of this.userConns.get(userId) || []) ws.send(data);
  }

  notifyDevice(deviceId, msg) { this.devices.get(deviceId)?.send(JSON.stringify(msg)); }

  dropDevice(deviceId) {
    for (const [sid, s] of this.sessions) if (s.deviceId === deviceId) this._endSession(sid, 'This computer was removed from the account.');
    this.devices.get(deviceId)?.close(4003, 'This computer was removed from the account.');
  }

  dropUser(userId) {
    for (const [sid, s] of this.sessions) if (s.userId === userId) this._endSession(sid, 'This account was disabled.');
    for (const ws of this.userConns.get(userId) || []) ws.close(4003, 'You were signed out.');
  }

  dropUserDeviceSessions(userId, deviceId) {
    for (const [sid, s] of this.sessions) {
      if (s.userId === userId && s.deviceId === deviceId) this._endSession(sid, 'This computer is no longer shared with you.');
    }
  }

  /** A login was signed out or revoked: drop its sockets and the remote sessions it opened. */
  revokeUserSession(loginSessionId) {
    for (const [sid, s] of this.sessions) if (s.loginSession === loginSessionId) this._endSession(sid, 'You were signed out.');
    for (const set of this.userConns.values()) for (const ws of set) if (ws.loginSession === loginSessionId) ws.close(4003, 'You were signed out.');
  }

  stats() {
    let clients = 0;
    for (const s of this.userConns.values()) clients += s.size;
    return { onlineDevices: this.devices.size, connectedClients: clients, activeSessions: [...this.sessions.values()].filter((s) => s.paired).length };
  }

  // ------------------------------------------------------------ blind relay
  _onRelay(ws, req) {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    const timer = setTimeout(() => ws.close(4001, 'ticket timeout'), 10e3);
    ws.once('message', (raw, isBinary) => {
      clearTimeout(timer);
      let m;
      try { m = isBinary ? null : JSON.parse(raw); } catch {}
      const t = m && this.tickets.get(m.ticket);
      if (!t) return ws.close(4003, 'This connection took too long to start. Try again.');
      this.tickets.delete(m.ticket);
      const s = Date.now() - t.created <= TICKET_TTL && this.sessions.get(t.sid);
      if (!s || s.sides[t.side]) return ws.close(4003, 'This connection has already ended. Try again.');
      this._joinRelay(s, t.side, ws, req.clientIp);
    });
  }

  _joinRelay(s, side, ws, ip) {
    const other = side === 'client' ? 'host' : 'client';
    s.sides[side] = ws;
    s.bytes = s.bytes || { client: 0, host: 0 };

    ws.on('message', (data, isBinary) => {
      s.bytes[side] += data.length;
      s.lastActivity = Date.now();
      const peer = s.sides[other];
      if (peer && s.paired) {
        peer.send(data, { binary: isBinary });
        // Backpressure: pause the sender while the receiver's socket is congested.
        if (peer.bufferedAmount > 8 * 1024 * 1024 && ws._socket && !ws._socket.isPaused()) {
          ws._socket.pause();
          const resume = setInterval(() => {
            if (ws.readyState !== 1 || peer.readyState !== 1 || peer.bufferedAmount < 1024 * 1024) {
              clearInterval(resume);
              if (ws.readyState === 1) ws._socket?.resume();
            }
          }, 20);
        }
      } else {
        s.bufSize[side] += data.length;
        if (s.bufSize[side] > PRE_PAIR_BUFFER) return this._endSession(s.sid, 'The other computer did not answer in time.');
        s.buffers[side].push([data, isBinary]);
      }
    });
    // Whoever ended it on purpose may say why: "Someone at that computer ended the connection."
    ws.on('close', (code, why) => this._endSession(s.sid, (code === 1000 && String(why)) || 'The connection was lost.'));

    if (s.sides[other]) {
      s.paired = true;
      s.pairedAt = Date.now();
      s.lastActivity = s.pairedAt;
      try { s.sides.client.send(JSON.stringify({ t: 'peer-joined' })); } catch {}
      try { s.sides.host.send(JSON.stringify({ t: 'peer-joined' })); } catch {}
      for (const [who, peer] of [['client', s.sides.host], ['host', s.sides.client]]) {
        for (const [data, bin] of s.buffers[who]) peer.send(data, { binary: bin });
        s.buffers[who] = [];
      }
      audit('session.relay_open', { userId: s.userId, deviceId: s.deviceId, ip, detail: { purpose: s.purpose } });
      this._presence(s.deviceId);
    }
  }

  _endSession(sid, reason) {
    const s = this.sessions.get(sid);
    if (!s) return;
    this.sessions.delete(sid);
    for (const ws of Object.values(s.sides)) {
      try { ws.send(JSON.stringify({ t: 'relay-closed', reason })); } catch {}
      try { ws.close(1000, reason); } catch {}
    }
    if (s.paired) {
      audit('session.closed', {
        userId: s.userId, deviceId: s.deviceId,
        detail: { reason, purpose: s.purpose, seconds: Math.round((Date.now() - s.pairedAt) / 1000), bytes: (s.bytes?.client || 0) + (s.bytes?.host || 0) },
      });
      this._presence(s.deviceId);
    }
  }
}

export const hub = new Hub();
