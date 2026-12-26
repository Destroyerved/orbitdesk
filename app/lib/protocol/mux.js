// Mux: multiplexes logical channels over the E2E relay pipe and — once it is
// available — a peer-to-peer WebRTC data channel. Switching transports is
// order-preserving: the sender emits a marker on the relay after its last relay
// frame, and the receiver holds data-channel frames until that marker arrives.

import { Emitter } from './emitter.js';
import { utf8, fromUtf8, toU8 } from './bytes.js';
import { FRAME_JSON, FRAME_BIN, HIGH_WATER } from './constants.js';

const SWITCH_MARKER = 255;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Mux extends Emitter {
  constructor(pipe) {
    super();
    this.pipe = pipe;
    this.dc = null;
    this.useDc = false;
    this.closed = false;
    this._dcHold = [];
    this._dcReleased = false;
    this._rid = 0;
    this._sid = 0;
    this._pending = new Map();
    pipe.on('frame', (f) => this._onRelayFrame(f));
    pipe.on('close', (r) => this._close(r));
  }

  get transport() { return this.useDc ? 'p2p' : 'relay'; }

  get bufferedAmount() {
    return (this.useDc && this.dc ? this.dc.bufferedAmount : 0) + this.pipe.bufferedAmount;
  }

  nextStreamId() { return ++this._sid; }

  attachDataChannel(dc) {
    dc.binaryType = 'arraybuffer';
    this.dc = dc;
    this._dcHold = [];
    dc.onmessage = (e) => {
      const f = toU8(e.data);
      if (this._dcReleased) this._dispatch(f);
      else this._dcHold.push(f);
    };
    const onOpen = () => {
      if (this.dc !== dc) return;
      this.pipe.send(Uint8Array.of(SWITCH_MARKER, 0));
      this.useDc = true;
      this.emit('transport', 'p2p');
    };
    if (dc.readyState === 'open') onOpen(); else dc.onopen = onOpen;
    dc.onclose = () => {
      if (this.dc !== dc) return;
      this.dc = null;
      this.useDc = false;
      this._dcReleased = false;
      const held = this._dcHold;
      this._dcHold = [];
      for (const x of held) this._dispatch(x);
      this.emit('transport', 'relay');
    };
  }

  _onRelayFrame(f) {
    if (f[0] === SWITCH_MARKER) {
      this._dcReleased = true;
      const held = this._dcHold;
      this._dcHold = [];
      for (const x of held) this._dispatch(x);
      return;
    }
    this._dispatch(f);
  }

  _dispatch(f) {
    const ch = f[0];
    if (f[1] === FRAME_JSON) {
      let obj;
      try { obj = JSON.parse(fromUtf8(f.subarray(2))); } catch { return; }
      if (obj && obj.t === 'res' && this._pending.has(obj.rid)) {
        const p = this._pending.get(obj.rid);
        this._pending.delete(obj.rid);
        clearTimeout(p.timer);
        if (obj.ok) p.resolve(obj); else p.reject(new Error(obj.error || 'The other computer could not do that.'));
        return;
      }
      this.emit('json:' + ch, obj);
    } else if (f[1] === FRAME_BIN) {
      const id = new DataView(f.buffer, f.byteOffset, f.byteLength).getUint32(2);
      this.emit('bin:' + ch, id, f.subarray(6));
    }
  }

  _send(frame) {
    if (this.closed) return;
    if (this.useDc && this.dc && this.dc.readyState === 'open') {
      try { this.dc.send(frame); return; } catch { /* fall back to relay */ }
    }
    this.pipe.send(frame);
  }

  sendJson(ch, obj) {
    const body = utf8(JSON.stringify(obj));
    const f = new Uint8Array(2 + body.length);
    f[0] = ch; f[1] = FRAME_JSON; f.set(body, 2);
    this._send(f);
  }

  sendBin(ch, id, data) {
    data = toU8(data);
    const f = new Uint8Array(6 + data.length);
    f[0] = ch; f[1] = FRAME_BIN;
    new DataView(f.buffer).setUint32(2, id);
    f.set(data, 6);
    this._send(f);
  }

  /** JSON request/response with a correlation id. */
  request(ch, obj, timeoutMs = 30000) {
    const rid = ++this._rid;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(rid);
        reject(new Error('The other computer took too long to answer.'));
      }, timeoutMs);
      this._pending.set(rid, { resolve, reject, timer });
      this.sendJson(ch, { ...obj, rid });
    });
  }

  reply(ch, req, data) {
    this.sendJson(ch, { t: 'res', rid: req.rid, ok: true, ...data });
  }

  replyError(ch, req, error) {
    this.sendJson(ch, { t: 'res', rid: req.rid, ok: false, error: String(error?.message || error) });
  }

  /** Wait until outgoing buffers drain below `limit` bytes (backpressure). */
  async drain(limit = HIGH_WATER) {
    while (!this.closed && this.bufferedAmount > limit) await sleep(10);
  }

  close(reason = 'closed') {
    try { this.dc?.close(); } catch {}
    this.pipe.close(reason);
    this._close(reason);
  }

  _close(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const p of this._pending.values()) { clearTimeout(p.timer); p.reject(new Error('The connection was closed.')); }
    this._pending.clear();
    this.emit('close', reason);
  }
}
