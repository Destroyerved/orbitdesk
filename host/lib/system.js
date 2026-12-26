// OS-level helpers used by the host main process.
const { execFile } = require('node:child_process');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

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

/** Linux has no call for "start when I sign in", only a file in a folder every desktop reads. */
function startWithDesktop(on, program, dir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart')) {
  const file = path.join(dir, 'dev.orbitdesk.host.desktop');
  if (!on) { fs.rmSync(file, { force: true }); return file; }
  const quoted = `"${program.replace(/["`$\\]/g, '\\$&').replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=OrbitDesk Host\nComment=Lets you reach this computer from your other devices\nExec=${quoted} --hidden\nTerminal=false\n`);
  return file;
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

/** "Windows 11 Pro", "Ubuntu 24.04.1 LTS". Linux's own answer is only when its kernel was built. */
const system = (() => {
  if (process.platform !== 'linux') return os.version();
  try {
    return /^PRETTY_NAME="?([^"\n]+)/m.exec(fs.readFileSync('/etc/os-release', 'utf8'))[1];
  } catch {
    return 'Linux';
  }
})();

function summary() {
  return {
    hostname: os.hostname(),
    os: `${system} (${os.release()})`,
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

module.exports = { power, summary, details, startWithDesktop };
