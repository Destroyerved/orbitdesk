#!/usr/bin/env node
// The `orbit` command. On its own it opens the full-screen app (src/app.js); with a
// command it does one thing and ends, for scripts and for ~/.ssh/config.
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { OrbitApi, CH } from '@orbitdesk/protocol';
import { TunnelClient } from '@orbitdesk/protocol/node';
import {
  checkForUpdate, clean, connect, DEFAULT_SERVER, download, findDevice, findServer, forgetFullAccess, formatBytes, loadConfig, parseTunnelTarget, saveConfig, serverAddress, startSsh, UPDATE_COMMAND, upload, VERSION,
} from '../src/session.js';
import { pad, RESET, shellOutput, styles, width } from '../src/terminal.js';

const st = styles(process.env.NO_COLOR || !process.stdout.isTTY ? 1 : process.stdout.getColorDepth());

function parseCliArgs(argv) {
  const flags = {
    server: null,
    pin: process.env.ORBIT_PIN || null,
    shell: null,
    stdio: false,
    acceptNewKey: false,
    json: false,
    permanent: false,
    help: false,
    version: false,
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
    if (a === '-v' || a === '--version') { flags.version = true; continue; }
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

const { flags, positional } = parseCliArgs(process.argv.slice(2));
const cmd = positional[0] || (flags.help ? 'help' : 'app');

/** Compares a computer's key with the person at the keyboard. In a script, or behind ssh, there is nobody to ask. */
const askKey = (device, stream = process.stdout) => (process.stdin.isTTY && !flags.stdio ? async (key) => {
  stream.write(`First connection to ${clean(device.name)} from here. Its security code is\n  ${st.bold(key)}\nCompare it with the one in OrbitDesk Host on that computer, under This PC.\n`);
  return /^y(es)?$/i.test(await ask('Is it the same? (yes/no) ', false, stream));
} : undefined);

const openDeviceMux = ({ promptStream = process.stdout, ...o }) => connect({
  ...o, pin: flags.pin || undefined, acceptNewKey: flags.acceptNewKey, askKey: askKey(o.device, promptStream),
  askPin: (reason) => ask(`${reason || 'Access password for this computer:'} `, true, promptStream),
});

const resolveDevice = async (api, name) => findDevice((await api.get('/api/devices')).devices || [], name);

const HELP = [
  ['', [
    ['orbit', 'Open the full-screen app'],
    ['orbit login [server]', 'Sign in to your OrbitDesk server'],
    ['orbit logout', 'Sign out on this device'],
    ['orbit whoami', 'Show who is signed in, and where'],
    ['orbit devices', 'List your computers (also: orbit ls)'],
    ['orbit update', 'Get the newest version of this command'],
  ]],
  ['Use a computer', [
    ['orbit shell <computer>', 'Open a shell on it'],
    ['orbit ssh <computer> [user]', 'Start an SSH session through OrbitDesk'],
    ['orbit tunnel <computer> <port>', 'Bring one of its ports here: 3389, 8080:3000'],
  ]],
  ['Files', [
    ['orbit files <computer> ls [folder]', 'List a folder'],
    ['orbit files <computer> get <file> [to]', 'Download a file'],
    ['orbit files <computer> put <file> <to>', 'Upload a file'],
    ['orbit files <computer> mkdir <folder>', 'Make a folder'],
    ['orbit files <computer> rm <path>', 'Move something to the recycle bin'],
  ]],
  ['Options', [
    ['--server <address>', 'Use another server for this command'],
    ['--pin <password>', "The computer's access password. Safer: set ORBIT_PIN"],
    ['--shell <program>', 'The shell to open, such as cmd.exe or bash'],
    ['--stdio, -s', 'Tunnel through standard input and output, for ProxyCommand'],
    ['--accept-new-key', 'Trust a security code that is new or changed'],
    ['--permanent', 'With rm: delete without the recycle bin'],
    ['--json', 'Machine-readable output'],
    ['--version', 'Show the version'],
  ]],
];
function printHelp() {
  console.log(`\n${st.tape('OrbitDesk')} ${st.dim(VERSION)}  Your own computers, from this terminal.`);
  for (const [title, rows] of HELP) {
    console.log(title ? `\n${st.bold(title)}` : '');
    for (const [left, right] of rows) console.log(`  ${pad(left, 40)} ${st.dim(right)}`);
  }
  console.log('');
}

/** Gets the newest version with npm, in plain view. @returns {Promise<number>} the exit code */
async function update() {
  const version = await checkForUpdate(true);
  if (!version) { console.log(`You have the newest version, ${VERSION}.`); return 0; }
  console.log(`Getting OrbitDesk ${version} with npm:\n${st.dim(UPDATE_COMMAND)}`);
  const code = await new Promise((resolve) => { // through a shell, because npm is a script on Windows
    spawn(UPDATE_COMMAND, { shell: true, stdio: 'inherit' }).on('error', () => resolve(1)).on('exit', (c) => resolve(c ?? 1));
  });
  if (code) console.error(`${st.bad('✖')} npm couldn't install it.${process.platform === 'win32' ? '' : ` If it wasn't allowed to write there, run: sudo ${UPDATE_COMMAND}`}`);
  else console.log(`${st.good('✓')} OrbitDesk ${version} is ready. Type orbit to open it.`);
  return code;
}

async function main() {
  if (flags.version) { console.log(VERSION); return; }
  if (cmd === 'help' || flags.help) { printHelp(); return; }
  if (cmd === 'app') {
    if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.TERM === 'dumb') { printHelp(); return; }
    const { runApp } = await import('../src/app.js');
    const next = await runApp({ server: flags.server, pin: flags.pin, acceptNewKey: flags.acceptNewKey });
    process.exit(next === 'update' ? await update() : 0);
  }
  if (cmd === 'update') process.exit(await update());

  const cfg = loadConfig();
  const serverUrl = serverAddress(flags.server) || cfg.server || DEFAULT_SERVER;

  if (cmd === 'login') {
    const targetServer = await findServer(serverAddress(positional[1] || flags.server || await ask(`Server address (${serverUrl}): `)) || serverUrl);
    const email = await ask('Email: ');
    const password = await ask('Password: ', true);

    const api = new OrbitApi(targetServer);
    let res = await api.post('/api/auth/login', { email, password });
    if (res.needTotp) {
      const totp = await ask('6-digit code from your authenticator app: ');
      res = await api.post('/api/auth/login', { email, password, totp });
    }

    saveConfig({ server: targetServer, token: res.token, user: res.user });
    console.log(`${st.good('✓')} Signed in as ${res.user.email}.`);
    return;
  }

  if (cmd === 'logout') {
    if (cfg.token) {
      try { await new OrbitApi(serverUrl, cfg.token).post('/api/auth/logout', {}); } catch {}
    }
    saveConfig({ server: serverUrl, token: null });
    forgetFullAccess();
    console.log(`${st.good('✓')} Signed out.`);
    return;
  }

  if (!cfg.token) {
    console.error('You are not signed in. Run: orbit login');
    process.exit(1);
  }

  const api = new OrbitApi(serverUrl, cfg.token);

  if (cmd === 'whoami' || cmd === 'status') {
    const { user } = await api.get('/api/me');
    if (flags.json) {
      console.log(JSON.stringify({ server: serverUrl, user }, null, 2));
      return;
    }
    for (const [k, v] of [['Signed in as', user.email], ['Role', user.role], ['Two-step sign-in', user.totpEnabled ? 'on' : 'off'], ['Server', serverUrl]]) console.log(`${st.dim(pad(k, 18))}${clean(v)}`);
    return;
  }

  if (cmd === 'devices' || cmd === 'ls') {
    const { devices = [] } = await api.get('/api/devices');
    if (flags.json) {
      console.log(JSON.stringify(devices, null, 2));
      return;
    }
    if (!devices.length) {
      console.log('No computers yet. Install OrbitDesk Host on the one you want to reach.');
      return;
    }
    const size = Math.max(...devices.map((d) => width(clean(d.name))));
    for (const d of devices) {
      const name = clean(d.name);
      const label = d.online ? st.tape(name) : ` ${name} `;
      console.log(`${pad(label, size + 2)}  ${d.online ? st.good('online ') : st.dim('offline')}  ${st.dim([d.info?.os || d.platform, d.info?.hostname].filter(Boolean).map(clean).join(' · '))}`);
    }
    return;
  }

  if (cmd === 'shell') {
    const devArg = positional[1];
    if (!devArg) { console.error('Usage: orbit shell <device>'); process.exit(1); }
    const device = await resolveDevice(api, devArg);

    console.error(`Connecting terminal to ${device.name}…`);
    const { control, mux } = await openDeviceMux({ server: serverUrl, token: cfg.token, device, purpose: 'shell' });

    const show = shellOutput(process.stdout);
    const cleanup = () => {
      try { if (process.stdin.isTTY) process.stdin.setRawMode?.(false); } catch {}
      if (process.stdout.isTTY) process.stdout.write(RESET);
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
      if (sId === streamId) show(chunk);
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
      device,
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
      console.log(`${st.good('✓')} 127.0.0.1:${boundPort} now goes to ${remoteTarget} on ${clean(device.name)}. Press Ctrl+C to close it.`);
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
    const { control, mux } = await openDeviceMux({ server: serverUrl, token: cfg.token, device, purpose: 'files' });

    try {
      if (sub === 'ls') {
        const drivesRes = await mux.request(CH.FILES, { t: 'drives' });
        const targetPath = positional[3] || drivesRes.home || drivesRes.drives?.[0] || '/';
        const res = await mux.request(CH.FILES, { t: 'list', path: targetPath });
        if (flags.json) {
          console.log(JSON.stringify(res, null, 2));
        } else {
          const sorted = [...(res.items || [])].sort((a, b) => (b.isDir ? 1 : 0) - (a.isDir ? 1 : 0) || a.name.localeCompare(b.name));
          console.log(st.bold(clean(res.path)));
          for (const item of sorted) {
            console.log(`  ${st.dim(pad(item.isDir ? 'folder' : formatBytes(item.size), 10))} ${clean(item.name)}${item.isDir ? '/' : ''}`);
          }
        }
      } else if (sub === 'get') {
        const remotePath = positional[3];
        if (!remotePath) throw new Error('Usage: orbit files <device> get <remotePath> [localPath]');
        const localPath = positional[4] || path.basename(clean(remotePath).replace(/\\/g, '/'));
        await download(mux, remotePath, localPath);
        console.log(`${st.good('✓')} Downloaded ${clean(remotePath)} to ${localPath}`);
      } else if (sub === 'put') {
        const localPath = positional[3];
        const remotePath = positional[4];
        if (!localPath || !remotePath) throw new Error('Usage: orbit files <device> put <localPath> <remotePath>');
        await upload(mux, localPath, remotePath);
        console.log(`${st.good('✓')} Uploaded ${localPath} to ${remotePath}`);
      } else if (sub === 'mkdir') {
        const remotePath = positional[3];
        if (!remotePath) throw new Error('Usage: orbit files <device> mkdir <remotePath>');
        await mux.request(CH.FILES, { t: 'mkdir', path: remotePath });
        console.log(`${st.good('✓')} Made ${remotePath}`);
      } else if (sub === 'rm') {
        const remotePath = positional[3];
        if (!remotePath) throw new Error('Usage: orbit files <device> rm <remotePath> [--permanent]');
        await mux.request(CH.FILES, { t: 'delete', path: remotePath, trash: !flags.permanent });
        console.log(`${st.good('✓')} Deleted ${remotePath}`);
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

    const device = await resolveDevice(api, devArg);
    const ssh = await startSsh({ server: serverUrl, device, user, pin: flags.pin, acceptNewKey: flags.acceptNewKey, askKey: askKey(device) });
    ssh.on('error', (err) => {
      console.error(`The ssh program would not start: ${err.message}`);
      process.exit(1);
    });
    ssh.on('exit', (code) => process.exit(code || 0));
    return;
  }

  console.error(`There is no command "${cmd}". See them all with: orbit help`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
