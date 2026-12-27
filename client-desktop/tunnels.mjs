import { ControlSocket, connectToDevice } from '@orbitdesk/protocol';
import { TunnelClient, fileKeyStore } from '@orbitdesk/protocol/node';

export class TunnelManager {
  constructor({ knownHostsFile = null, onEvent = null } = {}) {
    this.serverUrl = null;
    this.token = null;
    this.knownHostsFile = knownHostsFile;
    this.onEvent = onEvent;
    this.control = null;
    this.tunnels = new Map(); // id -> { id, deviceId, deviceName, target, localPort, server, mux, tunnelClient }
  }

  configure({ serverUrl, token, knownHostsFile } = {}) {
    if (knownHostsFile) this.knownHostsFile = knownHostsFile;
    const cleanUrl = serverUrl ? String(serverUrl).replace(/\/$/, '') : null;

    if (!cleanUrl || !token) {
      this.destroyAll();
      return { configured: false };
    }

    if (this.serverUrl === cleanUrl && this.token === token && this.control && !this.control.stopped) {
      return { configured: true };
    }

    if (this.serverUrl !== cleanUrl) {
      for (const id of [...this.tunnels.keys()]) this.stop(id);
    }

    if (this.control) {
      this.control.close();
      this.control = null;
    }

    this.serverUrl = cleanUrl;
    this.token = token;
    this.control = new ControlSocket(cleanUrl, token, {
      WS: globalThis.WebSocket,
      hello: { kind: 'desktop' },
    });
    this.control.on('auth-failed', (err) => {
      this.onEvent?.({ type: 'auth-failed', error: err });
      this.destroyAll();
    });
    return { configured: true };
  }

  async start({ deviceId, deviceName, target = '127.0.0.1:22', localPort = 0, pin, pass, knownKey = null, acceptNewKey = false }) {
    if (!this.serverUrl || !this.token || !this.control) {
      throw new Error('Sign in first before starting a tunnel.');
    }

    await this.control.ready();
    const id = Math.random().toString(36).slice(2, 10);
    // The window has its own list of keys. One that was compared there doesn't have to be compared again.
    const file = this.knownHostsFile ? fileKeyStore(this.knownHostsFile) : null;
    const keyStore = { get: (d) => file?.get(d) || knownKey, set: (d, key) => file?.set(d, key) };

    let newPass; // the window keeps these, for tunnels and everything else
    // Fails with the code NEED_PIN, HOST_KEY_NEW or HOST_KEY_CHANGED when the person has to answer something first.
    const mux = await connectToDevice({
      server: this.serverUrl,
      control: this.control,
      deviceId,
      purpose: 'tunnel',
      keyStore,
      passStore: { get: () => pass, set: (_id, given) => { newPass = given; } },
      pin,
      checkNewKey: true,
      acceptNewKey,
      WS: globalThis.WebSocket,
      client: { name: 'OrbitDesk Desktop', platform: process.platform, kind: 'desktop' },
      onState: (s) => { if (/Allow/.test(s)) this.onEvent?.({ type: 'waiting', id, deviceName }); },
    });

    const tunnelClient = new TunnelClient(mux);
    let tcpServer;
    try {
      tcpServer = await tunnelClient.listen(Number(localPort) || 0, target, {
        onLog: (message) => this.onEvent?.({ type: 'log', id, message }),
      });
    } catch (err) {
      mux.close('listen failed');
      throw err;
    }

    const port = tcpServer.address().port;
    const entry = {
      id,
      deviceId,
      deviceName: deviceName || deviceId,
      target,
      localPort: port,
      server: tcpServer,
      mux,
      tunnelClient,
      createdAt: Date.now(),
    };
    this.tunnels.set(id, entry);

    mux.on('close', (reason) => {
      if (!this.tunnels.has(id)) return;
      this.tunnels.delete(id);
      try { tcpServer.close(); } catch {}
      this.onEvent?.({ type: 'closed', id, reason });
    });

    return {
      id,
      deviceId: entry.deviceId,
      deviceName: entry.deviceName,
      target: entry.target,
      localPort: entry.localPort,
      createdAt: entry.createdAt,
      newPass,
    };
  }

  stop(id) {
    const t = this.tunnels.get(id);
    if (!t) return false;
    this.tunnels.delete(id);
    try { t.server.close(); } catch {}
    try { t.mux.close('stopped'); } catch {}
    this.onEvent?.({ type: 'stopped', id });
    return true;
  }

  list() {
    return [...this.tunnels.values()].map((t) => ({
      id: t.id,
      deviceId: t.deviceId,
      deviceName: t.deviceName,
      target: t.target,
      localPort: t.localPort,
      createdAt: t.createdAt,
    }));
  }

  destroyAll() {
    for (const id of [...this.tunnels.keys()]) this.stop(id);
    if (this.control) {
      this.control.close();
      this.control = null;
    }
    this.serverUrl = null;
    this.token = null;
  }
}
