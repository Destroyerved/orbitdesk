// The full-screen app that `orbit` opens on its own: your computers, a box to type in,
// and shells, files, SSH and tunnels from there.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { OrbitApi, CH } from '@orbitdesk/protocol';
import { TunnelClient } from '@orbitdesk/protocol/node';
import { RESET, Screen, shellOutput, styles } from './terminal.js';
import { COMMANDS, matching, view, visibleDevices, visibleFiles } from './view.js';
import {
  checkForUpdate, clean, connect, DEFAULT_SERVER, download, findDevice, findServer, forgetFullAccess, formatBytes, loadConfig, parseTunnelTarget, saveConfig, serverAddress, startSsh, upload, VERSION,
} from './session.js';

const LEAVE_SHELL = 0x1d; // Ctrl+]
// Whatever a remote program switched on (mouse, paste mode, colours) and didn't switch off.

class Cancelled extends Error {}

/** @returns {Promise<'update'|undefined>} 'update' when the person left with /update */
export async function runApp({ server: serverFlag, pin, acceptNewKey, stdin = process.stdin, stdout = process.stdout } = {}) {
  const cfg = loadConfig();
  const st = styles(process.env.NO_COLOR ? 1 : stdout.getColorDepth?.() ?? 1);
  const screen = new Screen(stdout);
  const pins = new Map(); // access passwords typed in this run, never written to disk
  const s = {
    server: serverAddress(serverFlag) || cfg.server || DEFAULT_SERVER, user: cfg.user || null, devices: [], loaded: false,
    input: '', index: 0, pick: 0, menu: null, files: null, tunnels: [], ask: null, note: null, busy: '', help: false, signingIn: null, update: null, tick: 0,
  };
  let api = new OrbitApi(s.server, cfg.token);
  let cancel = null;   // ends what is going on now
  let away = false;    // a shell or ssh has the terminal
  let sureToQuit = false;
  let acting = 0;      // actions under way
  let ahead = [];      // keys typed meanwhile
  let finish;
  const finished = new Promise((r) => { finish = r; });

  const draw = () => { if (!away) screen.paint(view(s, st, screen.size)); };
  const note = (text, bad = false) => { s.note = text ? { text, bad } : null; draw(); };

  // ---------------------------------------------------------------- asking and waiting
  /** Asks in the box. Resolves with the text, or rejects when Esc is pressed. */
  function ask(label, { hidden = false, placeholder = '', hint = '' } = {}) {
    const [input, busy] = [s.input, s.busy];
    return new Promise((resolve, reject) => {
      const done = (fn, value) => { s.ask = null; s.input = input; s.busy = busy; fn(value); draw(); };
      s.ask = { label, hidden, placeholder, hint, answer: (v) => done(resolve, v), cancel: () => done(reject, new Cancelled()) };
      s.input = ''; s.busy = '';
      // Signing in asks the same things in the same order, so typing ahead is fine there. Any
      // other question is never answered with keys typed before it was asked.
      const early = s.signingIn ? ahead : [];
      ahead = [];
      draw();
      for (const k of early) onKey(...k);
    });
  }

  /** Runs something that takes time; Esc stops waiting for it and undoes it if it still succeeds. */
  async function busy(text, work, undo = () => {}) {
    s.note = null; s.busy = text; draw();
    const stopped = new Promise((_, reject) => { cancel = () => reject(new Cancelled()); });
    const job = work();
    try { return await Promise.race([job, stopped]); } catch (err) {
      if (err instanceof Cancelled) job.then(undo, () => {});
      throw err;
    } finally { cancel = null; s.busy = ''; draw(); }
  }

  /** Runs an action from the keyboard and shows what went wrong. */
  async function act(fn) {
    acting++;
    try { await fn(); } catch (err) {
      ahead = []; // it was meant for something that didn't happen
      if (err instanceof Cancelled) return;
      if (err.status === 401) { signedOut('You were signed out. Sign in again.'); return; }
      note(clean(err.message.replace(/\n/g, ' ')), true);
    } finally {
      acting--;
      while (!acting && ahead.length) onKey(...ahead.shift());
    }
  }

  const open = (device, purpose) => busy(`Connecting to ${clean(device.name)}`, () => connect({
    server: s.server, token: api.token, device, purpose, acceptNewKey, pin: pin || pins.get(device.id),
    onState: (state) => { if (/Allow/.test(state)) { s.busy = `Waiting for someone at ${clean(device.name)} to press Allow`; draw(); } },
    askPin: async (reason) => {
      pins.delete(device.id);
      try {
        const typed = await ask(`Access password for ${clean(device.name)}`, { hidden: true, hint: `${reason ? `${clean(reason)} · ` : ''}Enter to connect · Esc to cancel` });
        pins.set(device.id, typed);
        return typed;
      } catch { cancel?.(); return null; }
    },
    askKey: async (key) => {
      try {
        const typed = await ask(`Security code ${key}`, { placeholder: 'no', hint: `First connection to ${clean(device.name)} · Is it the same there, under This PC? yes or no` });
        return /^y(es)?$/i.test(typed.trim());
      } catch { cancel?.(); return false; }
    },
  }), (c) => c.close());

  // ---------------------------------------------------------------- signing in
  async function signIn() {
    const lines = s.signingIn = [st.bold('Sign in'), ''];
    try {
      const typed = await ask('Address of your OrbitDesk server', { placeholder: s.server, hint: 'It is on the This PC page of OrbitDesk Host · Enter alone uses the one shown' });
      const server = await busy('Looking for the server', () => findServer(serverAddress(typed) || s.server));
      lines.push(st.dim('Server  ') + server);
      const email = (await ask('Email')).trim();
      lines.push(st.dim('Email   ') + clean(email));
      const password = await ask('Password', { hidden: true });
      const next = new OrbitApi(server);
      const send = (extra) => busy('Signing in', () => next.post('/api/auth/login', { email, password, ...extra }));
      let r = await send({});
      if (r.needTotp) r = await send({ totp: (await ask('6-digit code from your authenticator app')).trim() });
      saveConfig({ server, token: r.token, user: r.user });
      ahead = [];
      Object.assign(s, { server, user: r.user, signingIn: null, loaded: false, index: 0 });
      api = new OrbitApi(server, r.token);
      note(`Signed in as ${clean(r.user.email)}.`);
      await refresh();
    } catch (err) {
      ahead = [];
      if (err instanceof Cancelled) { quit(); return; }
      note(clean(err.message), true);
      signIn();
    }
  }

  function signedOut(why = '') {
    saveConfig({ server: s.server, token: null });
    Object.assign(s, { user: null, devices: [], loaded: false, menu: null, files: null, input: '' });
    for (const t of [...s.tunnels]) t.close();
    api = new OrbitApi(s.server);
    note(why, !!why);
    signIn();
  }

  async function refresh() {
    if (!api.token) return;
    const { devices = [] } = await api.get('/api/devices');
    const before = visibleDevices(s)[s.index]?.id;
    s.devices = devices.sort((a, b) => b.online - a.online || a.name.localeCompare(b.name));
    s.loaded = true;
    const at = visibleDevices(s).findIndex((d) => d.id === before);
    if (at >= 0) s.index = at; // the selection stays on the same computer
    draw();
  }

  // ---------------------------------------------------------------- shell and ssh
  /** Lends the terminal to something else, then takes the screen back. */
  async function lend(title, work) {
    away = true;
    stdin.off('keypress', onKey);
    screen.leave();
    stdout.write(`${st.tape(title)} `);
    try { return await work(); } finally {
      stdout.write(RESET);
      stdin.setRawMode?.(true);
      stdin.resume();
      stdin.on('keypress', onKey);
      away = false;
      screen.enter('OrbitDesk');
      draw();
    }
  }

  async function shell(device) {
    const { mux, close } = await open(device, 'shell');
    try {
      await lend(clean(device.name), async () => {
        stdout.write(`${st.dim('Press Ctrl+] to go back to OrbitDesk.')}\n\n`);
        const sid = mux.nextStreamId();
        const show = shellOutput(stdout);
        await new Promise((resolve, reject) => {
          const typed = (chunk) => {
            const at = chunk.indexOf(LEAVE_SHELL);
            if (at !== 0 && !mux.closed) mux.sendBin(CH.TERM, sid, at < 0 ? chunk : chunk.subarray(0, at));
            if (at >= 0) done();
          };
          const resized = () => { if (!mux.closed) mux.sendJson(CH.TERM, { t: 'resize', sid, cols: stdout.columns, rows: stdout.rows }); };
          const done = (err) => { stdin.off('data', typed); stdout.off('resize', resized); if (err) reject(err); else resolve(); };
          mux.on(`bin:${CH.TERM}`, (id, chunk) => { if (id === sid) show(chunk); });
          mux.on(`json:${CH.TERM}`, (m) => { if (m.t === 'exit' && m.sid === sid) done(m.reason === 'disabled' ? new Error('The terminal was turned off on that computer.') : null); });
          mux.on('close', () => done(new Error(`The connection to ${clean(device.name)} closed.`)));
          mux.request(CH.TERM, { t: 'open', sid, cols: stdout.columns || 80, rows: stdout.rows || 24 }).then(() => {
            stdin.on('data', typed);
            stdout.on('resize', resized);
          }, done);
        });
      });
      note(`Back from ${clean(device.name)}.`);
    } finally { close(); }
  }

  async function ssh(device, user) {
    if (!user) user = (await ask(`User name on ${clean(device.name)}`, { placeholder: os.userInfo().username, hint: 'The account on that computer, not your OrbitDesk one' })).trim() || os.userInfo().username;
    // ssh starts orbit again, which can't ask here, so the access password is needed first.
    const first = await open(device, 'tunnel');
    first.close();
    const code = await lend(clean(device.name), () => new Promise((resolve, reject) => {
      stdout.write('\n');
      stdin.setRawMode?.(false);
      stdin.pause();
      startSsh({ server: s.server, device, user, pin: pin || pins.get(device.id), acceptNewKey }).then((child) => {
        child.on('error', () => reject(new Error('The ssh program is not installed on this device.')));
        child.on('exit', resolve);
      }, reject);
    }));
    note(code ? `SSH to ${clean(device.name)} ended with an error. An SSH server has to be running there.` : `Back from ${clean(device.name)}.`, !!code);
  }

  // ---------------------------------------------------------------- tunnels
  async function tunnel(device, spec) {
    if (!spec) spec = (await ask(`Port on ${clean(device.name)}`, { placeholder: '3389', hint: 'For example 3389 for Remote Desktop · 8080:3000 also picks the port on this device' })).trim() || '3389';
    const { localPort, remoteTarget } = parseTunnelTarget(spec);
    if (!/^[\w.-]+:\d{1,5}$/.test(remoteTarget)) throw new Error(`"${spec}" is not a port. Try 3389, or 8080:3000.`);
    const { mux, close } = await open(device, 'tunnel');
    try {
      const listener = await new TunnelClient(mux).listen(localPort, remoteTarget, { onLog: (l) => { if (l.startsWith('✖')) note(`${clean(device.name)} refused: ${clean(l.slice(2))}`, true); } });
      const t = { device, port: listener.address().port, target: remoteTarget.replace(/^127\.0\.0\.1:/, 'port '), close: () => { s.tunnels = s.tunnels.filter((x) => x !== t); listener.close(); close(); draw(); } };
      mux.on('close', () => { if (s.tunnels.includes(t)) { t.close(); note(`The tunnel to ${clean(device.name)} closed.`, true); } });
      s.tunnels.push(t);
      s.menu = null;
      note(`Open. Connect to 127.0.0.1:${t.port} on this device.`);
    } catch (err) {
      close();
      throw err.code === 'EADDRINUSE' ? new Error(`Port ${localPort} on this device is already in use.`) : err;
    }
  }

  // ---------------------------------------------------------------- files
  async function browse(device) {
    const { mux, close } = await open(device, 'files');
    const drives = await mux.request(CH.FILES, { t: 'drives' });
    s.files = { device, mux, close, path: '', items: [], index: 0, sep: drives.sep || (/^[A-Z]:/i.test(drives.home || '') ? '\\' : '/'), drives: drives.drives || [] };
    s.input = '';
    mux.on('close', () => { if (s.files?.mux === mux) { s.files = null; note(`The connection to ${clean(device.name)} closed.`, true); } });
    await go(drives.home || drives.drives?.[0] || '/');
  }
  async function go(to) {
    const f = s.files;
    const r = to === null ? { path: 'Drives', items: f.drives.map((d) => ({ name: d, isDir: true, full: d })) }
      : await busy('Opening the folder', () => f.mux.request(CH.FILES, { t: 'list', path: to }));
    const items = [...r.items].sort((a, b) => b.isDir - a.isDir || a.name.localeCompare(b.name, undefined, { numeric: true }));
    Object.assign(f, { path: r.path, atDrives: to === null, index: 0, items: to === null || r.path === '/' ? items : [{ name: '..', isDir: true }, ...items] });
    s.input = '';
    draw();
  }
  const join = (f, name) => (f.path.endsWith(f.sep) ? f.path : f.path + f.sep) + name;
  function up() {
    const f = s.files;
    if (f.atDrives || f.path === '/') return null;
    if (/^[A-Z]:\\?$/i.test(f.path)) return go(null);
    const parent = f.path.replace(/[\\/]+$/, '').split(f.sep).slice(0, -1).join(f.sep);
    return go(/^[A-Z]:$/i.test(parent) ? `${parent}\\` : parent || '/');
  }
  /** A name for this device's folder that replaces nothing. */
  function freeName(name) {
    const safe = clean(path.basename(name.replace(/\\/g, '/'))).replace(/[<>:"/\\|?*]/g, '_').replace(/^\.+$/, '_') || 'file';
    const { name: stem, ext } = path.parse(safe);
    for (let i = 0; ; i++) {
      const p = path.resolve(i ? `${stem} (${i})${ext}` : safe);
      if (!fs.existsSync(p)) return p;
    }
  }
  const progress = (verb, name, size) => (n) => {
    const text = `${verb} ${clean(name)}, ${size ? `${Math.floor((n / size) * 100)}%` : formatBytes(n)}`;
    if (s.busy && s.busy !== text) { s.busy = text; draw(); }
  };
  async function openItem(item) {
    const f = s.files;
    if (item.name === '..') { await up(); return; }
    if (item.isDir) { await go(item.full || join(f, item.name)); return; }
    const to = freeName(item.name);
    try {
      await busy(`Downloading ${clean(item.name)}`, () => download(f.mux, join(f, item.name), to, progress('Downloading', item.name, item.size)), () => {});
    } catch (err) {
      if (err instanceof Cancelled) { f.close(); s.files = null; note('Download stopped.', true); }
      setTimeout(() => fs.rmSync(to, { force: true }), 200); // half a file is of no use
      throw err;
    }
    s.input = '';
    f.index = f.items.indexOf(item);
    note(`Saved as ${to}`);
  }

  // ---------------------------------------------------------------- commands
  const selected = () => visibleDevices(s)[s.index];
  /** "/shell studio pc" names a computer; "/shell" means the selected one. */
  function whichDevice(words) {
    if (!words.length) {
      const d = selected();
      if (!d) throw new Error('Choose a computer first.');
      return { device: d, rest: [] };
    }
    for (let n = words.length; n > 0; n--) {
      const name = words.slice(0, n).join(' ');
      const starts = s.devices.filter((d) => d.name.toLowerCase().startsWith(name.toLowerCase()));
      try { return { device: findDevice(s.devices, name), rest: words.slice(n) }; } catch { /* perhaps a shorter name */ }
      if (starts.length === 1) return { device: starts[0], rest: words.slice(n) };
    }
    if (selected() && /^[\d:.]+$/.test(words[0])) return { device: selected(), rest: words }; // "/tunnel 3389"
    throw new Error(`No computer is called "${words.join(' ')}".`);
  }
  const must = (d) => { if (!d.online) throw new Error(`${clean(d.name)} is offline. OrbitDesk Host has to be running there.`); return d; };

  const run = {
    shell: (w) => shell(must(whichDevice(w).device)),
    files: (w) => browse(must(whichDevice(w).device)),
    ssh: (w) => { const { device, rest } = whichDevice(w); return ssh(must(device), rest[0]); },
    tunnel: (w) => { const { device, rest } = whichDevice(w); return tunnel(must(device), rest[0]); },
    close: (w) => {
      const t = s.tunnels[(Number(w[0]) || s.tunnels.length) - 1];
      if (!t) throw new Error(s.tunnels.length ? `There is no tunnel ${w[0]}.` : 'No tunnel is open.');
      t.close();
      note(`Closed the tunnel to ${clean(t.device.name)}.`);
    },
    refresh: async () => { await busy('Looking for your computers', refresh); note('Up to date.'); },
    logout: async () => { await api.post('/api/auth/logout').catch(() => {}); forgetFullAccess(); signedOut(); },
    update: async () => {
      s.update = await busy('Looking for a newer version', () => checkForUpdate(true));
      if (!s.update) note(`You have the newest version, ${VERSION}.`);
      else if (!s.tunnels.length || await sure(`${s.tunnels.length === 1 ? 'The open tunnel closes' : `${s.tunnels.length} open tunnels close`} when OrbitDesk updates. Go on?`)) quit('update');
    },
    help: () => { s.help = true; draw(); },
    quit: () => quit(),
    // in files
    upload: async (w) => {
      const f = s.files;
      const from = path.resolve((w.join(' ') || await ask('File on this device', { hint: `Relative to ${process.cwd()}` })).replace(/^"|"$/g, '').replace(/^~(?=[\\/])/, os.homedir()));
      const info = fs.statSync(from, { throwIfNoEntry: false });
      if (!info?.isFile()) throw new Error(`There is no file at ${from}`);
      const name = path.basename(from);
      if (f.items.some((i) => i.name === name) && !await sure(`Replace ${name} on ${clean(f.device.name)}?`)) return;
      await busy(`Uploading ${name}`, () => upload(f.mux, from, join(f, name), progress('Uploading', name, info.size)));
      await go(f.path);
      note(`Uploaded ${name}.`);
    },
    folder: async (w) => {
      const f = s.files;
      const name = (w.join(' ') || await ask('Name of the new folder')).trim();
      if (!name) return;
      await f.mux.request(CH.FILES, { t: 'mkdir', path: join(f, name) });
      await go(f.path);
      note(`Made ${clean(name)}.`);
    },
    delete: async () => {
      const f = s.files;
      const item = visibleFiles(s)[f.index];
      if (!item || item.name === '..' || f.atDrives) throw new Error('Choose a file or folder first.');
      if (!await sure(`Delete ${clean(item.name)}? It goes to the recycle bin of ${clean(f.device.name)}.`)) return;
      await f.mux.request(CH.FILES, { t: 'delete', path: join(f, item.name), trash: true });
      await go(f.path);
      note(`Deleted ${clean(item.name)}.`);
    },
    go: async (w) => { const to = w.join(' ') || await ask('Folder'); if (to.trim()) await go(to.trim()); },
    back: () => leaveFiles(),
  };
  const sure = async (question) => /^y(es)?$/i.test((await ask(question, { placeholder: 'y or n', hint: 'Type y and press Enter · Esc to cancel' })).trim());

  function leaveFiles() { const f = s.files; s.files = null; s.input = ''; f.close(); draw(); }

  function submit() {
    s.help = false;
    if (s.input.startsWith('/')) {
      const found = matching(s);
      const [word, ...rest] = s.input.slice(1).trim().split(/\s+/);
      const known = COMMANDS[s.files ? 'files' : 'home'].map((c) => c.name);
      const name = known.includes(word?.toLowerCase()) ? word.toLowerCase() : found[s.pick]?.name;
      s.input = ''; s.pick = 0;
      if (!name) { note(`There is no command /${clean(word)}. Type / to see them all.`, true); return; }
      s.note = null; draw();
      act(async () => run[name](rest));
      return;
    }
    if (s.files) { const item = visibleFiles(s)[s.files.index]; if (item) act(() => openItem(item)); return; }
    if (s.menu) { act(s.menu.items[s.menu.index].run); return; }
    const d = selected();
    if (!d) return;
    act(async () => {
      must(d);
      s.input = ''; s.note = null;
      s.index = Math.max(0, visibleDevices(s).indexOf(d));
      s.menu = { title: d.name, index: 0, items: [
        { label: 'Shell', text: 'A command line on it', run: () => shell(d) },
        { label: 'Files', text: 'Browse, download and upload', run: () => browse(d) },
        { label: 'SSH', text: 'Through OrbitDesk, if an SSH server runs there', run: () => ssh(d) },
        { label: 'Tunnel', text: 'Connect another program to it, such as Remote Desktop', run: () => tunnel(d) },
      ] };
      draw();
    });
  }

  // ---------------------------------------------------------------- keys
  function move(by) {
    if (!s.ask && matching(s).length) { s.pick = (s.pick + by + matching(s).length) % matching(s).length; return; }
    const [holder, key, list] = s.menu ? [s.menu, 'index', s.menu.items] : s.files ? [s.files, 'index', visibleFiles(s)] : [s, 'index', visibleDevices(s)];
    if (list.length) holder[key] = Math.min(list.length - 1, Math.max(0, holder[key] + by));
  }

  function onKey(char, key = {}) {
    if (key.ctrl && key.name === 'c') {
      if (s.busy) cancel?.();
      else if (s.input && !s.ask) s.input = '';
      else if (s.tunnels.length && !sureToQuit) { sureToQuit = true; note(`Press Ctrl+C again to quit. ${s.tunnels.length === 1 ? 'The tunnel closes' : `${s.tunnels.length} tunnels close`} too.`, true); return; } else { quit(); return; }
      draw();
      return;
    }
    sureToQuit = false;
    if (key.name === 'escape') {
      if (s.busy) cancel?.();
      else if (s.ask) s.ask.cancel();
      else if (s.input) s.input = '';
      else if (s.help) s.help = false;
      else if (s.menu) s.menu = null;
      else if (s.files) leaveFiles();
      else s.note = null;
      draw();
      return;
    }
    if ((acting || s.signingIn) && !s.ask) { ahead.push([char, key]); return; }
    if (s.busy) return;
    if (key.name === 'return' || key.name === 'enter') { if (s.ask) s.ask.answer(s.input); else submit(); return; }
    if (key.name === 'tab') {
      const c = !s.ask && matching(s)[s.pick];
      if (c) { s.input = `/${c.name}${c.args ? ' ' : ''}`; s.pick = 0; }
    } else if (key.name === 'up' || key.name === 'down') move(key.name === 'up' ? -1 : 1);
    else if (key.name === 'pageup' || key.name === 'pagedown') move(key.name === 'pageup' ? -10 : 10);
    else if (key.name === 'left' && s.files && !s.ask && !s.input) { act(async () => up()); return; } else if (key.name === 'backspace') {
      s.input = key.ctrl || key.meta ? s.input.replace(/\S*\s*$/, '') : [...s.input].slice(0, -1).join('');
      s.pick = 0;
    } else if (key.ctrl && key.name === 'u') s.input = '';
    else if (key.ctrl && key.name === 'l') { screen.clear(); act(refresh); } else if (char && !key.ctrl && !key.meta && !/[\u0000-\u001f\u007f]/.test(char)) {
      if (s.menu && !s.ask) s.menu = null; // typing looks for a computer again
      s.input += char;
      s.pick = 0;
      s.help = false;
      if (!s.ask && !s.input.startsWith('/')) { if (s.files) s.files.index = 0; else s.index = 0; }
      if (!s.ask) s.note = null;
    }
    draw();
  }

  function quit(next) {
    for (const t of [...s.tunnels]) t.close();
    s.files?.close();
    finish(next);
  }

  // ---------------------------------------------------------------- run
  const spin = setInterval(() => { if (s.busy) { s.tick++; draw(); } }, 90);
  const poll = setInterval(() => { if (!s.busy && !s.ask && !away) refresh().catch((err) => { if (err.status === 401) signedOut('You were signed out. Sign in again.'); }); }, 10000);
  const redraw = () => { screen.clear(); draw(); };
  const giveBack = () => screen.leave(); // also when something goes wrong, so the terminal isn't left unusable
  process.on('exit', giveBack);
  readline.emitKeypressEvents(stdin, { escapeCodeTimeout: 50 }); // Esc works at once, not after half a second
  stdin.setRawMode?.(true);
  stdin.resume();
  stdin.on('keypress', onKey);
  stdout.on('resize', redraw);
  screen.enter('OrbitDesk');
  draw();
  if (api.token) act(refresh); else signIn();
  checkForUpdate().then((version) => { s.update = version; draw(); }, () => {});
  const next = await finished;
  clearInterval(spin); clearInterval(poll);
  stdin.off('keypress', onKey);
  stdout.off('resize', redraw);
  stdin.setRawMode?.(false);
  stdin.pause();
  screen.leave();
  process.off('exit', giveBack);
  return next;
}
