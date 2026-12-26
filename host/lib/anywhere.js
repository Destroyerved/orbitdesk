// "Reach this PC from anywhere": one call that installs Tailscale if it is missing,
// signs in, gives the built-in server a public HTTPS address (Tailscale Funnel) and
// makes SSH reachable on the person's own Tailscale network.
//
// SSH stays closed to everyone else: Windows' SSH server only listens on this PC
// itself, and Tailscale passes port 22 on to it.
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');

const DOWNLOAD = 'https://pkgs.tailscale.com/stable/';
const SIGNER = 'Tailscale Inc.';
const FUNNEL_PORTS = [443, 8443, 10000]; // the only ports Funnel offers
const TO_DO_PAGE = /^https:\/\/(login|console)\.tailscale\.com\//;
const PERSON_MINUTES = 15;               // how long to wait for someone to finish in the browser

/** Why the elevated part failed, by exit code. */
const ADMIN_ERRORS = {
  10: 'The Tailscale download was not signed by Tailscale, so it was not installed.',
  11: 'Windows could not install Tailscale. Another installation may be running; try again in a minute.',
  12: "Windows could not add its SSH server. It downloads it from Windows Update, so check that updates aren't blocked on this PC.",
  13: "Windows' SSH server would not start.",
  1223: 'Windows asked for permission and did not get it. Press the button again and choose Yes.',
};

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * PowerShell that keeps the SSH server to this PC. The line has to come first: Windows'
 * default file ends in a Match block, where sshd refuses it and won't start.
 * OrbitDesk 1.1.0 put it there, so that copy is taken out.
 */
const SSHD_CONFIG = `
function Set-OrbitSshd([string]$cfg) {
  $lines = @([IO.File]::ReadAllLines($cfg) | Where-Object { $_ -notmatch '^\\s*ListenAddress 127\\.0\\.0\\.1\\s*$' -and $_ -notmatch '^# OrbitDesk:' })
  $head = @('# OrbitDesk: only this PC can reach SSH directly. Tailscale passes connections on.', 'ListenAddress 127.0.0.1')
  [IO.File]::WriteAllLines($cfg, [string[]]($head + $lines), (New-Object Text.UTF8Encoding $false))
}`;

/** The part that needs administrator rights, as one script so Windows asks once. */
function adminScript({ msi = null, ssh = false }) {
  const parts = ["$ErrorActionPreference='Stop'", "$ProgressPreference='SilentlyContinue'"];
  if (msi) {
    // Checked and run from a folder that only administrators can write to, so the
    // file can't be swapped between the check and the installation.
    parts.push(`
$dir = Join-Path $env:ProgramFiles ('OrbitDesk-setup-' + [guid]::NewGuid())
New-Item -ItemType Directory $dir | Out-Null
$msi = Join-Path $dir 'tailscale.msi'
$code = 0
try {
  Copy-Item -LiteralPath ${quote(msi)} $msi
  $sig = Get-AuthenticodeSignature -LiteralPath $msi
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -ne '${SIGNER}') { $code = 10 }
  else {
    $p = Start-Process msiexec.exe -Wait -PassThru -ArgumentList '/i', ('"' + $msi + '"'), '/qn', '/norestart'
    if (@(0, 1641, 3010) -notcontains $p.ExitCode) { $code = 11 }
  }
} catch { $code = 11 } finally { Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue }
if ($code) { exit $code }`);
  }
  if (ssh) {
    // An SSH server that was already set up here keeps its settings.
    parts.push(`${SSHD_CONFIG}
$cfg = Join-Path $env:ProgramData 'ssh\\sshd_config'
$mine = $false
try {
  if (-not (Get-Service sshd -ErrorAction SilentlyContinue)) {
    Add-WindowsCapability -Online -Name 'OpenSSH.Server~~~~0.0.1.0' | Out-Null
    $mine = $true
  }
} catch { exit 12 }
try {
  if (-not $mine -and (Test-Path $cfg) -and (Select-String -Path $cfg -Pattern '^ListenAddress 127\\.0\\.0\\.1\\s*$' -Quiet)) { $mine = $true }
  Set-Service sshd -StartupType Automatic
  if ($mine) {
    Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue | Disable-NetFirewallRule
    if (-not (Test-Path $cfg)) { Start-Service sshd; Stop-Service sshd }
    Set-OrbitSshd $cfg
    Restart-Service sshd
  } else { Start-Service sshd }
} catch { exit 13 }`);
  }
  parts.push('exit 0');
  return parts.join('\n');
}

/** Runs a script as administrator and returns its exit code. `onAccepted` is called once someone has pressed Yes. */
function runAsAdmin(script, onAccepted = () => {}, verb = 'RunAs') {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const launcher = `try { $p = Start-Process powershell.exe -Verb ${verb} -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded}'; $null = $p.Handle } catch { exit 1223 }
'accepted'; $p.WaitForExit(); exit $p.ExitCode`;
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', launcher], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.on('data', (d) => { if (String(d).includes('accepted')) onAccepted(); });
    child.on('error', () => resolve(1));
    child.on('close', (code) => resolve(code ?? 1));
  });
}

async function download(arch, dest, onProgress) {
  const res = await fetch(`${DOWNLOAD}tailscale-setup-latest-${arch}.msi`);
  if (!res.ok) throw new Error(`Tailscale's download page answered ${res.status}. Try again later.`);
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(dest);
  let got = 0;
  let shown = -1;
  try {
    for await (const chunk of res.body) {
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      const percent = total ? Math.floor((got / total) * 100) : 0;
      if (percent !== shown) { shown = percent; onProgress(percent); }
    }
  } finally { await new Promise((r) => out.end(r)); }
  if (total && got !== total) throw new Error('The Tailscale download was cut off. Try again.');
}

const sshAnswers = (port = 22) => new Promise((resolve) => {
  const s = net.connect({ host: '127.0.0.1', port, timeout: 3000 });
  const done = (ok) => { s.destroy(); resolve(ok); };
  s.once('data', (d) => done(d.toString('latin1').startsWith('SSH-')));
  s.once('error', () => done(false));
  s.once('timeout', () => done(false));
  s.once('close', () => done(false));
});

/** The first request makes Tailscale fetch the certificate, which takes some seconds. */
async function webAnswers(url) {
  for (let i = 0; i < 4; i++) {
    try { if ((await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(15000) })).ok) return true; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/** `ssh` for this PC; Windows names may contain spaces. */
function sshCommand(user, host) {
  const target = `${user}@${host}`;
  return /^[\w.@-]+$/.test(target) ? `ssh ${target}` : `ssh "${target}"`;
}

class Anywhere {
  /** Everything that touches the system can be replaced, so tests don't need Tailscale. */
  constructor({ openUrl, exe, admin = runAsAdmin, fetchInstaller = download, sshReady = sshAnswers, probe = webAnswers, pause = 2000, platform = process.platform } = {}) {
    Object.assign(this, { openUrl, admin, fetchInstaller, sshReady, probe, pause, platform });
    this.exe = exe || Anywhere.findTailscale;
    this.children = new Set();
    this.cancelled = false;
  }

  /** Looked up every time: it may have been installed since the app started. */
  static findTailscale() {
    const places = process.platform === 'win32'
      ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe')]
      : ['/usr/bin/tailscale', '/usr/local/bin/tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'];
    const found = places.find((p) => fs.existsSync(p));
    return found ? [found] : null;
  }

  run(args, timeout = 20000) {
    const exe = this.exe();
    if (!exe) return Promise.resolve({ ok: false, missing: true, stdout: '', stderr: '' });
    return new Promise((resolve) => {
      execFile(exe[0], [...exe.slice(1), ...args], { timeout, windowsHide: true }, (err, stdout, stderr) =>
        resolve({ ok: !err, missing: err?.code === 'ENOENT', stdout: String(stdout), stderr: String(stderr) }));
    });
  }

  async status() {
    const r = await this.run(['status', '--json'], 8000);
    if (r.missing) return { installed: false, running: false, dnsName: '', state: '' };
    let j = {};
    try { j = JSON.parse(r.stdout); } catch { /* the service is still starting */ }
    return {
      installed: true,
      running: j.BackendState === 'Running',
      state: j.BackendState || '',
      dnsName: String(j.Self?.DNSName || '').replace(/\.$/, ''),
      keyExpiry: j.Self?.KeyExpiry || null, // when Tailscale will ask to sign in again; null if never
    };
  }

  async served() {
    const r = await this.run(['serve', 'status', '--json'], 8000);
    try { return JSON.parse(r.stdout) || {}; } catch { return {}; }
  }

  cancel() {
    this.cancelled = true;
    this.stop?.();
    for (const c of this.children) c.kill();
  }

  check() { if (this.cancelled) throw new Error('Stopped.'); }

  /**
   * Installs what is missing behind one permission prompt.
   * `accepted` resolves when someone has pressed Yes, `done` when everything is installed.
   * Windows can't be interrupted, so after Stop it finishes on its own; pressing the button
   * again joins that instead of starting a second one.
   */
  install({ tailscale, ssh, onDownload, onPrompt }) {
    if (this.installing) return this.installing;
    let accept;
    const accepted = new Promise((r) => { accept = r; });
    const done = (async () => {
      await null; // so that the lines below this function have run
      let dir = null;
      let msi = null;
      try {
        if (tailscale) {
          dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbitdesk-'));
          msi = path.join(dir, 'tailscale.msi');
          const arch = { x64: 'amd64', arm64: 'arm64', ia32: 'x86' }[os.machine() === 'arm64' ? 'arm64' : process.arch] || 'amd64';
          await this.fetchInstaller(arch, msi, (p) => { this.check(); onDownload(p); });
        }
        this.check();
        onPrompt();
        const code = await this.admin(adminScript({ msi, ssh }), accept);
        if (code) throw new Error(ADMIN_ERRORS[code] || `The installation failed (code ${code}).`);
      } finally {
        this.installing = null;
        if (dir) fs.rmSync(dir, { recursive: true, force: true });
      }
    })();
    done.catch(() => {}); // it may fail while the steps below are busy with something else
    this.installing = { accepted: Promise.race([accepted, done]), done };
    this.installing.accepted.catch(() => {});
    return this.installing;
  }

  /**
   * Runs a command that may need the person to do something in their browser first.
   * Tailscale prints the address to visit and waits; each address is opened once.
   */
  interactive(args, onVisit) {
    this.visited ??= new Set();
    return new Promise((resolve, reject) => {
      const exe = this.exe();
      if (!exe) { reject(new Error('Tailscale is not installed.')); return; }
      const child = spawn(exe[0], [...exe.slice(1), ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      this.children.add(child);
      let text = '';
      let asked = false;
      const timer = setTimeout(() => child.kill(), PERSON_MINUTES * 60e3);
      const read = (d) => {
        text += d;
        // Only complete lines: an address may arrive in two pieces.
        for (const [, url] of text.matchAll(/(https:\/\/[^\s"]+)\s*\n/g)) {
          if (!TO_DO_PAGE.test(url)) continue; // help pages are only for reading
          asked = true;
          if (this.visited.has(url)) continue;
          this.visited.add(url);
          onVisit(url);
          this.openUrl(url);
        }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.on('error', reject);
      child.on('close', (code) => {
        clearTimeout(timer);
        this.children.delete(child);
        resolve({ ok: code === 0, asked, text: text.trim() });
      });
    });
  }

  /**
   * @param {object} o
   * @param {number|null} o.webPort   port of the built-in server, or null to leave the web address out
   * @param {boolean} o.ssh           also set up SSH
   * @param {string} o.user           Windows user name, for the ssh command
   * @param {(step:string, state:'working'|'waiting'|'done', text?:string)=>void} o.onStep
   * @param {(web:{ url:string, webPort:number })=>void} o.onWeb  the web address works; SSH may still take minutes
   * @returns {Promise<{ url:string, webPort:number|null, ssh:string, ready?:boolean }>}  ready: the web address already answers
   */
  async setup({ webPort = null, ssh = true, user = os.userInfo().username, onStep = () => {}, onWeb = () => {} }) {
    this.cancelled = false;
    const stopped = new Promise((_, reject) => { this.stop = () => reject(new Error('Stopped.')); });
    stopped.catch(() => {});
    const orStop = (p) => Promise.race([p, stopped]);
    this.visited = new Set();
    let st = await this.status();

    // 1. Install what is missing. Windows' SSH server can take ten minutes to arrive, so the
    //    next steps carry on as soon as Tailscale is there.
    const needTailscale = !st.installed;
    const needSsh = ssh && !(await this.sshReady());
    if ((needTailscale || needSsh) && this.platform !== 'win32') {
      throw new Error(needTailscale ? 'Install Tailscale from tailscale.com/download, then press the button again.' : 'Install and start an SSH server on this computer (on Ubuntu: sudo apt install openssh-server), then press the button again.');
    }
    let installing = null;
    if (needTailscale || needSsh) {
      const step = needTailscale ? 'install' : 'ssh';
      if (needTailscale) onStep('install', 'working', 'Downloading Tailscale');
      installing = this.install({
        tailscale: needTailscale, ssh: needSsh,
        onDownload: (p) => onStep('install', 'working', `Downloading Tailscale, ${p}%`),
        onPrompt: () => onStep(step, 'waiting', 'Windows is asking for permission. Choose Yes.'),
      });
      await orStop(installing.accepted);
      if (needTailscale) {
        onStep('install', 'working', 'Installing Tailscale');
        let over = false;
        let failed = null;
        installing.done.then(() => { over = true; }, (err) => { failed = err; });
        for (let left = 30; ; ) {
          st = await this.status();
          if (st.state) break; // its service answers
          if (failed) throw failed;
          if (over && !--left) throw new Error('Tailscale was installed but cannot be found. Restart this PC and press the button again.');
          await orStop(new Promise((r) => setTimeout(r, this.pause)));
        }
      }
      if (needSsh) onStep('ssh', 'working', 'Windows is downloading its SSH server. This often takes five to ten minutes.');
    }
    onStep('install', 'done');
    this.check();

    // 2. Sign in.
    if (!st.running) {
      onStep('signin', 'working', 'Connecting to Tailscale');
      const r = await this.interactive(['up'], () => onStep('signin', 'waiting', 'Sign in to Tailscale in your browser. A free account is enough. If Tailscale opens a window of its own, you can close it.'));
      this.check();
      st = await this.status();
      if (!st.running) throw new Error(r.asked ? "Tailscale isn't signed in yet. Press the button again to finish." : lastLine(r.text) || 'Tailscale could not connect.');
    }
    // Without this, Windows disconnects Tailscale whenever nobody is signed in to the PC.
    await this.run(['set', '--unattended=true']);
    onStep('signin', 'done', st.dnsName);
    this.check();

    // 3. A public address for the web app.
    const result = { url: '', webPort: null, ssh: '' };
    if (webPort) {
      onStep('web', 'working', 'Getting a web address');
      result.webPort = await this.publish(webPort, st.dnsName, () => onStep('web', 'waiting', 'Tailscale is asking you to allow Funnel, its name for public addresses. Allow it in your browser.'));
      result.url = `https://${st.dnsName}${result.webPort === 443 ? '' : `:${result.webPort}`}`;
      onStep('web', 'working', 'Getting its security certificate');
      result.ready = await this.probe(result.url);
      onStep('web', 'done', result.url);
      onWeb({ url: result.url, webPort: result.webPort });
      this.check();
    }

    // 4. SSH, for the person's own Tailscale devices only.
    if (ssh) {
      if (needSsh) {
        await orStop(installing.done);
        if (!(await this.sshReady())) throw new Error("Windows' SSH server isn't answering on port 22. Press the button again.");
      }
      onStep('ssh', 'working', 'Connecting SSH');
      const held = (await this.served()).TCP?.['22'];
      if (held && held.TCPForward !== '127.0.0.1:22') throw new Error('Tailscale already uses port 22 of this PC for something else.');
      const r = await this.run(['serve', '--bg', '--tcp=22', 'tcp://127.0.0.1:22'], 30000);
      const on = (await this.served()).TCP?.['22']?.TCPForward;
      if (!r.ok || !on) throw new Error(`Tailscale could not pass SSH on. ${lastLine(r.stderr || r.stdout)}`.trim());
      result.ssh = sshCommand(user, st.dnsName);
      onStep('ssh', 'done', result.ssh);
    }
    return result;
  }

  /** Publishes the web server and returns the public port. Never takes over a port that serves something else. */
  async publish(localPort, dnsName, onVisit) {
    const target = `http://127.0.0.1:${localPort}`;
    const before = await this.served();
    const holder = (p) => before.Web?.[`${dnsName}:${p}`]?.Handlers;
    const port = FUNNEL_PORTS.find((p) => holder(p)?.['/']?.Proxy === target)
      || FUNNEL_PORTS.find((p) => !before.TCP?.[p]);
    if (!port) throw new Error('Ports 443, 8443 and 10000 are all in use on Tailscale already.');

    const until = Date.now() + PERSON_MINUTES * 60e3;
    for (;;) {
      const r = await this.interactive(['funnel', '--bg', '--yes', `--https=${port}`, target], onVisit);
      this.check();
      if ((await this.served()).AllowFunnel?.[`${dnsName}:${port}`]) return port;
      // Some versions print the address and quit instead of waiting. Then ask again until it's allowed.
      if (!r.asked) throw new Error(`Tailscale did not allow a public address. ${lastLine(r.text)}`.trim());
      if (Date.now() > until) throw new Error("Funnel wasn't allowed in time. Press the button again to finish.");
      await new Promise((done) => setTimeout(done, this.pause));
    }
  }

  /** What is on right now, read from Tailscale and not from our own notes. */
  async overview(webPort) {
    const st = await this.status();
    const [sshServer, served] = await Promise.all([this.sshReady(), st.installed ? this.served() : {}]);
    return {
      ...st, sshServer,
      web: st.running && !!webPort && !!served.AllowFunnel?.[`${st.dnsName}:${webPort}`],
      ssh: st.running && sshServer && served.TCP?.['22']?.TCPForward === '127.0.0.1:22',
    };
  }

  /** Windows' SSH server for this PC only, for use through OrbitDesk tunnels without Tailscale. */
  async enableSshOnly() {
    if (this.platform !== 'win32') throw new Error('Turn on the SSH server in this computer\'s own settings.');
    if (await this.sshReady()) return;
    const code = await this.admin(adminScript({ ssh: true }));
    if (code) throw new Error(ADMIN_ERRORS[code] || `Windows' SSH server could not be turned on (code ${code}).`);
  }

  /** Takes back both addresses. Tailscale and the SSH server stay installed. */
  async turnOff({ webPort = null, ssh = true } = {}) {
    if (webPort) await this.run(['funnel', `--https=${webPort}`, 'off'], 15000);
    if (ssh) await this.run(['serve', '--tcp=22', 'off'], 15000);
  }
}

/** What Tailscale said, as one line. */
const lastLine = (s) => (/access denied|--operator/i.test(s)
  ? 'It only takes orders from the administrator here. Run this once in a terminal, then press the button again: sudo tailscale set --operator=$USER'
  : String(s || '').trim().split(/\r?\n/).filter(Boolean).pop() || '');

module.exports = { Anywhere, adminScript, SSHD_CONFIG, sshCommand, sshAnswers, runAsAdmin };
