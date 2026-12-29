import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTouchInput, heldKeys, textEdits } from '../web/remote-input.js';

const finger = (clientX, clientY) => ({ clientX, clientY });

function setup(zoomed) {
  const sent = [];
  const zoomedBy = [];
  const held = [];
  let fire = null;
  let time = 0;
  const touch = createTouchInput({
    send: (ev) => sent.push(ev),
    toRemote: (x, y) => ({ x: x / 100, y: y / 100 }),
    setTimer: (fn) => { fire = fn; return 1; },
    clearTimer: () => { fire = null; },
    now: () => time,
    onHold: (at) => held.push(at && at.clientX),
    zoom: zoomed === undefined ? null : { zoomed, pan: (x, y) => zoomedBy.push(['pan', x, y]), pinch: (x, y, by) => zoomedBy.push(['pinch', x, y, by]) },
  });
  return { sent, touch, zoomedBy, held, hold: () => fire?.(), later: (ms) => { time += ms; } };
}

test('a tap is exactly one left click', () => {
  const { sent, touch } = setup();
  touch.start([finger(50, 20)]);
  touch.move([finger(52, 21)]); // a wobble, not a drag
  touch.end(0, finger(52, 21));
  assert.deepEqual(sent, [[['m', 0.52, 0.21], ['d', 0], ['u', 0]]]);
});

test('dragging presses where the finger went down and releases where it lifts', () => {
  const { sent, touch } = setup();
  touch.start([finger(10, 10)]);
  touch.move([finger(40, 10)]);
  touch.move([finger(60, 10)]);
  touch.end(0, finger(60, 10));
  assert.deepEqual(sent, [
    [['m', 0.1, 0.1], ['d', 0], ['m', 0.4, 0.1]],
    ['m', 0.6, 0.1],
    [['m', 0.6, 0.1], ['u', 0]],
  ]);
});

test('holding still is a right click, and lifting afterwards adds nothing', () => {
  const { sent, touch, hold } = setup();
  touch.start([finger(30, 30)]);
  hold();
  touch.end(0, finger(30, 30));
  assert.deepEqual(sent, [[['m', 0.3, 0.3], ['d', 2], ['u', 2]]]);
});

test('two fingers scroll and never click, even when one lifts first', () => {
  const { sent, touch } = setup();
  touch.start([finger(10, 50)]);
  touch.start([finger(10, 50), finger(30, 50)]);
  touch.move([finger(10, 60), finger(30, 60)]);
  touch.end(1, finger(10, 60));
  touch.move([finger(30, 90)]);
  touch.end(0, finger(30, 90));
  assert.deepEqual(sent, [['w', 30, 0]]);
});

test('a second finger during a drag lets go of the button first', () => {
  const { sent, touch } = setup();
  touch.start([finger(10, 10)]);
  touch.move([finger(40, 10)]);
  touch.start([finger(40, 10), finger(60, 10)]);
  assert.deepEqual(sent.at(-1), ['u', 0]);
});

test('two quick taps land on the same spot, so they count as a double click', () => {
  const { sent, touch, later } = setup();
  const tap = (x) => { touch.start([finger(x, 20)]); touch.end(0, finger(x, 20)); };
  tap(50);
  later(200);
  tap(62);
  later(1000);
  tap(60);
  assert.deepEqual(sent.map(([m]) => m[1]), [0.5, 0.5, 0.6]);
});

test('two fingers that move apart zoom around the middle, and scroll nothing', () => {
  const { sent, touch, zoomedBy } = setup(false);
  touch.start([finger(40, 50), finger(60, 50)]);
  touch.move([finger(38, 50), finger(62, 50)]); // not sure yet
  assert.deepEqual(zoomedBy, []);
  touch.move([finger(20, 50), finger(80, 50)]);
  touch.move([finger(10, 50), finger(110, 50)]);
  touch.end(1, finger(10, 50));
  touch.end(0, finger(110, 50));
  assert.deepEqual(zoomedBy, [['pan', 0, 0], ['pinch', 50, 50, 3], ['pan', 10, 0], ['pinch', 60, 50, 100 / 60]]);
  assert.deepEqual(sent, []);
});

test('two fingers that move together scroll, also when they could zoom', () => {
  const { sent, touch, zoomedBy } = setup(true);
  touch.start([finger(40, 50), finger(60, 50)]);
  touch.move([finger(40, 70), finger(61, 70)]);
  touch.end(0, finger(40, 70));
  assert.deepEqual(sent, [['w', 60, -1]]);
  assert.deepEqual(zoomedBy, []);
});

test('zoomed in, one finger moves the picture, and drags on the PC after a hold', () => {
  const { sent, touch, zoomedBy, held, hold } = setup(true);
  touch.start([finger(10, 10)]);
  touch.move([finger(30, 10)]);
  touch.move([finger(35, 12)]);
  touch.end(0, finger(35, 12));
  assert.deepEqual(zoomedBy, [['pan', 20, 0], ['pan', 5, 2]]);
  assert.deepEqual(sent, []);

  touch.start([finger(10, 10)]);
  hold();
  touch.move([finger(40, 10)]);
  touch.end(0, finger(40, 10));
  assert.deepEqual(sent, [[['m', 0.1, 0.1], ['d', 0], ['m', 0.4, 0.1]], [['m', 0.4, 0.1], ['u', 0]]]);
  assert.deepEqual(held, [10, null], 'the ring appears, and goes again');
});

test('a touch that the phone takes away clicks nothing', () => {
  const { sent, touch, hold, held } = setup();
  touch.start([finger(10, 10)]);
  touch.cancel();
  touch.start([finger(10, 10)]);
  hold();
  touch.cancel();
  assert.deepEqual(sent, []);
  assert.deepEqual(held, [10, null]);
});

test('Ctrl and Alt count for the next key, and then no more', () => {
  const shown = [];
  const keys = heldKeys((h) => shown.push([...h]));
  assert.deepEqual(keys.apply([['t', 'c']]), [['t', 'c']]);
  keys.toggle('ControlLeft');
  assert.deepEqual(keys.apply([['t', 'c']]), [['combo', ['ControlLeft', 'KeyC']]]);
  assert.deepEqual(keys.apply([['t', 'c']]), [['t', 'c']]);
  keys.toggle('ControlLeft');
  keys.toggle('AltLeft');
  assert.deepEqual(keys.press('Delete'), [['combo', ['ControlLeft', 'AltLeft', 'Delete']]]);
  keys.toggle('AltLeft');
  keys.toggle('AltLeft');
  assert.deepEqual(keys.press('Tab'), [['kd', 'Tab'], ['ku', 'Tab']]);
  keys.toggle('ControlLeft');
  assert.deepEqual(keys.apply([['kd', 'Backspace'], ['ku', 'Backspace']]), [['combo', ['ControlLeft', 'Backspace']]]);
  assert.deepEqual(shown.at(-1), []);
});

test('typing becomes text, and corrections become backspaces plus text', () => {
  const back = [['kd', 'Backspace'], ['ku', 'Backspace']];
  assert.deepEqual(textEdits('', 'a'), [['t', 'a']]);
  assert.deepEqual(textEdits('ab', 'a'), back);
  assert.deepEqual(textEdits('teh', 'the'), [...back, ...back, ['t', 'he']]);
  assert.deepEqual(textEdits('hi', 'hi\n'), [['t', '\n']]);
  assert.deepEqual(textEdits('same', 'same'), []);
  assert.deepEqual(textEdits('ok ', 'ok 👍'), [['t', '👍']]); // one character, not two halves
});
