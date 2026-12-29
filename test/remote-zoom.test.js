// How the remote picture is placed on a phone's screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createZoom } from '../web/remote-zoom.js';

function phone(width, height, picture = [1920, 1080]) {
  let at = null;
  const zoom = createZoom((p) => { at = p; });
  zoom.picture(...picture);
  zoom.resize(width, height);
  return {
    zoom,
    /** Where the picture is now, rounded: left, top, width, height. */
    get box() { return [at.x, at.y, at.width * at.zoom, at.height * at.zoom].map((n) => Math.round(n) + 0); },
    /** Which point of the picture (0..1) is under a point of the screen. */
    under: (x, y) => [(x - at.x) / (at.width * at.zoom), (y - at.y) / (at.height * at.zoom)],
  };
}
const near = (a, b, text) => a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) < 0.005, `${text || ''} ${a} is not ${b}`));

test('at first the whole picture is in the middle', () => {
  assert.deepEqual(phone(384, 700).box, [0, 242, 384, 216]);
  assert.deepEqual(phone(800, 360).box, [80, 0, 640, 360]);
  assert.equal(phone(384, 700).zoom.zoomed, false);
});

test('a pinch keeps the point between the fingers where it is', () => {
  const p = phone(384, 700);
  p.zoom.pinch(192, 350, 4);
  const before = p.under(100, 300);
  p.zoom.pinch(100, 300, 1.5);
  near(p.under(100, 300), before);
  assert.equal(p.zoom.zoomed, true);
});

test('the picture never leaves a gap that it could fill, and never gets smaller than all of it', () => {
  const p = phone(384, 700);
  p.zoom.pinch(192, 350, 4);
  p.zoom.pan(9999, 9999);
  assert.deepEqual(p.box, [0, 0, 1536, 864]);
  p.zoom.pan(-9999, -9999);
  assert.deepEqual(p.box, [384 - 1536, 700 - 864, 1536, 864]);
  p.zoom.pinch(0, 0, 0.001);
  assert.deepEqual(p.box, [0, 242, 384, 216]);
  p.zoom.pinch(0, 0, 1000);
  assert.ok(p.box[2] <= 1920 * 1.5 + 1, 'and not endlessly large');
});

test('the button fills the screen around the last click, and goes back', () => {
  const p = phone(384, 700);
  p.zoom.toggle({ x: 0.5, y: 0.5 });
  assert.equal(p.box[3], 700);
  near(p.under(192, 350), [0.5, 0.5]);
  p.zoom.toggle();
  assert.deepEqual(p.box, [0, 242, 384, 216]);
  p.zoom.toggle({ x: 0.98, y: 0.5 });
  assert.equal(p.box[0] + p.box[2], 384, 'at the edge it stays in the picture');
  const sideways = phone(800, 360);
  sideways.zoom.toggle();
  assert.equal(sideways.zoom.zoom, 2);
});

test('turning the phone fits the picture again and keeps what was in the middle', () => {
  const p = phone(384, 700);
  p.zoom.resize(800, 360);
  assert.deepEqual(p.box, [80, 0, 640, 360]);
  p.zoom.toggle({ x: 0.4, y: 0.6 });
  p.zoom.resize(384, 700);
  near(p.under(192, 350), [0.4, 0.5]);
});

test("sideways, the picture keeps a readable size while the phone's keyboard is open", () => {
  const p = phone(800, 360);
  p.zoom.resize(800, 130, true);
  assert.deepEqual(p.box.slice(2), [640, 360], 'as large as before, so only a part is in view');
  assert.equal(p.zoom.zoomed, true);
  p.zoom.show({ x: 0.5, y: 0.95 });
  const y = p.box[1] + 0.95 * 360;
  assert.ok(y > 0 && y < 130, 'and that is where someone types');
  p.zoom.resize(800, 360, false);
  assert.deepEqual(p.box, [80, 0, 640, 360]);

  const turned = phone(384, 700);
  turned.zoom.resize(800, 130, true); // turned with the keyboard open
  assert.ok(turned.box[3] > 300);
});

test('another display starts with all of it, sharper pictures of the same one change nothing', () => {
  const p = phone(384, 700);
  p.zoom.toggle();
  const before = p.box;
  p.zoom.picture(1280, 720);
  assert.deepEqual(p.box, before);
  p.zoom.picture(1080, 1920);
  assert.equal(p.zoom.zoomed, false);
  assert.equal(p.box[3], 384 / 1080 * 1920 > 700 ? 700 : Math.round(384 / 1080 * 1920));
});
