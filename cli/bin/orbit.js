#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import readline from 'node:readline';
import { OrbitApi, ControlSocket, connectToDevice, CH } from '@orbitdesk/protocol';

const CONFIG_DIR = path.join(os.homedir(), '.orbitdesk');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return { server: 'http://127.0.0.1:7443', token: null };
  }
}

function saveConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}

function ask(prompt, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (!hidden) {
      rl.question(prompt, (ans) => { rl.close(); resolve(ans.trim()); });
    } else {
      process.stdout.write(prompt);
      const stdin = process.stdin;
      stdin.setRawMode?.(true);
      stdin.resume();
      let buf = '';
      const onData = (c) => {
        const char = c.toString('utf8');
        if (char === '\n' || char === '\r' || char === '\u0004') {
          stdin.setRawMode?.(false);
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          rl.close();
          resolve(buf.trim());
        } else if (char === '\u0003') { // Ctrl+C
          process.exit(1);
        } else if (char === '\u0008' || char === '\x7f') {
          buf = buf.slice(0, -1);
        } else {
          buf += char;
        }
      };
      stdin.on('data', onData);
    }
  });
}

const args = process.argv.slice(2);
const cmd = args[0] || 'help';

async function main() {
  const cfg = loadConfig();

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(`
OrbitDesk CLI (orbit) — remote access & encrypted tunneling

Commands:
  orbit login [server]                 Sign in to OrbitDesk server
  orbit logout                        Sign out and clear credentials
  orbit whoami                        Show current authenticated user
  orbit devices, orbit ls             List your accessible computers
  orbit shell <device>                Open an interactive remote terminal
  orbit ssh <device> [user]           Connect via OpenSSH client
  orbit tunnel <device> <target>      Open a local TCP tunnel (e.g. 3389:127.0.0.1:3389)
  orbit tunnel <device> <target> -s   Tunnel via stdin/stdout (for SSH ProxyCommand)
  orbit files <device> ls <path>      List files on remote computer

Options:
  --server <url>                      Override server URL
  --pin <password>                    Specify host access password
`);
    return;
  }

  if (cmd === 'login') {
    const serverUrl = args[1] || await ask(`Server URL (${cfg.server || 'http://127.0.0.1:7443'}): `) || cfg.server || 'http://127.0.0.1:7443';
    const email = await ask('Email: ');
    const password = await ask('Password: ', true);

    const api = new OrbitApi(serverUrl);
    let res = await api.post('/api/auth/login', { email, password });
    if (res.needTotp) {
      const totp = await ask('2FA TOTP Code: ');
      res = await api.post('/api/auth/login', { email, password, totp });
    }

    saveConfig({ server: serverUrl, token: res.token, user: res.user });
    console.log(`\n✓ Successfully logged in as ${res.user.email} (${res.user.role})`);
    return;
  }

  if (cmd === 'logout') {
    saveConfig({ server: cfg.server, token: null });
    console.log('✓ Signed out.');
    return;
  }

  if (!cfg.token) {
    console.error('Error: Not logged in. Run "orbit login" first.');
    process.exit(1);
  }

  const api = new OrbitApi(cfg.server, cfg.token);

  if (cmd === 'whoami' || cmd === 'status') {
    const user = await api.get('/api/me');
    console.log(`User:   ${user.name} <${user.email}>`);
    console.log(`Role:   ${user.role}`);
    console.log(`Server: ${cfg.server}`);
    return;
  }

  if (cmd === 'devices' || cmd === 'ls') {
    const devices = await api.get('/api/devices');
    if (!devices.length) {
      console.log('No devices found on this account.');
      return;
    }
    console.log('\nNAME'.padEnd(24) + 'STATUS'.padEnd(12) + 'OS / HOST'.padEnd(28) + 'DEVICE ID');
    console.log('-'.repeat(80));
    for (const d of devices) {
      const status = d.online ? '✓ Online' : '  Offline';
      const osHost = `${d.info?.os || d.platform || ''} (${d.info?.hostname || ''})`;
      console.log(`${d.name.padEnd(23)} ${status.padEnd(11)} ${osHost.slice(0, 26).padEnd(27)} ${d.id}`);
    }
    console.log('');
    return;
  }

  // Device resolution helper
  async function resolveDevice(targetName) {
    const devices = await api.get('/api/devices');
    const match = devices.find((d) => d.id === targetName || d.name.toLowerCase() === targetName.toLowerCase());
    if (!match) {
      console.error(`Device "${targetName}" not found.`);
      process.exit(1);
    }
    return match;
  }

  if (cmd === 'shell') {
    const devArg = args[1];
    if (!devArg) { console.error('Usage: orbit shell <device>'); process.exit(1); }
    const device = await resolveDevice(devArg);

    const control = new ControlSocket(cfg.server, cfg.token, { WS: WebSocket });
    await control.ready();

    console.log(`Connecting terminal to ${device.name}…`);
    const mux = await connectToDevice({
      server: cfg.server,
      control,
      deviceId: device.id,
      purpose: 'shell',
      askPin: async (reason) => ask(reason + ': ', true),
    });

    const streamId = 1;
    const cols = process.stdout.columns || 80;
    const rows = process.stdout.rows || 24;

    await mux.request(CH.TERM, { t: 'open', sid: streamId, cols, rows });

    if (process.stdin.setRawMode) {
      process.stdin.setRawMode(true);
      process.stdin.resume();
    }

    process.stdin.on('data', (chunk) => {
      mux.sendBin(CH.TERM, streamId, chunk);
    });

    mux.on('bin:' + CH.TERM, (sId, chunk) => {
      if (sId === streamId) process.stdout.write(chunk);
    });

    process.stdout.on('resize', () => {
      mux.sendJson(CH.TERM, { t: 'resize', sid: streamId, cols: process.stdout.columns, rows: process.stdout.rows });
    });

    mux.on('json:' + CH.TERM, (m) => {
      if (m.t === 'exit') {
        if (process.stdin.setRawMode) process.stdin.setRawMode(false);
        process.exit(m.code || 0);
      }
    });

    mux.on('close', () => {
      if (process.stdin.setRawMode) process.stdin.setRawMode(false);
      process.exit(0);
    });
    return;
  }

  if (cmd === 'tunnel') {
    const devArg = args[1];
    const target = args[2] || '127.0.0.1:22';
    const isStdio = args.includes('-s') || args.includes('--stdio');

    if (!devArg) { console.error('Usage: orbit tunnel <device> <target:port> [--stdio]'); process.exit(1); }
    const device = await resolveDevice(devArg);

    const control = new ControlSocket(cfg.server, cfg.token, { WS: WebSocket });
    await control.ready();

    const mux = await connectToDevice({
      server: cfg.server,
      control,
      deviceId: device.id,
      purpose: 'tunnel',
      askPin: async (reason) => ask(reason + ': ', true),
    });

    if (isStdio) {
      // Pipe stdin/stdout directly (SSH ProxyCommand mode)
      const sid = mux.nextStreamId();
      await mux.request(CH.TUNNEL, { t: 'open', sid, target });

      process.stdin.on('data', async (chunk) => {
        mux.sendBin(CH.TUNNEL, sid, chunk);
        await mux.drain();
      });

      mux.on('bin:' + CH.TUNNEL, (sId, chunk) => {
        if (sId === sid) process.stdout.write(chunk);
      });

      mux.on('close', () => process.exit(0));
    } else {
      // Open local TCP listener
      let [localPortStr, remoteTarget] = target.includes(':') && target.split(':').length === 3 ? [target.split(':')[0], target.slice(target.indexOf(':') + 1)] : [0, target];
      const localPort = Number(localPortStr) || 0;

      const server = net.createServer(async (socket) => {
        const sid = mux.nextStreamId();
        await mux.request(CH.TUNNEL, { t: 'open', sid, target: remoteTarget });
        socket.on('data', (d) => mux.sendBin(CH.TUNNEL, sid, d));
        mux.on('bin:' + CH.TUNNEL, (sId, d) => { if (sId === sid) socket.write(d); });
        socket.on('close', () => mux.sendJson(CH.TUNNEL, { t: 'close', sid }));
      });

      server.listen(localPort, '127.0.0.1', () => {
        const p = server.address().port;
        console.log(`✓ Tunnel established: 127.0.0.1:${p} -> ${device.name} (${remoteTarget})`);
        console.log('Press Ctrl+C to close tunnel.');
      });
    }
    return;
  }

  if (cmd === 'ssh') {
    const devArg = args[1];
    const user = args[2] || process.env.USERNAME || process.env.USER || 'administrator';
    if (!devArg) { console.error('Usage: orbit ssh <device> [user]'); process.exit(1); }
    const { spawn } = await import('node:child_process');

    const cliPath = process.argv[1];
    const proxyCmd = `"${process.execPath}" "${cliPath}" tunnel ${devArg} 127.0.0.1:22 --stdio`;

    const ssh = spawn('ssh', ['-o', `ProxyCommand=${proxyCmd}`, `${user}@orbit`], { stdio: 'inherit' });
    ssh.on('exit', (code) => process.exit(code || 0));
    return;
  }

  console.error(`Unknown command "${cmd}". Run "orbit help" for available commands.`);
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
