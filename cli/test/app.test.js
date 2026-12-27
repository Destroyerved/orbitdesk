// The full-screen app, used the way a person does: keys go into a real terminal, and what
// the terminal then shows is read back.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import pty from '@lydell/node-pty';
import headless from '@xterm/headless';
import { cliBin, EMAIL, PASSWORD, startRig } from './rig.js';
import { fingerprint } from '../../packages/protocol/src/index.js';
import { shellOutput, styles, width } from '../src/terminal.js';
import { view } from '../src/view.js';

const PIN = 'open-sesame-42';
const ENTER = '\r';
const ESC = '\x1b';
let rig;
before(async () => { rig = await startRig([{ name: 'Studio PC' }, { name: 'Laptop', online: false }], PIN); });
after(() => rig?.stop());

function terminal(t, { signedIn, firstTime, cwd = process.cwd(), cols = 100, rows = 34, newest }) {
  const { dir, env } = rig.home(signedIn, { firstTime });
  delete env.NO_COLOR;
  if (newest) { // asked GitHub a moment ago
    delete env.ORBIT_NO_UPDATE_CHECK;
    fs.writeFileSync(path.join(dir, '.orbitdesk', 'update.json'), JSON.stringify({ at: Date.now(), version: newest }));
  }
  const term = new headless.Terminal({ cols, rows, allowProposedApi: true });
  const p = pty.spawn(process.execPath, [cliBin], { name: 'xterm-256color', cols, rows, cwd, env });
  let ended = null;
  p.onData((d) => term.write(d));
  p.onExit((e) => { ended = e.exitCode; });
  t.after(() => { try { p.kill(); } catch { /* it has ended */ } }); // on Windows this is also needed after it has ended
  const text = () => Array.from({ length: rows }, (_, i) => term.buffer.active.getLine(term.buffer.active.viewportY + i)?.translateToString(true) ?? '').join('\n');
  const until = async (what, seconds = 12) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
      if (typeof what === 'function' ? what() : what.test(text())) return text();
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`never showed ${what}. The terminal shows:\n${text()}`);
  };
  const type = async (...keys) => { for (const k of keys) { p.write(k); await new Promise((r) => setTimeout(r, 60)); } };
  return { term, text, until, type, get ended() { return ended; } };
}

// Each has a terminal and a home folder of its own, so they can run side by side.
describe('in a real terminal', { concurrency: 4 }, () => {
test('signing in, with a wrong password first', async (t) => {
  const app = terminal(t, { signedIn: false });
  await app.until(/Address of your OrbitDesk server/);
  assert.equal(app.term.buffer.active.type, 'alternate', 'it has the window to itself');
  await app.type(ENTER, EMAIL, ENTER, 'not-the-password', ENTER);
  assert.doesNotMatch(app.text(), /not-the-password/);
  await app.until(/!.*(wrong|incorrect|invalid|password)/i);
  await app.until(/Address of your OrbitDesk server/);
  // All at once, as a paste or a quick typist does, and with https where this computer's own server has http.
  await app.type(`${rig.base.replace('http:', 'https:')}\r${EMAIL}\r${PASSWORD}\r`);
  const shown = await app.until(/Studio PC/);
  assert.match(shown, /Studio PC\s+● online/);
  assert.match(shown, /Laptop\s+○ offline/);
  assert.ok(shown.indexOf('Studio PC') < shown.indexOf('Laptop'), 'what is online comes first');
});

test('a newer version is mentioned, an older one is not', async (t) => {
  const [behind, ahead] = [terminal(t, { signedIn: true, newest: '99.0.0' }), terminal(t, { signedIn: true, newest: '1.0.0' })];
  await behind.until(/Version 99\.0\.0 is out\. Type \/update to get it\./);
  await behind.until(/Studio PC\s+● online/);
  await ahead.until(/Studio PC\s+● online/);
  assert.doesNotMatch(ahead.text(), /is out/);
  await behind.type('/upd');
  await behind.until(/\/update\s+Get the newest version/);
});

test('a shell: password, wrong once, then a command, and Ctrl+] back', async (t) => {
  const app = terminal(t, { signedIn: true });
  await app.until(/Studio PC\s+● online/);
  await app.type(ENTER);
  await app.until(/Shell\s+A command line on it/);
  await app.type(ENTER);
  await app.until(/Access password for Studio PC/);
  await app.type('wrong-password', ENTER);
  await app.until(/\S.* · Enter to connect/); // it says why it asks again
  await app.type(PIN, ENTER);
  await app.until(/Press Ctrl\+\] to go back/);
  assert.equal(app.term.buffer.active.type, 'normal', 'the shell has the normal screen, with its scrollback');
  await new Promise((r) => setTimeout(r, 1500));
  await app.type(process.platform === 'win32' ? 'echo ("sum " + (40+2))' : 'echo "sum $((40+2))"', ENTER);
  await app.until(/^sum 42/m, 20);
  await app.type('\x1d');
  await app.until(/Back from Studio PC/);
});

test('the first connection asks about the security code, before the password', async (t) => {
  const app = terminal(t, { signedIn: true, firstTime: true });
  const { devices } = await rig.api.get('/api/devices');
  const key = await fingerprint(devices.find((d) => d.name === 'Studio PC').pubkey);
  await app.until(/Studio PC\s+● online/);
  await app.type(ENTER);
  await app.until(/Shell\s+A command line on it/);
  await app.type(ENTER);
  assert.ok((await app.until(/Security code/)).includes(`Security code ${key}`));
  await app.type(ENTER); // nothing typed is a no
  await app.until(/Not connected/);
  await app.type(ENTER);
  await app.until(/Security code/);
  await app.type('yes', ENTER);
  await app.until(/Access password for Studio PC/);
  await app.type(PIN, ENTER);
  await app.until(/Press Ctrl\+\] to go back/);
});

test('a tunnel by command, and quitting asks first', async (t) => {
  const app = terminal(t, { signedIn: true });
  await app.until(/Studio PC\s+● online/);
  await app.type('/tu');
  assert.match(await app.until(/› \/tunnel/), /Bring one of its ports to this device/);
  await app.type('\t', `studio ${rig.echoPort}`, ENTER);
  await app.until(/Access password/);
  await app.type(PIN, ENTER);
  const port = Number(/Connect to 127\.0\.0\.1:(\d+)/.exec(await app.until(/Open\. Connect to 127\.0\.0\.1:\d+/))[1]);
  const answer = await new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write('through the tunnel'));
    s.once('data', (d) => { resolve(String(d)); s.destroy(); });
    s.once('error', reject);
  });
  assert.equal(answer, 'through the tunnel');
  await app.type('\x03');
  await app.until(/Press Ctrl\+C again to quit\. The tunnel closes too/);
  await app.type('\x03');
  await app.until(() => app.ended !== null);
  assert.equal(app.ended, 0);
  assert.equal(app.term.buffer.active.type, 'normal', 'the window is given back');
});

test('files: open a folder, upload, download without replacing, delete', async (t) => {
  const there = rig.folder('there');
  const here = rig.folder('here');
  fs.mkdirSync(path.join(there, 'reports'));
  fs.writeFileSync(path.join(here, 'notes.txt'), 'from here');
  const app = terminal(t, { signedIn: true, cwd: here });
  await app.until(/Studio PC\s+● online/);
  await app.type('/files studio pc', ENTER);
  await app.until(/Access password/);
  await app.type(PIN, ENTER);
  await app.until(/Find a file, or \/ for commands/);
  await app.type(`/go ${there}`, ENTER);
  await app.until(/reports\//);
  await app.type('rep', ENTER);
  await app.until(/reports\s*\n[^]*› \.\./); // its path above, and nothing in it yet
  await app.type('/upload notes.txt', ENTER);
  await app.until(/Uploaded notes\.txt/);
  assert.equal(fs.readFileSync(path.join(there, 'reports', 'notes.txt'), 'utf8'), 'from here');
  await app.type('notes', ESC); // Esc clears what was typed
  await app.type('\x1b[B', ENTER);
  await app.until(/Saved as .*notes \(1\)\.txt/s);
  assert.equal(fs.readFileSync(path.join(here, 'notes (1).txt'), 'utf8'), 'from here');
  await app.type('/delete', ENTER);
  await app.until(/y or n/);
  await app.type('n', ENTER);
  await app.type('\x1b[B', '/delete', ENTER);
  await app.until(/y or n/);
  await app.type('y', ENTER);
  await app.until(/Deleted notes\.txt/);
  assert.deepEqual(fs.readdirSync(path.join(there, 'reports')), []);
  await app.type(ESC);
  await app.until(/Studio PC\s+● online/);
});
});

test('a password being typed is never on the screen, whatever is behind the question', () => {
  const st = styles(24);
  const device = { id: '1', name: 'Studio PC', online: true };
  const state = { server: 'https://a', user: { email: 'a@example.com' }, loaded: true, devices: [device], index: 0, pick: 0, menu: null, files: null, tunnels: [], note: null, busy: '', help: false, signingIn: null, tick: 0 };
  const files = { device, path: '/', index: 0, items: [{ name: 'a.txt', size: 1 }] };
  for (const input of ['secret-word', '/secret-word', '/sh']) {
    for (const behind of [{}, { files }, { menu: { title: 'Studio PC', index: 0, items: [{ label: 'Shell', text: '' }] } }, { signingIn: ['Sign in'] }, { devices: [] }]) {
      const text = view({ ...state, ...behind, input, ask: { label: 'Access password', hidden: true } }, st, { cols: 100, rows: 30 }).lines.join('\n');
      assert.ok(!text.includes(input) && !text.includes('secret'), text);
    }
  }
});

test('it fits any window, whatever is shown', () => {
  const st = styles(24);
  const evil = 'Bad\x1b[2J\x1b]0;owned\x07 name 日本語のパソコン with a very long name indeed, longer than fits';
  const device = { id: '1', name: evil, online: true, info: { os: 'Windows 11 Pro', hostname: 'DESKTOP-1' } };
  const base = {
    server: 'https://desktop.example.ts.net', user: { email: 'somebody.with.a.long.name@example.com' }, loaded: true, input: '', index: 0, pick: 0, menu: null, files: null,
    devices: [device, ...Array.from({ length: 40 }, (_, i) => ({ id: `x${i}`, name: `PC ${i}`, online: false, lastSeen: 1 }))],
    tunnels: [{ device, port: 50123, target: 'port 3389' }], ask: null, note: null, busy: '', help: false, signingIn: null, tick: 3,
  };
  const states = {
    computers: {}, none: { devices: [], tunnels: [] }, commands: { input: '/' }, help: { help: true }, busy: { busy: `Connecting to ${'x'.repeat(200)}` },
    error: { note: { text: 'Something went wrong. '.repeat(12), bad: true } }, asking: { ask: { label: 'Password', hidden: true }, input: 'p'.repeat(300) },
    menu: { menu: { title: 'Studio PC', index: 1, items: [{ label: 'Shell', text: 'A command line on it' }, { label: 'Files', text: 'Browse' }] } },
    files: { files: { device, path: `C:\\${'long\\'.repeat(40)}`, index: 5, items: Array.from({ length: 200 }, (_, i) => ({ name: `${evil}${i}`, isDir: i < 9, size: 1e6 * i })) } },
    signin: { signingIn: ['Sign in', '', 'Server  https://example.com'], user: null, ask: { label: 'Email' } },
  };
  for (const [name, change] of Object.entries(states)) {
    for (const [cols, rows] of [[120, 40], [80, 24], [60, 18], [40, 12]]) {
      const { lines, cursor } = view({ ...base, ...change }, st, { cols, rows });
      const at = `${name} at ${cols}x${rows}`;
      assert.ok(lines.length <= rows, `${at} has ${lines.length} lines`);
      for (const l of lines) assert.ok(width(l) <= cols, `${at}: ${width(l)} columns: ${JSON.stringify(l)}`);
      assert.doesNotMatch(lines.join(''), /\x1b\[2J|\x1b\]/, `${at}: a computer's name must not control the terminal`);
      if (cursor) assert.ok(cursor[0] >= 0 && cursor[0] < rows && cursor[1] < cols, `${at}: cursor at ${cursor}`);
      if (cursor) assert.match(lines[cursor[0]], /›/, `${at}: the cursor is in the box`);
    }
  }
});

test("a Windows shell can't change how the terminal sends its keys", () => {
  const output = '\x1b[?9001h\x1b[?1004hPS C:\\> é 日本 \x1b[31mred\x1b[0m\x1b[?9001l\x1b[?25h done\x1b';
  const bytes = Buffer.from(output);
  for (const size of [1, 2, 5, 7, bytes.length]) {
    const seen = [];
    const show = shellOutput({ write: (b) => seen.push(b) });
    for (let i = 0; i < bytes.length; i += size) show(bytes.subarray(i, i + size));
    show(Buffer.from('[K'));
    assert.equal(Buffer.concat(seen).toString(), '\x1b[?1004hPS C:\\> é 日本 \x1b[31mred\x1b[0m\x1b[?25h done\x1b[K', `in pieces of ${size}`);
  }
});
