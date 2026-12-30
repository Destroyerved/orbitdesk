// A web address without any account: Cloudflare's "quick tunnel".
//
// The address is new every time the tunnel starts, so this is for trying OrbitDesk out.
// lib/anywhere.js makes one that stays.
//
// cloudflared says it is connected long before anybody can open the address: Cloudflare publishes
// the name seconds, but often many minutes later (https://github.com/cloudflare/cloudflared/issues/1835).
// It also keeps running when its tunnel is gone. So the address itself is what gets checked.
const { spawn, execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const dns = require('node:dns').promises;
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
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
const ADDRESS_SECONDS = 45;
const NEVER_OPENED = 720; // looks, so an hour. Waiting beats a new address, because that starts from the beginning.
const NOT_OPEN_ANY_MORE = 3; // looks in a row, a minute apart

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

let nameServers; // Cloudflare's own ones for these addresses

/** Asks one DNS server for the addresses of a name. [] means there is no such name, null that it didn't answer. */
async function ask(resolver, name) {
  const answers = await Promise.all([resolver.resolve4(name), resolver.resolve6(name)].map((p) => p.catch((err) => (/^(ENOTFOUND|ENODATA)$/.test(err.code) ? [] : null))));
  const known = answers.filter(Boolean);
  return known.length ? known.flat() : null;
}

/** The same over HTTPS, for networks that let nobody ask other DNS servers. */
async function askOverHttps(name) {
  try {
    const answers = await Promise.all(['A', 'AAAA'].map(async (type) => {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${name}&type=${type}`, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) });
      return (await r.json()).Answer || [];
    }));
    return answers.flat().filter((a) => a.type === 1 || a.type === 28).map((a) => a.data);
  } catch { return null; }
}

/**
 * Where a new name leads. Cloudflare's own name servers are asked first: every other DNS server,
 * also this PC's, would remember for a while that the name doesn't exist, and keep saying so.
 */
async function lookUp(name) {
  try {
    if (!nameServers) {
      const names = await dns.resolveNs('trycloudflare.com');
      nameServers = (await Promise.all(names.map((n) => dns.resolve4(n)))).flat();
    }
    const resolver = new dns.Resolver({ timeout: 3000, tries: 1 });
    resolver.setServers(nameServers);
    const found = await ask(resolver, name);
    if (found) return found;
  } catch { /* offline, or not allowed here */ }
  return askOverHttps(name);
}

/** @returns {Promise<'open'|'closed'|'unknown'>}  closed: the internet works, but nobody can open the address */
async function look(url) {
  const { hostname } = new URL(url);
  const found = await lookUp(hostname);
  if (!found) return 'unknown';
  if (!found.length) return 'closed';
  const all = found.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  return new Promise((resolve) => {
    const req = https.get(`${url}/healthz`, {
      agent: false, timeout: 8000, lookup: (_name, o, done) => (o.all ? done(null, all) : done(null, all[0].address, all[0].family)),
    }, (res) => {
      res.resume();
      resolve(res.statusCode === 200 ? 'open' : res.statusCode === 530 ? 'closed' : 'unknown'); // 530: no tunnel behind the name
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve('unknown'));
    req.on('close', () => resolve('unknown'));
  });
}

/** Emits 'address' with a new address, or '' while there is none, and 'open' once it can be opened from anywhere. */
class QuickTunnel extends EventEmitter {
  /** Everything that touches the system can be replaced, so tests need neither Cloudflare nor a network. */
  constructor({ dir, installed, get = fetch, checkSigner = signer, probe = look, platform = process.platform, arch = process.arch, pause = 5000, every = 5000, connectSeconds = 30 }) {
    super();
    Object.assign(this, { dir, get, checkSigner, probe, platform, arch, pause, every, connectSeconds });
    this.installed = installed || QuickTunnel.findInstalled;
    this.url = '';
    this.open = false;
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
   * @returns {Promise<{ url:string, ready:boolean }>}  ready: the address already opens. If not, 'open' follows.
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
      const url = await this.launch(exe, port).catch((err) => {
        if (stopped() || !err.blocked) throw err;
        onStep('web', 'working', 'Trying another way through this network');
        return this.launch(exe, port, ['--protocol', 'http2']); // over TCP, like any web page
      });
      this.url = url;
      this.emit('address', url);
      onStep('web', 'working', 'Checking that it opens');
      this.watch(port);
      for (let i = 0; i < 4 && !this.open && !stopped(); i++) await sleep(this.every);
      if (stopped()) throw new Error('Stopped.');
      onStep('web', 'done');
      return { url, ready: this.open };
    } catch (err) {
      if (stopped()) throw new Error('Stopped.');
      this.stop();
      throw err;
    }
  }

  /** Looks at the address for as long as it is in use: until it opens, and then whether it still does. */
  async watch(port) {
    const turn = this.turn;
    for (let closed = 0; ;) {
      const state = await this.probe(this.url);
      if (turn !== this.turn) return;
      if (state === 'open') closed = 0;
      if (state === 'closed') closed++;
      if (state === 'open' && !this.open) {
        this.open = true;
        this.emit('open', this.url);
      }
      if (closed >= (this.open ? NOT_OPEN_ANY_MORE : NEVER_OPENED)) {
        this.lost(port);
        return;
      }
      await sleep(this.open ? this.every * 12 : this.every);
      if (turn !== this.turn) return;
    }
  }

  /** The address is gone for good. Cloudflare never gives the same one again, so this gets another. */
  lost(port) {
    this.url = '';
    this.open = false;
    this.emit('address', '');
    this.keep(port);
  }

  /** Runs cloudflared until it reports an address and a connection. */
  launch(exe, port, options = []) {
    // Someone's own cloudflared settings would stop a quick tunnel from working.
    fs.mkdirSync(this.dir, { recursive: true });
    const settings = path.join(this.dir, 'quick.yml');
    fs.writeFileSync(settings, 'no-autoupdate: true\n');
    const turn = this.turn;
    const [cmd, ...before] = [].concat(exe);
    const proc = spawn(cmd, [...before, 'tunnel', '--config', settings, '--no-autoupdate', ...options, '--url', `http://127.0.0.1:${port}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    return new Promise((resolve, reject) => {
      let text = '';
      let up = false;
      let blocked = false; // it has an address but gets no connection, so this network stops the usual one
      const late = () => {
        reject(Object.assign(new Error("Cloudflare didn't answer in time. Check your internet connection and try again."), { blocked }));
        if (this.proc === proc) this.proc = null;
        proc.kill();
      };
      let timer = setTimeout(late, ADDRESS_SECONDS * 1000);
      const read = (d) => {
        if (up) return;
        text += d;
        const url = ADDRESS.exec(text)?.[0];
        if (url && !blocked) {
          blocked = true;
          clearTimeout(timer);
          timer = setTimeout(late, this.connectSeconds * 1000);
        }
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
        this.lost(port); // it was working and ended by itself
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
    this.open = false;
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
