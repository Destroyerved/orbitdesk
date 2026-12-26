// Runs the OrbitDesk server inside the host app, using Electron's bundled Node.
// lib/anywhere.js and lib/quick-tunnel.js give it a public address.
const { app } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

class EmbeddedServer extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.port = null;
    this.log = [];
  }

  entry() {
    const packaged = path.join(process.resourcesPath || '', 'server', 'src', 'index.js');
    if (app.isPackaged && fs.existsSync(packaged)) return packaged;
    return path.join(__dirname, '..', '..', 'server', 'src', 'index.js');
  }

  get running() { return !!this.proc; }
  get localUrl() { return `http://127.0.0.1:${this.port}`; }

  _log(line) {
    this.log.push(`[${new Date().toLocaleTimeString()}] ${line}`);
    if (this.log.length > 300) this.log.shift();
    this.emit('log', line);
  }

  start({ port = 7443, publicUrl = '' } = {}) {
    if (this.proc) return Promise.resolve(this.localUrl);
    this.port = port;
    const env = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      ORBIT_PORT: String(port),
      ORBIT_HOST: '127.0.0.1',
      ORBIT_DATA: path.join(app.getPath('userData'), 'server-data'),
      ORBIT_PUBLIC_URL: publicUrl || '',
    };
    return new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, [this.entry()], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
      this.proc = proc;
      const timer = setTimeout(() => reject(new Error('The server did not start within 20 seconds. Another program may be using its port.')), 20000);
      proc.stdout.on('data', (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => this._log(l)));
      proc.stderr.on('data', (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => this._log('! ' + l)));
      proc.on('message', (m) => {
        if (m?.t === 'listening') { clearTimeout(timer); this.emit('state'); resolve(this.localUrl); }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        this._log(`server exited (${code})`);
        this.proc = null;
        this.emit('state');
        reject(new Error(`Server exited with code ${code}. Is port ${port} already in use?`));
      });
    });
  }

  async stop() {
    const p = this.proc;
    if (!p) return;
    this.proc = null;
    p.removeAllListeners('exit');
    try { p.send('shutdown'); } catch {}
    setTimeout(() => { try { p.kill(); } catch {} }, 1500);
    this.emit('state');
  }

  /** The running server shows this address to people who add a computer. */
  setPublicUrl(url) { try { this.proc?.send({ t: 'public-url', url }); } catch { /* it reads it at the next start */ } }
}

module.exports = { EmbeddedServer };
