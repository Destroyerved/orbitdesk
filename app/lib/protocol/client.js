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

/** Addresses from Cloudflare's quick tunnels come and go, so an old one is the likely reason there. */
function unreachable(server) {
  const at = server || globalThis.location?.origin || '';
  return `Cannot reach the OrbitDesk server at ${at || 'this address'}${/\.trycloudflare\.com$/i.test(at)
    ? '. An address like this changes when OrbitDesk restarts on that PC, and a new one takes a few minutes to open. The PC shows the current one under This PC.' : ''}`;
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
      throw new ApiError(0, unreachable(this.server));
    }
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch {
      if (res.status >= 500) throw new ApiError(res.status, unreachable(this.server)); // a page of whatever is in front of the server
      data = { error: text };
    }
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
        if (m.ok) p.resolve(m); else p.reject(new Error(m.error || 'The server could not do that. Try again.'));
        return;
      }
      if (m.t === 'ping') { ws.send('{"t":"pong"}'); return; }
      this.emit(m.t, m);
      this.emit('message', m);
    };
    ws.onclose = () => {
      const was = this.connected;
      this.connected = false;
      for (const p of this._pending.values()) { clearTimeout(p.timer); p.reject(new Error('The connection to the server was lost.')); }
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
      offFail = this.once('auth-failed', (e) => { cleanup(); reject(new Error(e || 'The server did not accept the sign-in. Sign in again.')); });
      if (timeoutMs) {
        timer = setTimeout(() => { cleanup(); reject(new Error('The server took too long to answer.')); }, timeoutMs);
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
      const timer = setTimeout(() => { this._pending.delete(rid); reject(new Error('The server took too long to answer.')); }, timeoutMs);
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
    super("This computer's security code is different from last time. That's normal if OrbitDesk was reinstalled there. " +
      "If it wasn't, someone may be posing as it.");
    this.code = 'HOST_KEY_CHANGED';
    this.deviceId = deviceId; this.pinned = pinned; this.presented = presented;
  }
}

/** The first connection to a computer. Only the server says that this key belongs to it, so a person should compare it. */
export class HostKeyUnknownError extends Error {
  constructor(deviceId, presented) {
    super("This device has never connected to that computer, and nobody has compared the computer's security code yet.");
    this.code = 'HOST_KEY_NEW';
    this.deviceId = deviceId; this.presented = presented;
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
 * @param {boolean} [o.checkNewKey]          fail with HOST_KEY_NEW on the first connection, so that someone can compare the key
 * @param {boolean|string} [o.acceptNewKey]  a new or changed key is fine: this one, or any if true
 * @param {string} [o.pin]                   device password (unattended access)
 * @param {{get(id):string|null, set(id,pass):any}} [o.passStore]  secrets of PCs that gave this device full access, so they don't ask again
 * @param {(reason:string)=>Promise<string|null>} [o.askPin]
 * @param {(state:string)=>void} [o.onState]
 * @param {object} [o.client]                {name, platform, kind}
 * @param {string} [o.purpose]               'desktop' | 'tunnel' | 'shell' | 'files'
 */
export async function connectToDevice(o) {
  const state = (s) => o.onState?.(s);
  state('Connecting…');
  const s = await o.control.request({ t: 'connect', deviceId: o.deviceId, purpose: o.purpose || 'desktop' });
  const pinned = o.keyStore ? await o.keyStore.get(o.deviceId) : null;
  if (pinned !== s.pubkey && o.acceptNewKey !== true && o.acceptNewKey !== s.pubkey) {
    if (pinned) throw new HostKeyChangedError(o.deviceId, pinned, s.pubkey);
    if (o.checkNewKey) throw new HostKeyUnknownError(o.deviceId, s.pubkey);
  }

  state('Opening an encrypted connection…');
  const ws = await openRelay(o.server, s.ticket, o.WS);
  const pipe = new SecurePipe(ws, { role: 'client', sid: s.sid });
  state('Checking that it is the right computer…');
  await pipe.clientHandshake({ hostPublicKey: s.pubkey });
  if (o.keyStore) await o.keyStore.set(o.deviceId, s.pubkey);

  const mux = new Mux(pipe);
  mux.sid = s.sid;
  mux.on('json:' + CH.CTRL, (m) => { if (m.t === 'waiting') state('Waiting for someone there to press Allow…'); });

  // Only for the computer that gave it, so not when its key is new or different.
  const pass = (pinned === s.pubkey && await o.passStore?.get(o.deviceId)) || undefined;
  let pin = o.pin || '';
  for (let attempt = 0; attempt < 5; attempt++) {
    state('Asking to be let in…');
    let r;
    try {
      r = await mux.request(CH.CTRL, { t: 'auth', pin, pass, client: o.client || {}, purpose: o.purpose || 'desktop' }, 95000);
    } catch (e) {
      const reason = mux.pipe.closeReason && mux.pipe.closeReason !== 'closed' ? mux.pipe.closeReason : e.message;
      mux.close('auth failed');
      throw new Error(reason);
    }
    if (r.status === 'ready') {
      mux.host = r;
      mux.pinUsed = pin;
      if (r.pass) await o.passStore?.set(o.deviceId, r.pass);
      state('Connected');
      return mux;
    }
    if (r.status === 'need-pin' && o.askPin) {
      pin = await o.askPin(r.reason || '');
      if (pin == null) break;
      continue;
    }
    mux.close('denied');
    if (r.status === 'need-pin') throw Object.assign(new Error(r.reason || 'That computer asks for its access password.'), { code: 'NEED_PIN' });
    throw new Error(r.reason || 'The other computer refused the connection.');
  }
  mux.close('cancelled');
  throw Object.assign(new Error('Cancelled.'), { code: 'CANCELLED' });
}
