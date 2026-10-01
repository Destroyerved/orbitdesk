import net from 'node:net';
import { connectToDevice, CH } from '@orbitdesk/protocol';

export class TunnelManager {
  constructor({ serverUrl, control }) {
    this.serverUrl = serverUrl;
    this.control = control;
    this.tunnels = new Map(); // id -> { server, deviceId, target, localPort }
  }

  async start({ deviceId, target = '127.0.0.1:22', localPort = 0, askPin }) {
    const id = Math.random().toString(36).slice(2);

    const tcpServer = net.createServer((socket) => {
      this._handleConnection({ socket, deviceId, target, askPin });
    });

    await new Promise((resolve, reject) => {
      tcpServer.listen(localPort, '127.0.0.1', () => resolve());
      tcpServer.on('error', reject);
    });

    const port = tcpServer.address().port;
    const info = { id, deviceId, target, localPort: port, server: tcpServer };
    this.tunnels.set(id, info);

    return { id, port, target, deviceId };
  }

  async _handleConnection({ socket, deviceId, target, askPin }) {
    try {
      const mux = await connectToDevice({
        server: this.serverUrl,
        control: this.control,
        deviceId,
        purpose: 'tunnel',
        askPin,
      });

      const sid = mux.nextStreamId();
      await mux.request(CH.TUNNEL, { t: 'open', sid, target });

      socket.on('data', async (chunk) => {
        if (mux.closed) return socket.destroy();
        mux.sendBin(CH.TUNNEL, sid, chunk);
        await mux.drain();
      });

      mux.on('bin:' + CH.TUNNEL, (sId, chunk) => {
        if (sId === sid && !socket.destroyed) {
          socket.write(chunk);
        }
      });

      socket.on('close', () => {
        mux.sendJson(CH.TUNNEL, { t: 'close', sid });
        mux.close();
      });

      socket.on('error', () => {
        mux.close();
      });
    } catch (err) {
      console.warn('[tunnel] failed to establish:', err.message);
      socket.destroy();
    }
  }

  stop(id) {
    const t = this.tunnels.get(id);
    if (t) {
      t.server.close();
      this.tunnels.delete(id);
      return true;
    }
    return false;
  }

  list() {
    return [...this.tunnels.values()].map((t) => ({
      id: t.id,
      deviceId: t.deviceId,
      target: t.target,
      localPort: t.localPort,
    }));
  }

  destroyAll() {
    for (const t of this.tunnels.values()) {
      try { t.server.close(); } catch {}
    }
    this.tunnels.clear();
  }
}
