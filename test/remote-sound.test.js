import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSound } from '../web/remote-sound.js';

const CH = { CTRL: 0, SOUND: 6 };
const RATE = 24000;
const PACKET = new Uint8Array(1920); // 40 ms

/** A browser whose sound clock only moves when told. */
function browser(t, answer = async () => ({})) {
  const old = { MediaStream: globalThis.MediaStream, Audio: globalThis.Audio };
  t.after(() => Object.assign(globalThis, old));
  globalThis.MediaStream = class { constructor(tracks) { this.tracks = tracks; } };
  globalThis.Audio = class { play = async () => {}; };
  const b = { played: [], direct: 0, shown: [], asked: [], handlers: {} };
  class Context {
    currentTime = 10; state = 'suspended'; destination = {};
    constructor() { b.ctx = this; }
    async resume() { this.state = 'running'; }
    async suspend() { this.state = 'suspended'; }
    async close() { this.state = 'closed'; }
    createBuffer(_c, length, rate) { const data = new Float32Array(length); return { duration: length / rate, getChannelData: () => data }; }
    createBufferSource() { return { connect() {}, start(at) { b.played.push(at); } }; }
    createMediaStreamSource() { return { connect() { b.direct++; }, disconnect() { b.direct--; } }; }
  }
  const mux = {
    closed: false, on: (ev, fn) => { b.handlers[ev] = fn; },
    request: async (_ch, m) => { b.asked.push(m); return answer(m); }, sendJson: (_ch, m) => b.asked.push(m),
  };
  b.sound = createSound({ mux, channels: CH, onChange: (on) => b.shown.push(on), Context });
  b.packets = (n) => { for (let i = 0; i < n; i++) b.handlers['bin:6'](RATE, PACKET); };
  b.pc = (m) => b.handlers['json:0'](m);
  return b;
}
const near = (a, b) => Math.abs(a - b) < 1e-6;

test('packets are played one after the other, a moment behind', async (t) => {
  const b = browser(t);
  b.packets(3);
  assert.equal(b.played.length, 0, 'nothing before the button is pressed');
  await b.sound.start();
  b.packets(3);
  assert.ok([10.25, 10.29, 10.33].every((at, i) => near(b.played[i], at)), String(b.played));
  b.ctx.currentTime = 12; // the line was quiet for a while
  b.packets(1);
  assert.ok(near(b.played[3], 12.25));
});

test('after a jam on the way it skips ahead instead of staying behind', async (t) => {
  const b = browser(t);
  await b.sound.start();
  b.packets(100); // four seconds at once
  assert.ok(b.played.at(-1) < 11.1, `the last one is played at ${b.played.at(-1)}`);
  const before = b.played.length;
  b.ctx.currentTime = 10.5;
  b.packets(1);
  assert.equal(b.played.length, before, 'still too far behind');
  b.ctx.currentTime = 10.9;
  b.packets(2);
  assert.equal(b.played.length, before + 2);
});

test('with the video it comes as a track, and never twice', async (t) => {
  const b = browser(t);
  b.sound.arrives({});
  b.sound.direct(true);
  assert.equal(b.direct, 0, 'not before the button is pressed');
  await b.sound.start();
  b.packets(1);
  assert.deepEqual([b.direct, b.played.length], [1, 0]);
  b.sound.direct(false);
  b.packets(1);
  assert.deepEqual([b.direct, b.played.length], [0, 1]);
  b.sound.direct(true);
  b.sound.stop();
  assert.deepEqual([b.direct, b.asked.at(-1), b.shown, b.ctx.state], [0, { t: 'sound', on: false }, [true, false], 'suspended']);
});

test('the button follows what the PC says', async (t) => {
  let refuse = true;
  const b = browser(t, async () => { if (refuse) throw new Error('Sound is turned off on that computer.'); return {}; });
  await assert.rejects(b.sound.start(), /turned off/);
  assert.deepEqual([b.sound.on, b.shown], [false, []]);
  refuse = false;
  await b.sound.start();
  b.pc({ t: 'sound:off' });
  assert.deepEqual([b.sound.on, b.shown], [false, [true, false]]);
  await b.sound.start();
  await b.ctx.suspend(); // a phone call
  b.ctx.onstatechange();
  assert.equal(b.ctx.state, 'running');
  b.sound.close();
  b.packets(1);
  assert.equal(b.played.length, 0);
});
