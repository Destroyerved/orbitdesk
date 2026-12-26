// Mouse and keyboard on Linux, on a real X11 screen when there is one: xvfb-run npm test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const windows = require('../lib/keymap');
const linux = require('../lib/keymap-linux');
const { InputInjector } = require('../lib/input');
const { startWithDesktop } = require('../lib/system');

test('every key that works on Windows works on Linux too', () => {
  assert.deepEqual(windows.codes.filter((c) => !linux(c)), []);
  assert.deepEqual([linux('KeyA').vk, linux('Digit0').vk, linux('Enter').vk, linux('ShiftLeft').vk], [38, 19, 36, 50]);
  const used = linux.codes.map((c) => linux(c).vk);
  assert.equal(new Set(used).size, used.length, 'no two keys share a number');
  for (const map of [windows, linux]) assert.equal(map('constructor'), null);
});

test('starting with the desktop writes a file that survives odd folder names', { skip: process.platform === 'win32' && 'Linux only' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-autostart-'));
  const file = startWithDesktop(true, '/opt/OrbitDesk Host/100% "it"', path.join(dir, 'autostart'));
  assert.match(fs.readFileSync(file, 'utf8'), /^Exec="\/opt\/OrbitDesk Host\/100%% \\\\"it\\\\"" --hidden$/m);
  startWithDesktop(false, 'x', path.join(dir, 'autostart'));
  assert.equal(fs.existsSync(file), false);
  fs.rmSync(dir, { recursive: true });
});

const screen = process.platform === 'linux' && process.env.DISPLAY && process.env.XDG_SESSION_TYPE !== 'wayland' && !process.env.WAYLAND_DISPLAY;

test('it moves, clicks, scrolls and types on an X11 screen', { skip: !screen && 'needs an X11 screen' }, async (t) => {
  const win = spawn('python3', ['-u', path.join(__dirname, 'x11-window.py')], { stdio: ['ignore', 'pipe', 'inherit'] });
  const input = new InputInjector({ onProblem: (p) => assert.fail(p) });
  t.after(() => { input.stop(); win.kill(); });
  let seen = '';
  win.stdout.on('data', (d) => { seen += d; });
  const until = async (what) => {
    for (const end = Date.now() + 8000; Date.now() < end;) {
      const whole = seen.slice(0, seen.lastIndexOf('\n') + 1); // the last line may still be arriving
      if (what.test(whole)) { seen = seen.slice(whole.length); return whole; }
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`never saw ${what} in:\n${seen}`);
  };
  await until(/OPEN/);
  input.start();
  const rect = { x: 100, y: 50, width: 401, height: 301 };
  const send = (...events) => { for (const e of events) input.handle(e, rect); };

  send(['m', 0.5, 0.5], ['d', 0], ['u', 0]);
  assert.match(await until(/release 1/), /press 1 300 200\nrelease 1 300 200/, 'the middle of the display that is being watched');
  send(['d', 2], ['u', 2], ['w', 60, 0], ['w', 60, 0], ['w', -240, 0], ['w', 0, 120]);
  assert.deepEqual((await until(/release 7/)).match(/press \d+/g), ['press 3', 'press 4', 'press 5', 'press 5', 'press 7'], 'two half notches make one');

  send(['kd', 'ShiftLeft'], ['kd', 'KeyA'], ['ku', 'KeyA'], ['ku', 'ShiftLeft'], ['kd', 'ArrowLeft'], ['ku', 'ArrowLeft']);
  const keys = await until(/up 0xff51/);
  assert.match(keys, /down 0xffe1\ndown A\nup A\nup 0xffe1\ndown 0xff51/);

  const text = 'Hello, World! 100% @ [x] {y} ~ é ñ € हिन्दी 日本 🙂 привет, конец';
  send(['t', `${text}\n`]);
  const typed = [...(await until(/up 0xff0d/)).matchAll(/^down (.+?)$/gm)].map((m) => m[1]).filter((c) => c !== '0xffe1' && c !== '0xff0d').join('');
  assert.equal(typed, text);

  send(['combo', ['ControlLeft', 'ShiftLeft', 'Escape']]);
  assert.match(await until(/up 0xffe3/), /down 0xffe3\ndown 0xffe1\ndown 0xff1b\nup 0xff1b\nup 0xffe1\nup 0xffe3/);

  send(['kd', 'KeyB'], ['d', 0]);
  await until(/press 1/);
  input.releaseAll(); // the other side went away while holding both
  const released = await until(/release 1/);
  assert.match(released, /up b/);
});
