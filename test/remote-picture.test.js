import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showPicture } from '../web/remote-picture.js';

const CH = { CTRL: 1, SCREEN: 2 };

/** A page with a video and a canvas, and a clock that only moves when told. */
function page(t) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1000 });
  const old = { document: globalThis.document, Image: globalThis.Image, url: URL.createObjectURL };
  t.after(() => { globalThis.document = old.document; globalThis.Image = old.Image; URL.createObjectURL = old.url; });
  globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  globalThis.Image = class { width = 640; height = 400; set src(_) { this.onload(); } };
  URL.createObjectURL = () => 'blob:x';

  let waiting = true;
  let nextFrame = null;
  const video = {
    videoWidth: 0, paused: false, srcObject: null, play: async () => {},
    classList: { add: () => { waiting = true; }, remove: () => { waiting = false; } },
    requestVideoFrameCallback: (fn) => { nextFrame = fn; },
  };
  let drawn = 0;
  const canvas = { style: { display: 'none' }, getContext: () => ({ drawImage: () => { drawn++; } }) };
  const told = [];
  let still = null;
  const mux = { closed: false, sendJson: (_ch, m) => told.push([m.t, m.on]), on: (_ev, fn) => { still = fn; } };
  const picture = showPicture({ mux, video, canvas, channels: CH });
  return {
    picture, told, mux,
    still: () => still(1, new Uint8Array(4)),
    /** Time passes; `frames` video frames appear in every half second. */
    pass(ms, frames = 0) {
      for (let i = 0; i < ms / 500; i++) {
        for (let f = 0; f < frames; f++) { video.videoWidth = 640; nextFrame(); }
        t.mock.timers.tick(500);
      }
    },
    get drawn() { return drawn; },
    get sees() { return canvas.style.display === 'block' ? 'stills' : waiting ? 'nothing' : 'video'; },
  };
}

test('a still that arrives after the video was announced does not hide the video for good', (t) => {
  const p = page(t);
  p.still();
  p.picture.videoArrives({}); // announced, but a phone needs seconds for the first frame
  p.still();
  p.pass(2000);
  assert.equal(p.sees, 'stills');
  assert.deepEqual(p.told, [], 'the PC keeps sending stills until the video is there');
  p.pass(1000, 10);
  assert.equal(p.sees, 'video');
  assert.deepEqual(p.told, [['screen:video', true]]);
});

test('one frame is not a video yet', (t) => {
  const p = page(t);
  p.still();
  p.picture.videoArrives({});
  p.pass(500, 1);
  p.pass(5000);
  assert.equal(p.sees, 'stills');
});

test('a video that stops asks for stills, keeps its last picture until one comes, and takes over again', (t) => {
  const p = page(t);
  p.picture.videoArrives({});
  p.pass(1000, 10);
  p.pass(4000);
  assert.deepEqual(p.told.at(-1), ['screen:video', false]);
  assert.equal(p.sees, 'video', 'never blank');
  p.still();
  assert.equal(p.sees, 'stills');
  p.pass(1000, 10);
  assert.equal(p.sees, 'video');
  assert.deepEqual(p.told.at(-1), ['screen:video', true]);
});

test('a slow video of one frame a second on a still screen is not mistaken for a stopped one', (t) => {
  const p = page(t);
  p.picture.videoArrives({});
  p.pass(1000, 10);
  for (let i = 0; i < 10; i++) { p.pass(500, 1); p.pass(500); }
  assert.deepEqual(p.told, [['screen:video', true]]);
});

test('nothing is sent once the session is over', (t) => {
  const p = page(t);
  p.picture.videoArrives({});
  p.mux.closed = true;
  p.pass(3000, 10);
  p.picture.videoLost();
  assert.deepEqual(p.told, []);
});
