#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import {
  OrbitApi, ControlSocket, connectToDevice, HostKeyChangedError, fingerprint, CH, CHUNK_SIZE,
} from '@orbitdesk/protocol';
import { TunnelClient, fileKeyStore } from '@orbitdesk/protocol/node';

const CONFIG_DIR = path.join(os.homedir(), '.orbitdesk');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const KNOWN_HOSTS_FILE = path.join(CONFIG_DIR, 'known_hosts.json');

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return { server: 'http://127.0.0.1:7443', token: null };
  }
}

function saveConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

function parseCliArgs(argv) {
  const flags = {
    server: null,
    pin: null,
    shell: null,
    stdio: false,
    acceptNewKey: false,
    json: false,
    permanent: false,
    help: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--server' && i + 1 < argv.length) { flags.server = argv[++i]; continue; }
    if (a.startsWith('--server=')) { flags.server = a.slice(9); continue; }
    if (a === '--pin' && i + 1 < argv.length) { flags.pin = argv[++i]; continue; }
    if (a.startsWith('--pin=')) { flags.pin = a.slice(6); continue; }
    if (a === '--shell' && i + 1 < argv.length) { flags.shell = argv[++i]; continue; }
    if (a.startsWith('--shell=')) { flags.shell = a.slice(8); continue; }
    if (a === '-s' || a === '--stdio') { flags.stdio = true; continue; }
    if (a === '--accept-new-key') { flags.acceptNewKey = true; continue; }
    if (a === '--json') { flags.json = true; continue; }
    if (a === '--permanent') { flags.permanent = true; continue; }
    if (a === '-h' || a === '--help') { flags.help = true; continue; }
    positional.push(a);
  }
  return { flags, positional };
}

function ask(prompt, hidden = false, stream = process.stdout) {
  if (!hidden) {
    return new Promise((resolve) => {
      const rl = readline.createInterface({ input: process.stdin, output: stream });
      rl.question(prompt, (ans) => { rl.close(); resolve(ans.trim()); });
    });
  }
  return new Promise((resolve) => {
    stream.write(prompt);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode?.(true);
    stdin.resume();
    let buf = '';
    const onData = (c) => {
      const str = c.toString('utf8');
      for (const char of str) {
        if (char === '\n' || char === '\r' || char === '\u0004') {
          stdin.removeListener('data', onData);
          if (!wasRaw) stdin.setRawMode?.(false);
          stdin.pause();
          stream.write('\n');
          resolve(buf);
          return;
        }
        if (char === '\u0003') {
          if (!wasRaw) stdin.setRawMode?.(false);
          stream.write('\n');
          process.exit(1);
        }
        if (char === '\u0008' || char === '\x7f') {
          buf = buf.slice(0, -1);
        } else {
          buf += char;
        }
      }
    };
    stdin.on('data', onData);
  });
}

function parseTunnelTarget(spec) {
  if (!spec) return { localPort: 0, remoteTarget: '127.0.0.1:22' };
  const parts = spec.split(':');
  if (parts.length === 1 && /^\d+$/.test(parts[0])) {
    return { localPort: 0, remoteTarget: `127.0.0.1:${parts[0]}` };
  }
  if (parts.length === 2) {
    if (/^\d+$/.test(parts[0]) && /^\d+$/.test(parts[1])) {
      return { localPort: Number(parts[0]), remoteTarget: `127.0.0.1:${parts[1]}` };
    }
    return { localPort: 0, remoteTarget: spec };
  }
  if (parts.length >= 3) {
    return { localPort: Number(parts[0]) || 0, remoteTarget: parts.slice(1).join(':') };
  }
  return { localPort: 0, remoteTarget: spec };
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

const { flags, positional } = parseCliArgs(process.argv.slice(2));
const cmd = flags.help && !positional.length ? 'help' : (positional[0] || 'help');

async function openDeviceMux({ server, token, deviceId, purpose, promptStream = process.stdout }) {
  const control = new ControlSocket(server, token, { WS: globalThis.WebSocket });
  await control.ready();
  const keyStore = fileKeyStore(KNOWN_HOSTS_FILE);
  try {
    const mux = await connectToDevice({
      server,
      control,
      deviceId,
      purpose,
      keyStore,
      pin: flags.pin || undefined,
      acceptNewKey: flags.acceptNewKey,
      WS: globalThis.WebSocket,
      client: { name: 'orbit-cli', platform: process.platform, kind: 'cli' },
      askPin: async (reason) => ask(`${reason || 'Access password for this computer:'} `, true, promptStream),
    });
    return { control, mux };
  } catch (err) {
    control.close();
    if (err instanceof HostKeyChangedError) {
      const oldFp = await fingerprint(err.pinned);
      const newFp = await fingerprint(err.presented);
      throw new Error(
        `HOST KEY CHANGED for device ${deviceId}!\n` +
        `  Pinned:    ${oldFp}\n` +
        `  Presented: ${newFp}\n` +
        'If the host was reinstalled, re-run with --accept-new-key.'
      );
    }
    throw err;
  }
}

/**
 * "Studio PC", studio-pc and orbit-studio-pc are the same computer: SSH host names
 * can't contain spaces, and ~/.ssh/config uses the orbit- prefix.
 */
async function resolveDevice(api, targetName) {
  const { devices = [] } = await api.get('/api/devices');
  const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  const wanted = slug(targetName);
  const matches = [
    devices.filter((d) => d.id === targetName || d.name.toLowerCase() === targetName.toLowerCase()),
    devices.filter((d) => slug(d.name) === wanted),
    devices.filter((d) => `orbit-${slug(d.name)}` === wanted),
  ].find((m) => m.length) || [];
  const [match] = matches;
  if (matches.length !== 1) {
    console.error(match ? `Several computers are called "${targetName}". Use the id from "orbit devices --json".` : `Device "${targetName}" not found.`);
    process.exit(1);
  }
  return match;
}

async function main() {
  const cfg = loadConfig();
  const serverUrl = (flags.server || cfg.server || 'http://127.0.0.1:7443').replace(/\/$/, '');

  if (cmd === 'help' || flags.help) {
    console.log(`
OrbitDesk CLI (orbit) — remote access & encrypted tunneling

Commands:
  orbit login [server]                      Sign in to OrbitDesk server
  orbit logout                              Sign out and clear credentials
  orbit whoami                              Show current authenticated user
  orbit devices | ls                        List your accessible computers
  orbit shell <device>                      Open an interactive remote terminal
  orbit ssh <device> [user]                 Connect via OpenSSH client
  orbit tunnel <device> <target>            Open a local TCP tunnel (e.g. 3389:127.0.0.1:3389)
  orbit tunnel <device> <target> -s         Tunnel via stdin/stdout (for SSH ProxyCommand)
  orbit files <device> ls [path]            List files on remote computer
  orbit files <device> get <remote> [local] Download file from remote computer
  orbit files <device> put <local> <remote> Upload file to remote computer
  orbit files <device> mkdir <remote>       Create directory on remote computer
  orbit files <device> rm <remote>          Delete (trash) file or directory

Options:
  --server <url>                            Override server URL
  --pin <password>                          Specify host access password
  --shell <shell>                           Override remote shell executable
  --accept-new-key                          Accept changed host identity key (TOFU)
  --permanent                               Bypass recycle bin for files rm
  --json                                    Output JSON where supported
`);
    return;
  }

  if (cmd === 'login') {
    const targetServer = (positional[1] || flags.server || await ask(`Server URL (${serverUrl}): `) || serverUrl).replace(/\/$/, '');
    const email = await ask('Email: ');
    const password = await ask('Password: ', true);

    const api = new OrbitApi(targetServer);
    let res = await api.post('/api/auth/login', { email, password });
    if (res.needTotp) {
      const totp = await ask('2FA TOTP Code: ');
      res = await api.post('/api/auth/login', { email, password, totp });
    }

    saveConfig({ server: targetServer, token: res.token, user: res.user });
    console.log(`\n✓ Successfully logged in as ${res.user.email} (${res.user.role})`);
    return;
  }

  if (cmd === 'logout') {
    if (cfg.token) {
      try { await new OrbitApi(serverUrl, cfg.token).post('/api/auth/logout', {}); } catch {}
    }
    saveConfig({ server: serverUrl, token: null });
    console.log('✓ Signed out.');
    return;
  }

  if (!cfg.token) {
    console.error('Error: Not logged in. Run "orbit login" first.');
    process.exit(1);
  }

  const api = new OrbitApi(serverUrl, cfg.token);

  if (cmd === 'whoami' || cmd === 'status') {
    const { user } = await api.get('/api/me');
    if (flags.json) {
      console.log(JSON.stringify({ server: serverUrl, user }, null, 2));
      return;
    }
    console.log(`User:   ${user.name} <${user.email}>`);
    console.log(`Role:   ${user.role}`);
    console.log(`2FA:    ${user.totpEnabled ? 'enabled' : 'disabled'}`);
    console.log(`Server: ${serverUrl}`);
    return;
  }

  if (cmd === 'devices' || cmd === 'ls') {
    const { devices = [] } = await api.get('/api/devices');
    if (flags.json) {
      console.log(JSON.stringify(devices, null, 2));
      return;
    }
    if (!devices.length) {
      console.log('No devices found on this account.');
      return;
    }
    console.log('\n' + 'NAME'.padEnd(24) + 'STATUS'.padEnd(12) + 'OS / HOST'.padEnd(28) + 'DEVICE ID');
    console.log('-'.repeat(82));
    for (const d of devices) {
      const status = d.online ? '✓ Online' : '  Offline';
      const osHost = `${d.info?.os || d.platform || ''} (${d.info?.hostname || ''})`;
      console.log(`${d.name.padEnd(23)} ${status.padEnd(11)} ${osHost.slice(0, 26).padEnd(27)} ${d.id}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'shell') {
    const devArg = positional[1];
    if (!devArg) { console.error('Usage: orbit shell <device>'); process.exit(1); }
    const device = await resolveDevice(api, devArg);

    console.error(`Connecting terminal to ${device.name}…`);
    const { control, mux } = await openDeviceMux({ server: serverUrl, token: cfg.token, deviceId: device.id, purpose: 'shell' });

    const cleanup = () => {
      try { if (process.stdin.isTTY) process.stdin.setRawMode?.(false); } catch {}
      try { mux.close(); } catch {}
      try { control.close(); } catch {}
    };
    process.on('SIGINT', () => { cleanup(); process.exit(0); });
    process.on('SIGTERM', () => { cleanup(); process.exit(0); });

    const streamId = mux.nextStreamId();
    const cols = process.stdout.columns || 80;
    const rows = process.stdout.rows || 24;

    await mux.request(CH.TERM, { t: 'open', sid: streamId, cols, rows, shell: flags.shell || undefined });

    if (process.stdin.isTTY) {
      process.stdin.setRawMode?.(true);
    }
    process.stdin.resume();

    process.stdin.on('data', (chunk) => {
      if (!mux.closed) mux.sendBin(CH.TERM, streamId, chunk);
    });

    mux.on('bin:' + CH.TERM, (sId, chunk) => {
      if (sId === streamId) process.stdout.write(chunk);
    });

    process.stdout.on('resize', () => {
      if (!mux.closed) {
        mux.sendJson(CH.TERM, { t: 'resize', sid: streamId, cols: process.stdout.columns, rows: process.stdout.rows });
      }
    });

    mux.on('json:' + CH.TERM, (m) => {
      if (m.t === 'exit' && m.sid === streamId) {
        cleanup();
        process.exit(m.code || 0);
      }
    });

    mux.on('close', () => {
      cleanup();
      process.exit(0);
    });
    return;
  }

  if (cmd === 'tunnel') {
    const devArg = positional[1];
    const targetArg = positional[2] || '127.0.0.1:22';
    if (!devArg) { console.error('Usage: orbit tunnel <device> <target> [--stdio]'); process.exit(1); }
    const device = await resolveDevice(api, devArg);

    const promptStream = flags.stdio ? process.stderr : process.stdout;
    const { control, mux } = await openDeviceMux({
      server: serverUrl,
      token: cfg.token,
      deviceId: device.id,
      purpose: 'tunnel',
      promptStream,
    });

    const tc = new TunnelClient(mux);
    const { localPort, remoteTarget } = parseTunnelTarget(targetArg);

    const shutdown = () => {
      try { mux.close(); } catch {}
      try { control.close(); } catch {}
    };
    process.on('SIGINT', () => { shutdown(); process.exit(0); });
    process.on('SIGTERM', () => { shutdown(); process.exit(0); });

    if (flags.stdio) {
      const stream = tc.openStream(remoteTarget);
      await stream.opened;
      process.stdin.pipe(stream).pipe(process.stdout);
      stream.on('error', (err) => {
        console.error('Tunnel error:', err.message);
        shutdown();
        process.exit(1);
      });
      stream.on('close', () => {
        shutdown();
        process.exit(0);
      });
      mux.on('close', () => {
        shutdown();
        process.exit(0);
      });
    } else {
      const tcpServer = await tc.listen(localPort, remoteTarget, {
        onLog: (line) => console.log(line),
      });
      const boundPort = tcpServer.address().port;
      console.log(`✓ Tunnel listening: 127.0.0.1:${boundPort} -> ${device.name} (${remoteTarget})`);
      console.log('Press Ctrl+C to close tunnel.');
      mux.on('close', () => {
        try { tcpServer.close(); } catch {}
        shutdown();
        process.exit(0);
      });
    }
    return;
  }

  if (cmd === 'files') {
    const devArg = positional[1];
    const sub = positional[2];
    if (!devArg || !sub) {
      console.error('Usage: orbit files <device> <ls|get|put|mkdir|rm> ...');
      process.exit(1);
    }
    const device = await resolveDevice(api, devArg);
    const { control, mux } = await openDeviceMux({ server: serverUrl, token: cfg.token, deviceId: device.id, purpose: 'files' });

    try {
      if (sub === 'ls') {
        const drivesRes = await mux.request(CH.FILES, { t: 'drives' });
        const targetPath = positional[3] || drivesRes.home || drivesRes.drives?.[0] || '/';
        const res = await mux.request(CH.FILES, { t: 'list', path: targetPath });
        if (flags.json) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          const sorted = [...(res.items || [])].sort((a, b) => (b.isDir ? 1 : 0) - (a.isDir ? 1 : 0) || a.name.localeCompare(b.name));
          console.log(`\nDirectory: ${res.path}\n`);
          for (const item of sorted) {
            const kind = item.isDir ? 'DIR '.padEnd(10) : formatBytes(item.size).padEnd(10);
            console.log(`  ${kind}  ${item.name}${item.isDir ? '/' : ''}`);
          }
          console.log('');
        }
      } else if (sub === 'get') {
        const remotePath = positional[3];
        if (!remotePath) throw new Error('Usage: orbit files <device> get <remotePath> [localPath]');
        const localPath = positional[4] || path.basename(remotePath.replace(/\\/g, '/'));
        const sid = mux.nextStreamId();
        const out = fs.createWriteStream(localPath);

        await new Promise((resolve, reject) => {
          const onBin = (id, chunk) => {
            if (id === sid) out.write(Buffer.from(chunk));
          };
          const onJson = (m) => {
            if (m.sid !== sid) return;
            if (m.t === 'download:end') {
              cleanup();
              out.end(() => resolve());
            } else if (m.t === 'download:error') {
              cleanup();
              out.destroy();
              reject(new Error(m.error || 'Download failed'));
            }
          };
          const onClose = () => {
            cleanup();
            out.destroy();
            reject(new Error('Session closed during download'));
          };
          const cleanup = () => {
            mux.off('bin:' + CH.FILES, onBin);
            mux.off('json:' + CH.FILES, onJson);
            mux.off('close', onClose);
          };
          mux.on('bin:' + CH.FILES, onBin);
          mux.on('json:' + CH.FILES, onJson);
          mux.on('close', onClose);

          mux.request(CH.FILES, { t: 'download:start', sid, path: remotePath }).catch((err) => {
            cleanup();
            out.destroy();
            reject(err);
          });
        });
        console.log(`✓ Downloaded ${remotePath} -> ${localPath}`);
      } else if (sub === 'put') {
        const localPath = positional[3];
        const remotePath = positional[4];
        if (!localPath || !remotePath) throw new Error('Usage: orbit files <device> put <localPath> <remotePath>');
        const sid = mux.nextStreamId();
        await mux.request(CH.FILES, { t: 'upload:start', sid, path: remotePath });
        const rs = fs.createReadStream(localPath, { highWaterMark: CHUNK_SIZE });
        for await (const chunk of rs) {
          mux.sendBin(CH.FILES, sid, chunk);
          await mux.drain();
        }
        await mux.request(CH.FILES, { t: 'upload:end', sid });
        console.log(`✓ Uploaded ${localPath} -> ${remotePath}`);
      } else if (sub === 'mkdir') {
        const remotePath = positional[3];
        if (!remotePath) throw new Error('Usage: orbit files <device> mkdir <remotePath>');
        await mux.request(CH.FILES, { t: 'mkdir', path: remotePath });
        console.log(`✓ Created directory ${remotePath}`);
      } else if (sub === 'rm') {
        const remotePath = positional[3];
        if (!remotePath) throw new Error('Usage: orbit files <device> rm <remotePath> [--permanent]');
        await mux.request(CH.FILES, { t: 'delete', path: remotePath, trash: !flags.permanent });
        console.log(`✓ Removed ${remotePath}`);
      } else {
        throw new Error(`Unknown files subcommand "${sub}". Use ls, get, put, mkdir, or rm.`);
      }
    } finally {
      mux.close();
      control.close();
    }
    return;
  }

  if (cmd === 'ssh') {
    const devArg = positional[1];
    const user = positional[2] || process.env.USERNAME || process.env.USER || 'administrator';
    if (!devArg) { console.error('Usage: orbit ssh <device> [user]'); process.exit(1); }

    const cliPath = process.argv[1];
    const extra = [`--server=${serverUrl}`];
    if (flags.pin) extra.push(`--pin=${flags.pin}`);
    if (flags.acceptNewKey) extra.push('--accept-new-key');
    const proxyCmd = `"${process.execPath}" "${cliPath}" tunnel "${devArg}" 127.0.0.1:22 --stdio ${extra.map((x) => `"${x}"`).join(' ')}`;

    const ssh = spawn('ssh', ['-o', `ProxyCommand=${proxyCmd}`, `${user}@orbit`], { stdio: 'inherit' });
    ssh.on('error', (err) => {
      console.error('Failed to launch ssh client:', err.message);
      process.exit(1);
    });
    ssh.on('exit', (code) => process.exit(code || 0));
    return;
  }

  console.error(`Unknown command "${cmd}". Run "orbit help" for available commands.`);
  process.exit(1);
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
