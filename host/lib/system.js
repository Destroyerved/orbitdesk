// OS-level helpers used by the host main process.
const { execFile, spawn } = require('node:child_process');
const os = require('node:os');
const fs = require('node:fs');
const { run } = require('./server-runner');

const POWER_WIN = {
  lock: ['rundll32.exe', ['user32.dll,LockWorkStation']],
  sleep: ['rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']],
  signout: ['shutdown.exe', ['/l']],
  restart: ['shutdown.exe', ['/r', '/t', '10', '/c', 'Restart requested remotely via OrbitDesk']],
  shutdown: ['shutdown.exe', ['/s', '/t', '10', '/c', 'Shutdown requested remotely via OrbitDesk']],
  cancel: ['shutdown.exe', ['/a']],
};

const POWER_LINUX = {
  lock: ['loginctl', ['lock-session']],
  sleep: ['systemctl', ['suspend']],
  signout: ['loginctl', ['terminate-user', os.userInfo().username]],
  restart: ['systemctl', ['reboot']],
  shutdown: ['systemctl', ['poweroff']],
};

const POWER_MAC = {
  lock: ['pmset', ['displaysleepnow']],
  sleep: ['pmset', ['sleepnow']],
  restart: ['osascript', ['-e', 'tell app "System Events" to restart']],
  shutdown: ['osascript', ['-e', 'tell app "System Events" to shut down']],
};

function power(action) {
  const table = process.platform === 'win32'
    ? POWER_WIN
    : (process.platform === 'darwin' ? POWER_MAC : POWER_LINUX);
  const cmd = table[action];
  if (!cmd) throw new Error(`Power action "${action}" is not supported on ${process.platform}`);
  execFile(cmd[0], cmd[1], { windowsHide: true }, () => {});
}

/** OpenSSH Server status: 'missing' | 'stopped' | 'running' */
async function sshStatus() {
  if (process.platform === 'win32') {
    const r = await run('powershell.exe', ['-NoProfile', '-Command', '(Get-Service sshd -ErrorAction SilentlyContinue).Status'], 15000);
    const s = r.stdout.trim().toLowerCase();
    if (!s) return 'missing';
    return s === 'running' ? 'running' : 'stopped';
  }
  if (process.platform === 'linux') {
    const r = await run('sh', ['-c', 'systemctl is-active ssh || systemctl is-active sshd'], 5000);
    const s = r.stdout.trim().toLowerCase();
    if (s === 'active') return 'running';
    if (s === 'inactive' || s === 'failed') return 'stopped';
    return fs.existsSync('/usr/sbin/sshd') ? 'stopped' : 'missing';
  }
  return fs.existsSync('/usr/sbin/sshd') ? 'stopped' : 'missing';
}

/**
 * Installs & starts the built-in Windows OpenSSH Server (UAC prompt), then — for
 * safety — binds it to localhost and disables its LAN firewall rule, so it is only
 * reachable through authenticated OrbitDesk tunnels.
 */
function enableSsh({ localhostOnly = true } = {}) {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('One-click OpenSSH setup is only supported on Windows.'));
  }
  const script = [
    "$ErrorActionPreference='Continue'",
    "if (-not (Get-Service sshd -ErrorAction SilentlyContinue)) { Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0 | Out-Null }",
    'Set-Service sshd -StartupType Automatic',
    'Start-Service sshd',
    localhostOnly ? [
      "$cfg = \"$env:ProgramData\\ssh\\sshd_config\"",
      "if ((Test-Path $cfg) -and -not (Select-String -Path $cfg -Pattern '^ListenAddress 127.0.0.1' -Quiet)) { Add-Content $cfg \"`nListenAddress 127.0.0.1\" }",
      "Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue | Disable-NetFirewallRule",
      'Restart-Service sshd',
    ].join('; ') : '',
  ].filter(Boolean).join('; ');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-Command',
      `Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-EncodedCommand','${encoded}'`], { windowsHide: true });
    p.on('exit', async () => resolve(await sshStatus()));
  });
}

let lastCpu = os.cpus();
function cpuPercent() {
  const now = os.cpus();
  let idle = 0, total = 0;
  now.forEach((c, i) => {
    const prev = lastCpu[i]?.times || c.times;
    const t = c.times;
    const dt = (t.user + t.nice + t.sys + t.idle + t.irq) - (prev.user + prev.nice + prev.sys + prev.idle + prev.irq);
    idle += t.idle - prev.idle;
    total += dt;
  });
  lastCpu = now;
  return total > 0 ? Math.round(100 * (1 - idle / total)) : 0;
}

function disks() {
  const out = [];
  if (process.platform === 'win32') {
    for (let i = 67; i <= 90; i++) {
      const root = String.fromCharCode(i) + ':\\';
      try {
        if (!fs.existsSync(root)) continue;
        const s = fs.statfsSync(root);
        out.push({ mount: root, total: s.blocks * s.bsize, free: s.bavail * s.bsize });
      } catch {}
    }
  } else {
    try {
      const s = fs.statfsSync('/');
      out.push({ mount: '/', total: s.blocks * s.bsize, free: s.bavail * s.bsize });
    } catch {}
  }
  return out;
}

function summary() {
  return {
    hostname: os.hostname(),
    os: `${os.version()} (${os.release()})`,
    arch: os.arch(),
    cpu: cpuPercent(),
    cpuModel: os.cpus()[0]?.model?.trim(),
    cores: os.cpus().length,
    memTotal: os.totalmem(),
    memFree: os.freemem(),
    uptime: os.uptime(),
    user: os.userInfo().username,
  };
}

function details() {
  const nets = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) if (!a.internal && a.family === 'IPv4') nets.push({ name, address: a.address });
  }
  return { ...summary(), disks: disks(), networks: nets };
}

module.exports = { power, sshStatus, enableSsh, summary, details };
