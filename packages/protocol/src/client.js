// Client-side helpers shared by the web/mobile app, the Windows access app and the CLI.

import { Emitter } from './emitter.js';
import { openRelay, SecurePipe } from './secure-pipe.js';
import { Mux } from './mux.js';
import { CH } from './constants.js';

/** What a person types as their server's address, as a full one: "desk.example.com/app/" is "https://desk.example.com". */
export function serverAddress(text) {
  let s = String(text || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `${/^(localhost|127\.|\[::1\])/.test(s) ? 'http' : 'https'}://${s}`;
  return s.replace(/\/+(app\/?)?$/, '');
}

export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; }
}

export class OrbitApi {
  constructor(server, token = null) {
    this.server = (server || '').replace(/\/$/, '');
    this.token = token;
  }

  async req(method, path, body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.token) headers.Authorization = 'Bearer ' + this.token;
    let res;
    try {
      res = await fetch(this.server + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'Cannot reach the OrbitDesk server at ' + (this.server || 'this address'));
    }
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
    if (!res.ok) throw new ApiError(res.status, data?.error || res.statusText, data);
    return data;
  }

  get(p) { return this.req('GET', p); }
  post(p, b = {}) { return this.req('POST', p, b); }
  patch(p, b = {}) { return this.req('PATCH', p, b); }
  put(p, b = {}) { return this.req('PUT', p, b); }
  del(p) { return this.req('DELETE', p); }
}

/** Authenticated control WebSocket with auto-reconnect. Used by clients and hosts. */
export class ControlSocket extends Emitter {
  constructor(server, token, { WS = globalThis.WebSocket, hello = {} } = {}) {
    super();
    this.url = server.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws';
    this.token = token;
    this.WS = WS;
    this.hello = hello;
    this.connected = false;
    this.stopped = false;
    this._rid = 0;
    this._pending = new Map();
    this._backoff = 1000;
    this._connect();
  }

  _connect() {
    if (this.stopped) return;
    const ws = new this.WS(this.url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token: this.token, ...this.hello }));
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'auth-ok') {
        this.connected = true;
        this._backoff = 1000;
        this.identity = m;
        this.emit('open', m);
        return;
      }
      if (m.t === 'auth-failed') {
        this.stopped = true;
        this.emit('auth-failed', m.error);
        ws.close();
        return;
      }
      if (m.t === 'res' && this._pending.has(m.rid)) {
        const p = this._pending.get(m.rid);
        this._pending.delete(m.rid);
        clearTimeout(p.timer);
        if (m.ok) p.resolve(m); else p.reject(new Error(m.error || 'request failed'));
        return;
      }
      if (m.t === 'ping') { ws.send('{"t":"pong"}'); return; }
      this.emit(m.t, m);
      this.emit('message', m);
    };
    ws.onclose = () => {
      const was = this.connected;
      this.connected = false;
      for (const p of this._pending.values()) { clearTimeout(p.timer); p.reject(new Error('disconnected from server')); }
      this._pending.clear();
      if (was) this.emit('close');
      if (!this.stopped) {
        setTimeout(() => this._connect(), this._backoff);
        this._backoff = Math.min(this._backoff * 2, 30000);
      }
    };
    ws.onerror = () => {};
  }

  async ready(timeoutMs = 15000) {
    if (this.connected) return;
    return new Promise((resolve, reject) => {
      let timer, offOpen, offFail;
      const cleanup = () => {
        clearTimeout(timer);
        offOpen?.();
        offFail?.();
      };
      offOpen = this.once('open', () => { cleanup(); resolve(); });
      offFail = this.once('auth-failed', (e) => { cleanup(); reject(new Error(e || 'Authentication failed')); });
      if (timeoutMs) {
        timer = setTimeout(() => { cleanup(); reject(new Error('timed out waiting for open')); }, timeoutMs);
      }
    });
  }

  send(msg) {
    if (this.connected) this.ws.send(JSON.stringify(msg));
  }

  async request(msg, timeoutMs = 20000) {
    await this.ready();
    const rid = ++this._rid;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this._pending.delete(rid); reject(new Error('server did not respond')); }, timeoutMs);
      this._pending.set(rid, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ ...msg, rid }));
    });
  }

  close() {
    this.stopped = true;
    try { this.ws.close(); } catch {}
  }
}

export class HostKeyChangedError extends Error {
  constructor(deviceId, pinned, presented) {
    super('The identity key of this device has CHANGED since you last connected. ' +
      'This happens if the host app was reinstalled — or if someone is impersonating it.');
    this.deviceId = deviceId; this.pinned = pinned; this.presented = presented;
  }
}

/**
 * Open an end-to-end encrypted session to a device.
 *
 * @param {object} o
 * @param {string} o.server
 * @param {ControlSocket} o.control
 * @param {string} o.deviceId
 * @param {{get(id):Promise<string|null>|string|null, set(id,key):any}} [o.keyStore]  pinned host keys
 * @param {string} [o.pin]                   device password (unattended access)
 * @param {(reason:string)=>Promise<string|null>} [o.askPin]
 * @param {(state:string)=>void} [o.onState]
 * @param {object} [o.client]                {name, platform, kind}
 * @param {string} [o.purpose]               'desktop' | 'tunnel' | 'shell' | 'files'
 */
export async function connectToDevice(o) {
  const state = (s) => o.onState?.(s);
  state('Requesting session…');
  const s = await o.control.request({ t: 'connect', deviceId: o.deviceId, purpose: o.purpose || 'desktop' });
  const pinned = o.keyStore ? await o.keyStore.get(o.deviceId) : null;
  if (pinned && pinned !== s.pubkey && !o.acceptNewKey) throw new HostKeyChangedError(o.deviceId, pinned, s.pubkey);

  state('Opening encrypted relay…');
  const ws = await openRelay(o.server, s.ticket, o.WS);
  const pipe = new SecurePipe(ws, { role: 'client', sid: s.sid });
  state('Verifying host identity…');
  await pipe.clientHandshake({ hostPublicKey: s.pubkey });
  if (o.keyStore) await o.keyStore.set(o.deviceId, s.pubkey);

  const mux = new Mux(pipe);
  mux.sid = s.sid;
  mux.on('json:' + CH.CTRL, (m) => { if (m.t === 'waiting') state('Waiting for someone at the host to accept…'); });

  let pin = o.pin || '';
  for (let attempt = 0; attempt < 5; attempt++) {
    state('Authenticating…');
    let r;
    try {
      r = await mux.request(CH.CTRL, { t: 'auth', pin, client: o.client || {}, purpose: o.purpose || 'desktop' }, 95000);
    } catch (e) {
      const reason = mux.pipe.closeReason && mux.pipe.closeReason !== 'closed' ? mux.pipe.closeReason : e.message;
      mux.close('auth failed');
      throw new Error(reason);
    }
    if (r.status === 'ready') {
      mux.host = r;
      mux.pinUsed = pin;
      state('Connected');
      return mux;
    }
    if (r.status === 'need-pin' && o.askPin) {
      pin = await o.askPin(r.reason || '');
      if (pin == null) break;
      continue;
    }
    mux.close('denied');
    throw new Error(r.reason || 'The host denied the connection.');
  }
  mux.close('cancelled');
  throw new Error('Connection cancelled');
}
