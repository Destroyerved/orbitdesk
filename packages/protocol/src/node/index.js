// Node-only helpers (TCP tunnels, file-backed key store). Used by the CLI and the Windows access app.

import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { Duplex } from 'node:stream';
import { CH, CHUNK_SIZE } from '../constants.js';

export class TunnelClient {
  constructor(mux) {
    this.mux = mux;
    this.streams = new Map();
    mux.on('json:' + CH.TUNNEL, (m) => {
      const id = m.id ?? m.sid;
      const s = this.streams.get(id);
      if (!s) return;
      if (m.t === 'opened') s._opened();
      else if (m.t === 'error') { s._failed(new Error(m.error)); s.destroy(); this.streams.delete(id); }
      else if (m.t === 'close') { s.push(null); this.streams.delete(id); }
    });
    mux.on('bin:' + CH.TUNNEL, (id, data) => this.streams.get(id)?.push(Buffer.from(data)));
    mux.on('close', () => {
      for (const s of this.streams.values()) {
        s._failed?.(new Error('session closed'));
        if (s.listenerCount('error') > 0) s.destroy(new Error('session closed'));
        else s.destroy();
      }
      this.streams.clear();
    });
  }

  /** Open a TCP stream to `target` ("host:port" as seen from the remote PC). */
  openStream(target) {
    const mux = this.mux;
    const streams = this.streams;
    const id = mux.nextStreamId();
    let closedByUs = false;
    const d = new Duplex({
      async write(chunk, _enc, cb) {
        if (mux.closed) return cb(new Error('session closed'));
        for (let o = 0; o < chunk.length; o += CHUNK_SIZE) mux.sendBin(CH.TUNNEL, id, chunk.subarray(o, o + CHUNK_SIZE));
        await mux.drain();
        cb();
      },
      final(cb) { closedByUs = true; if (!mux.closed) mux.sendJson(CH.TUNNEL, { t: 'close', id }); cb(); },
      read() {},
      destroy(err, cb) {
        streams.delete(id);
        if (!closedByUs && !mux.closed) mux.sendJson(CH.TUNNEL, { t: 'close', id });
        cb(err);
      },
    });
    d.opened = new Promise((resolve, reject) => { d._opened = resolve; d._failed = reject; });
    d.opened.catch(() => {});
    if (mux.closed) {
      d._failed(new Error('session closed'));
      queueMicrotask(() => d.destroy());
      return d;
    }
    this.streams.set(id, d);
    mux.sendJson(CH.TUNNEL, { t: 'open', id, target });
    return d;
  }

  /** Listen on a local port and forward every connection to `target` on the remote PC. */
  listen(localPort, target, { bindHost = '127.0.0.1', onLog = () => {} } = {}) {
    const sockets = new Set();
    const server = net.createServer((sock) => {
      sockets.add(sock);
      const remote = this.openStream(target);
      onLog(`↔ ${sock.remoteAddress}:${sock.remotePort} → ${target}`);
      remote.opened.catch((e) => { onLog(`✖ ${target}: ${e.message}`); if (!sock.destroyed) sock.destroy(); });
      sock.pipe(remote).pipe(sock);
      sock.on('error', () => remote.destroy());
      remote.on('error', () => { if (!sock.destroyed) sock.destroy(); });
      sock.on('close', () => { sockets.delete(sock); remote.destroy(); });
      remote.on('close', () => { if (!sock.destroyed) sock.destroy(); });
    });
    const onMuxClose = () => {
      for (const s of sockets) s.destroy();
      sockets.clear();
      try { server.close(); } catch {}
    };
    this.mux.once('close', onMuxClose);
    server.once('close', () => {
      this.mux.off('close', onMuxClose);
      for (const s of sockets) s.destroy();
      sockets.clear();
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(localPort, bindHost, () => resolve(server));
    });
  }
}

/** Pins host identity keys in a JSON file (trust on first use). */
export function fileKeyStore(file) {
  const load = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  return {
    get: (id) => load()[id] || null,
    set: (id, key) => {
      const all = load();
      all[id] = key;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(all, null, 2), { mode: 0o600 });
    },
  };
}
