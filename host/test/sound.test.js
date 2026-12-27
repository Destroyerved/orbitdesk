// The PC's sound: who may hear it, when it is recorded, and the packets it travels in through the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startRig } from '../../cli/test/rig.js';
import { ControlSocket, connectToDevice, CH } from '../../packages/protocol/src/index.js';
import { Packets } from '../engine/sound.js';

const RATE = 48000;
const tone = (hz, seconds = 1, volume = 0.5) => Float32Array.from({ length: RATE * seconds }, (_, i) => volume * Math.sin((2 * Math.PI * hz * i) / RATE));
const samplesOf = (bytes) => new Int16Array(bytes.slice().buffer);
const loudness = (samples) => Math.sqrt(samples.reduce((sum, v) => sum + (v / 32768) ** 2, 0) / samples.length);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Waits for something that has to happen, however busy the computer is. */
const until = async (what, happened) => {
  for (const end = Date.now() + 8000; !happened();) {
    assert.ok(Date.now() < end, `never: ${what}`);
    await wait(10);
  }
};

/** What comes out for these channels, handed over in pieces of `piece` samples like a recording does. */
function through(channels, piece = 480) {
  const got = [];
  const packets = new Packets((rate, bytes) => got.push({ rate, samples: samplesOf(bytes) }));
  for (let i = 0; i < channels[0].length; i += piece) packets.add(channels.map((c) => c.subarray(i, i + piece)), RATE);
  return got;
}

test('packets: 40 ms each, half the samples, the same tone and loudness', () => {
  const got = through([tone(1000), tone(1000)]);
  assert.deepEqual([...new Set(got.map((p) => `${p.rate} ${p.samples.length}`))], ['24000 960']);
  assert.ok(got.length >= 24, `${got.length} packets for a second`);
  const all = Int16Array.from(got.flatMap((p) => [...p.samples]));
  const crossings = all.reduce((n, v, i) => n + (i > 0 && all[i - 1] < 0 && v >= 0), 0) / (all.length / 24000);
  assert.ok(Math.abs(crossings - 1000) < 5, `${crossings} Hz`);
  assert.ok(Math.abs(loudness(all) - 0.5 / Math.SQRT2) < 0.01, `loudness ${loudness(all)}`);
});

test('packets: however the recording is cut up, the samples are the same', () => {
  const whole = through([tone(440)], RATE).flatMap((p) => [...p.samples]);
  for (const piece of [441, 480, 1023, 7]) assert.deepEqual(through([tone(440)], piece).flatMap((p) => [...p.samples]), whole, `pieces of ${piece}`);
});

test('packets: what half the samples cannot hold is taken out, and loud sound does not wrap around', () => {
  const high = Int16Array.from(through([tone(21000)]).flatMap((p) => [...p.samples]));
  assert.ok(loudness(high) < 0.03, `loudness ${loudness(high)}`);
  const loud = through([tone(100, 1, 1.5)]).flatMap((p) => [...p.samples]);
  assert.equal(Math.max(...loud), 32767);
  const jumps = loud.some((v, i) => i > 0 && Math.abs(v - loud[i - 1]) > 5000);
  assert.equal(jumps, false);
});

test('packets: silence is not sent', () => {
  assert.equal(through([new Float32Array(RATE)]).length, 0);
});

/** A PC with a pretend sound card that plays a tone, and someone who connects to it. */
async function pcWithSound(t) {
  const card = { recordings: 0, open: 0, lose: null, canRecord: true, fails: false };
  card.record = async (onLost) => {
    if (card.fails) throw new Error('no speakers');
    card.recordings++; card.open++; card.lose = onLost;
    return { track: {}, stop: () => { card.open--; } };
  };
  card.listen = (_track, onSamples) => {
    const timer = setInterval(() => onSamples([tone(1000, 0.02)], RATE), 20);
    return () => clearInterval(timer);
  };
  let answer = { accept: true, viewOnly: false };
  const pcs = await startRig([{ name: 'Studio PC', sound: card }], '', async () => answer);
  const config = pcs.configs['Studio PC'];
  config.permissions.audio = true;
  const ctl = new ControlSocket(pcs.base, pcs.api.token);
  t.after(async () => { ctl.close(); await pcs.stop(); });
  await ctl.ready();
  const { devices: [pc] } = await pcs.api.get('/api/devices');
  const open = async (purpose = 'desktop') => {
    const mux = await connectToDevice({ server: pcs.base, deviceId: pc.id, control: ctl, purpose });
    mux.heard = 0;
    mux.told = [];
    mux.on('bin:' + CH.SOUND, (rate, bytes) => { assert.equal(rate, 24000); mux.heard += bytes.length / 2 / rate; });
    mux.on('json:' + CH.CTRL, (m) => mux.told.push(m.t));
    mux.sound = (on, more = {}) => mux.request(CH.CTRL, { t: 'sound', on, ...more });
    return mux;
  };
  return { card, config, open, sessions: pcs.sessions, answer: (a) => { answer = a; } };
}

test('it is only recorded while someone listens', async (t) => {
  const { card, open } = await pcWithSound(t);
  const mux = await open();
  assert.equal(mux.host.sound, true);
  await wait(150);
  assert.deepEqual([card.recordings, mux.heard], [0, 0], 'nothing before they ask');
  await mux.sound(true);
  await until('some sound', () => mux.heard > 0.1);
  mux.sendJson(CH.CTRL, { t: 'sound', on: false });
  await until('the end of the recording', () => card.open === 0);
  await wait(100); // for what was on its way
  const { heard } = mux;
  await wait(150);
  assert.equal(mux.heard, heard);

  await mux.sound(true);
  await mux.sound(true);
  assert.equal(card.open, 1, 'asking twice does not record twice');
  card.lose(); // other speakers, for example
  await until('a new recording', () => card.recordings === 4);
  mux.close();
  await until('the end, because they left', () => card.open === 0);
});

test('who may not hear it, does not', async (t) => {
  const { card, config, open, answer, sessions } = await pcWithSound(t);
  const mux = await open();
  await mux.sound(true);
  config.permissions.audio = false; // switched off at the PC while they listen
  sessions.at(-1).configChanged();
  assert.equal(card.open, 0);
  await until('the PC to say so', () => mux.told.includes('sound:off'));
  await assert.rejects(mux.sound(true), /turned off on that computer/);
  config.permissions.audio = true;
  assert.equal((await mux.sound(true)).ok, true);
  mux.close();

  const files = await open('files');
  assert.equal(files.host.sound, false);
  await assert.rejects(files.sound(true), /not opened for that/);
  files.close();
  answer({ accept: true, viewOnly: true });
  const watching = await open();
  await assert.rejects(watching.sound(true), /only watch/);
  watching.close();
  await until('no recording at all', () => card.open === 0);
});

test('a PC that cannot send its sound says why', async (t) => {
  const { card, open } = await pcWithSound(t);
  const mux = await open();
  await assert.rejects(mux.sound(true, { here: true }), /only echo/);
  card.fails = true;
  await assert.rejects(mux.sound(true), /can't be recorded right now/);
  card.canRecord = false;
  await assert.rejects(mux.sound(true), /Only Windows/);
  assert.equal(card.recordings, 0);
});
