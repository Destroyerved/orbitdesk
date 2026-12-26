// SecurePipe: an end-to-end encrypted, ordered, authenticated byte pipe running
// over the server's dumb relay WebSocket. The relay only ever sees the handshake
// (public values + signature) and ciphertext.

import { Emitter } from './emitter.js';
import { b64, unb64, toU8, fromUtf8 } from './bytes.js';
import {
  ephemeral, transcript, deriveSessionKeys, FrameCipher,
  sign, verify, importIdentityPublic,
} from './crypto.js';
import { PROTOCOL_VERSION } from './constants.js';

const HANDSHAKE_TIMEOUT = 20000;

/**
 * Open the relay WebSocket for a session ticket.
 * Works with the browser/Node global WebSocket.
 */
export function openRelay(serverUrl, ticket, WS = globalThis.WebSocket) {
  const url = serverUrl.replace(/^http/, 'ws').replace(/\/$/, '') + '/relay';
  return new Promise((resolve, reject) => {
    const ws = new WS(url);
    ws.binaryType = 'arraybuffer';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch {}
      reject(new Error('The server took too long to answer.'));
    }, 15000);
    const fail = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(reason || 'The server could not be reached.'));
    };
    ws.onerror = () => fail('The server could not be reached.');
    ws.onclose = (ev) => fail(ev?.reason || 'The server closed the connection.');
    ws.onopen = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ws.onerror = null;
      ws.onclose = null;
      ws.send(JSON.stringify({ ticket }));
      resolve(ws);
    };
  });
}

export class SecurePipe extends Emitter {
  /**
   * @param {WebSocket} ws  relay socket (already opened & ticketed)
   * @param {{role:'client'|'host', sid:string}} opts
   */
  constructor(ws, { role, sid }) {
    super();
    this.ws = ws;
    this.role = role;
    this.sid = sid;
    this.ready = false;
    this.closed = false;
    this._rx = Promise.resolve();
    this._tx = Promise.resolve();
    this._pendingText = [];
    this._queued = 0;
    this.bytesIn = 0;
    this.bytesOut = 0;

    ws.binaryType = 'arraybuffer';
    ws.onmessage = (ev) => this._onMessage(ev.data);
    ws.onclose = (ev) => this._closed(ev.reason || 'The connection was lost.');
    ws.onerror = () => this._closed('The connection was lost.');
  }

  get bufferedAmount() { return (this.ws.bufferedAmount || 0) + this._queued; }

  _onMessage(data) {
    if (typeof data === 'string') {
      let msg;
      try { msg = JSON.parse(data); } catch { return this.close('bad handshake'); }
      if (msg.t === 'relay-closed') return this._closed(msg.reason || 'The connection was lost.');
      if (msg.t === 'peer-joined') return this.emit('peer-joined');
      this._pendingText.push(msg);
      this.emit('_text');
      return;
    }
    if (!this.ready) return this.close('The other computer sent something unexpected, so the connection was closed.');
    const sealed = toU8(data);
    this.bytesIn += sealed.length;
    // Decrypt strictly in arrival order.
    this._rx = this._rx.then(async () => {
      if (this.closed) return;
      let plain;
      try { plain = await this._rxCipher.open(sealed); }
      catch { return this.close('Something arrived damaged or changed, so the connection was closed.'); }
      this.emit('frame', plain);
    });
  }

  async _nextText(type) {
    const deadline = Date.now() + HANDSHAKE_TIMEOUT;
    for (;;) {
      const i = this._pendingText.findIndex((m) => m.t === type);
      if (i >= 0) return this._pendingText.splice(i, 1)[0];
      if (this.closed) throw new Error(this.closeReason || 'closed');
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('The other computer took too long to answer.');
      let timer, offText, offClose;
      await new Promise((r) => {
        timer = setTimeout(r, left);
        offText = this.once('_text', r);
        offClose = this.once('close', r);
      });
      clearTimeout(timer); offText(); offClose();
    }
  }

  /** Client side: returns once the host has proven its identity. */
  async clientHandshake({ hostPublicKey }) {
    const eph = await ephemeral();
    this.ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, eph: b64(eph.publicRaw) }));
    const hello = await this._nextText('hello');
    if (hello.v !== PROTOCOL_VERSION) {
      this.close('version');
      throw new Error('That computer has a different version of OrbitDesk. Update both to the newest one.');
    }
    if (typeof hello.eph !== 'string' || typeof hello.sig !== 'string') {
      this.close('bad handshake');
      throw new Error('The other computer sent something unexpected, so the connection was closed.');
    }
    const hostEph = unb64(hello.eph);
    const tr = transcript(this.sid, eph.publicRaw, hostEph);
    const idKey = await importIdentityPublic(hostPublicKey);
    if (!(await verify(idKey, unb64(hello.sig), tr))) {
      this.close('identity');
      throw new Error('That computer could not prove who it is, so the connection was closed. Someone may be posing as it.');
    }
    const keys = await deriveSessionKeys(eph.privateKey, hostEph, tr);
    this._txCipher = new FrameCipher(keys.c2h);
    this._rxCipher = new FrameCipher(keys.h2c);
    this.ready = true;
  }

  /** Host side: waits for the client hello and answers with a signed hello. */
  async hostHandshake({ identityPrivate }) {
    const hello = await this._nextText('hello');
    if (hello.v !== PROTOCOL_VERSION) {
      this.close('version');
      throw new Error('The other device has a different version of OrbitDesk.');
    }
    if (typeof hello.eph !== 'string') {
      this.close('bad handshake');
      throw new Error('The other device sent something unexpected.');
    }
    const clientEph = unb64(hello.eph);
    const eph = await ephemeral();
    const tr = transcript(this.sid, clientEph, eph.publicRaw);
    const sig = await sign(identityPrivate, tr);
    const keys = await deriveSessionKeys(eph.privateKey, clientEph, tr);
    this._txCipher = new FrameCipher(keys.h2c);
    this._rxCipher = new FrameCipher(keys.c2h);
    this.ready = true;
    this.ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, eph: b64(eph.publicRaw), sig: b64(sig) }));
  }

  /** Encrypt and send a frame. Order is preserved. */
  send(bytes) {
    if (!this.ready || this.closed) return Promise.resolve(false);
    const plain = toU8(bytes).slice();
    this._queued += plain.length;
    this._tx = this._tx.then(async () => {
      this._queued -= plain.length;
      if (this.closed) return false;
      const sealed = await this._txCipher.seal(plain);
      this.bytesOut += sealed.length;
      try { this.ws.send(sealed); } catch { this._closed('The connection was lost.'); }
      return true;
    });
    return this._tx;
  }

  close(reason = 'closed') {
    this._closed(reason);
    try { this.ws.close(1000, String(reason).slice(0, 100)); } catch {}
  }

  _closed(reason) {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;
    this.emit('close', reason);
  }
}

export const decodeText = fromUtf8;
