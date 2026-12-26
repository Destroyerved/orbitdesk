// A web address without any account: Cloudflare's "quick tunnel".
//
// The address is new every time the tunnel starts, so this is for trying OrbitDesk out.
// lib/anywhere.js makes one that stays.
const { spawn, execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');

const RELEASE = 'https://api.github.com/repos/cloudflare/cloudflared/releases/latest';
const SIGNER = 'Cloudflare, Inc.';
const FILES = {
  'win32-x64': 'cloudflared-windows-amd64.exe',
  'win32-arm64': 'cloudflared-windows-amd64.exe', // Windows on ARM runs it
  'win32-ia32': 'cloudflared-windows-386.exe',
  'linux-x64': 'cloudflared-linux-amd64',
  'linux-arm64': 'cloudflared-linux-arm64',
};
const MAX_AGE = 60 * 24 * 3600e3; // our own copy is renewed after this long
const START_SECONDS = 45;

// Its error messages mention api.trycloudflare.com, which is not an address for this PC.
const ADDRESS = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com(?=[\s|"]|$)/m;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Windows only: who signed the file, or '' if the signature isn't valid. */
function signer(file) {
  const script = `$s = Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}'; if ($s.Status -eq 'Valid') { $s.SignerCertificate.GetNameInfo('SimpleName', $false) }`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 60000 },
      (err, out) => resolve(err ? '' : String(out).trim()));
  });
}

/**
 * Whether the address opens. The name is new, so it is first looked up at Cloudflare: asking
 * the PC's own DNS too early would make it remember for a while that there is no such name.
 */
async function opens(url) {
  const { hostname } = new URL(url);
  for (let i = 0; i < 15; i++) {
    try {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${hostname}&type=A`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
      if ((await r.json()).Answer?.length) break;
    } catch { /* try again */ }
    await sleep(1500);
  }
  for (let i = 0; i < 5; i++) {
    try { if ((await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(8000) })).ok) return true; } catch { /* not yet */ }
    await sleep(1500);
  }
  return false;
}

/** Emits 'address' with the new address, or '' while there is none. */
class QuickTunnel extends EventEmitter {
  /** Everything that touches the system can be replaced, so tests need neither Cloudflare nor a network. */
  constructor({ dir, installed, get = fetch, checkSigner = signer, probe = opens, platform = process.platform, arch = process.arch, pause = 5000 }) {
    super();
    Object.assign(this, { dir, get, checkSigner, probe, platform, arch, pause });
    this.installed = installed || QuickTunnel.findInstalled;
    this.url = '';
    this.proc = null;
    this.turn = 0; // goes up with every start and stop, so that older work notices it is out of date
  }

  /** A copy the person installed. */
  static findInstalled() {
    return [
      'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe', 'C:\\Program Files\\cloudflared\\cloudflared.exe',
      '/usr/local/bin/cloudflared', '/usr/bin/cloudflared',
    ].find((p) => fs.existsSync(p)) || null;
  }

  get ownCopy() { return path.join(this.dir, this.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared'); }

  /** Downloads cloudflared from Cloudflare's releases and keeps it only if it is the published file. */
  async download(onProgress, signal) {
    const name = FILES[`${this.platform}-${this.arch}`];
    if (!name) throw new Error('Cloudflare has no tunnel program for this kind of computer. Use Tailscale instead.');
    const list = await this.get(RELEASE, { headers: { accept: 'application/vnd.github+json' }, signal });
    if (!list.ok) throw new Error(`Cloudflare's download page answered ${list.status}. Try again in a few minutes.`);
    const file = (await list.json()).assets?.find((a) => a.name === name);
    const expected = /^sha256:([0-9a-f]{64})$/.exec(file?.digest || '')?.[1];
    if (!expected) throw new Error("Cloudflare's download page doesn't list a checksum, so the file can't be checked. Try again later.");

    fs.mkdirSync(this.dir, { recursive: true });
    const part = `${this.ownCopy}.${process.pid}.part`;
    try {
      const res = await this.get(file.browser_download_url, { signal });
      if (!res.ok) throw new Error(`The download failed (${res.status}). Try again in a few minutes.`);
      const hash = createHash('sha256');
      const out = fs.createWriteStream(part, { mode: 0o755 });
      let got = 0;
      let shown = -1;
      try {
        for await (const chunk of res.body) {
          hash.update(chunk);
          got += chunk.length;
          if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
          const percent = file.size ? Math.min(100, Math.floor((got / file.size) * 100)) : 0;
          if (percent !== shown) { shown = percent; onProgress(percent); }
        }
      } finally { await new Promise((r) => out.end(r)); }
      if (hash.digest('hex') !== expected) throw new Error('The download is not the file Cloudflare published, so it was deleted. Try again.');
      if (this.platform === 'win32' && await this.checkSigner(part) !== SIGNER) throw new Error('The download was not signed by Cloudflare, so it was deleted.');
      fs.renameSync(part, this.ownCopy);
    } finally { fs.rmSync(part, { force: true }); }
    return this.ownCopy;
  }

  async program(onStep, signal) {
    const theirs = this.installed();
    if (theirs) return theirs;
    const have = fs.existsSync(this.ownCopy);
    if (have && Date.now() - fs.statSync(this.ownCopy).mtimeMs < MAX_AGE) return this.ownCopy;
    onStep('program', 'working', "Downloading Cloudflare's tunnel program");
    try {
      return await this.download((p) => onStep('program', 'working', `Downloading Cloudflare's tunnel program, ${p}%`), signal);
    } catch (err) {
      if (have && !signal.aborted) return this.ownCopy; // an old one is better than none
      throw err;
    }
  }

  /**
   * @param {number} port  port of the built-in server
   * @param {(step:'program'|'web', state:'working'|'done', text?:string)=>void} [onStep]
   * @returns {Promise<{ url:string, ready:boolean }>}  ready: the address already opens
   */
  async start(port, onStep = () => {}) {
    this.stop();
    const turn = this.turn;
    const stopped = () => turn !== this.turn;
    const abort = new AbortController();
    this.abort = abort;
    try {
      const exe = await this.program(onStep, abort.signal);
      if (stopped()) throw new Error('Stopped.');
      onStep('program', 'done');
      onStep('web', 'working', 'Getting a web address');
      const url = await this.launch(exe, port);
      onStep('web', 'working', 'Waiting for the address to open');
      const ready = await this.probe(url);
      if (stopped()) throw new Error('Stopped.');
      this.url = url;
      this.emit('address', url);
      onStep('web', 'done', url);
      return { url, ready };
    } catch (err) {
      if (stopped()) throw new Error('Stopped.');
      this.stop();
      throw err;
    }
  }

  /** Runs cloudflared until it reports an address and a connection. */
  launch(exe, port) {
    // Someone's own cloudflared settings would stop a quick tunnel from working.
    fs.mkdirSync(this.dir, { recursive: true });
    const settings = path.join(this.dir, 'quick.yml');
    fs.writeFileSync(settings, 'no-autoupdate: true\n');
    const turn = this.turn;
    const [cmd, ...before] = [].concat(exe);
    const proc = spawn(cmd, [...before, 'tunnel', '--config', settings, '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    return new Promise((resolve, reject) => {
      let text = '';
      let up = false;
      const timer = setTimeout(() => { reject(new Error("Cloudflare didn't give an address in time. Check your internet connection and try again.")); proc.kill(); }, START_SECONDS * 1000);
      const read = (d) => {
        if (up) return;
        text += d;
        const url = ADDRESS.exec(text)?.[0];
        if (!url || !/Registered tunnel connection/.test(text)) return;
        up = true;
        clearTimeout(timer);
        resolve(url);
      };
      proc.stdout.on('data', read);
      proc.stderr.on('data', read);
      proc.on('error', (err) => { clearTimeout(timer); reject(new Error(`Cloudflare's tunnel program would not start. ${err.message}`)); });
      proc.on('exit', () => {
        clearTimeout(timer);
        if (this.proc === proc) this.proc = null;
        if (turn !== this.turn) { reject(new Error('Stopped.')); return; }
        if (!up) { reject(new Error(why(text))); return; }
        // It was working and ended by itself: get a new address.
        this.url = '';
        this.emit('address', '');
        this.keep(port);
      });
    });
  }

  /** Starts in the background and keeps trying, for example while the PC is still getting online. */
  async keep(port) {
    this.stop();
    let turn = this.turn;
    for (let wait = this.pause; turn === this.turn; wait = Math.min(wait * 2, 60000)) {
      const attempt = this.start(port);
      turn = this.turn; // start() begins a new turn
      try { await attempt; return; } catch (err) {
        if (err.message === 'Stopped.') return;
        turn = this.turn; // a failed start ends its own turn
      }
      await sleep(wait);
    }
  }

  stop() {
    this.turn++;
    this.abort?.abort();
    this.abort = null;
    this.url = '';
    const { proc } = this;
    this.proc = null;
    proc?.kill();
  }
}

/** The reason in cloudflared's own log, without its time stamps. */
function why(text) {
  if (/429|Too Many Requests/i.test(text)) return 'Cloudflare is giving out too many addresses right now. Try again in a few minutes.';
  const line = text.split(/\r?\n/).filter((l) => /\b(ERR|FTL)\b|error|failed/i.test(l)).pop() || '';
  return `Cloudflare could not make an address. ${line.replace(/^\S+Z\s+(ERR|FTL|INF)\s+/, '').slice(0, 200)}`.trim();
}

module.exports = { QuickTunnel, ADDRESS };
