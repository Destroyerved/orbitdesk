// Runs the OrbitDesk server inside the host app ("all-in-one" mode) using
// Electron's bundled Node, and publishes it to the internet through Tailscale
// Funnel or a Cloudflare quick tunnel — no router/port-forwarding needed.
const { app } = require('electron');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const run = (cmd, args, timeout = 20000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) =>
    resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout), stderr: String(stderr) }));
});

function findExe(name, candidates) {
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return name; // rely on PATH
}

const TAILSCALE = findExe('tailscale', ['C:\\Program Files\\Tailscale\\tailscale.exe']);
const CLOUDFLARED = findExe('cloudflared', ['C:\\Program Files (x86)\\cloudflared\\cloudflared.exe', 'C:\\Program Files\\cloudflared\\cloudflared.exe']);

class EmbeddedServer extends EventEmitter {
  constructor() {
    super();
    this.proc = null;
    this.port = null;
    this.log = [];
    this.cf = null;
    this.cfUrl = null;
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
      const timer = setTimeout(() => reject(new Error('Server did not start within 20 s — see the server log.')), 20000);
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

  async restart(opts) { await this.stop(); await new Promise((r) => setTimeout(r, 800)); return this.start(opts); }

  // ----------------------------------------------------------- exposure
  async tailscaleStatus() {
    const r = await run(TAILSCALE, ['status', '--json'], 8000);
    if (!r.ok && !r.stdout) return { installed: false };
    try {
      const j = JSON.parse(r.stdout);
      return {
        installed: true,
        running: j.BackendState === 'Running',
        dnsName: (j.Self?.DNSName || '').replace(/\.$/, ''),
        ip: j.Self?.TailscaleIPs?.[0] || null,
      };
    } catch { return { installed: true, running: false }; }
  }

  /** Publish via Tailscale Funnel on :8443 (keeps :443 free for anything else you already serve). */
  async enableFunnel(port, httpsPort = 8443) {
    const st = await this.tailscaleStatus();
    if (!st.installed) throw new Error('Tailscale is not installed. Get it from tailscale.com/download.');
    if (!st.running) throw new Error('Tailscale is not connected. Open Tailscale and sign in.');
    const r = await run(TAILSCALE, ['funnel', '--bg', `--https=${httpsPort}`, `http://127.0.0.1:${port}`], 30000);
    if (!r.ok) throw new Error((r.stderr || r.stdout || 'tailscale funnel failed').trim() + '\n\nFunnel must be allowed in your tailnet policy (admin console → Access controls).');
    return `https://${st.dnsName}${httpsPort === 443 ? '' : ':' + httpsPort}`;
  }

  async disableFunnel(httpsPort = 8443) {
    await run(TAILSCALE, ['funnel', `--https=${httpsPort}`, 'off'], 15000);
  }

  /** Temporary public URL through Cloudflare (changes on every restart). */
  startCloudflare(port) {
    if (this.cf) return Promise.resolve(this.cfUrl);
    return new Promise((resolve, reject) => {
      const cf = spawn(CLOUDFLARED, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { windowsHide: true });
      this.cf = cf;
      const timer = setTimeout(() => reject(new Error('cloudflared did not report a URL in 30 s.')), 30000);
      const onData = (d) => {
        const s = String(d);
        this._log('[cloudflared] ' + s.trim().split(/\r?\n/).pop());
        const m = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (m && !this.cfUrl) { this.cfUrl = m[0]; clearTimeout(timer); resolve(this.cfUrl); }
      };
      cf.stdout.on('data', onData);
      cf.stderr.on('data', onData);
      cf.on('error', () => { clearTimeout(timer); this.cf = null; reject(new Error('cloudflared is not installed. Get it from developers.cloudflare.com.')); });
      cf.on('exit', () => { this.cf = null; this.cfUrl = null; });
    });
  }

  stopCloudflare() { try { this.cf?.kill(); } catch {} this.cf = null; this.cfUrl = null; }
}

module.exports = { EmbeddedServer, run };
