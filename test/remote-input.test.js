import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTouchInput, textEdits } from '../web/remote-input.js';

const finger = (clientX, clientY) => ({ clientX, clientY });

function setup() {
  const sent = [];
  let fire = null;
  const touch = createTouchInput({
    send: (ev) => sent.push(ev),
    toRemote: (x, y) => ({ x: x / 100, y: y / 100 }),
    setTimer: (fn) => { fire = fn; return 1; },
    clearTimer: () => { fire = null; },
  });
  return { sent, touch, hold: () => fire?.() };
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

test('typing becomes text, and corrections become backspaces plus text', () => {
  const back = [['kd', 'Backspace'], ['ku', 'Backspace']];
  assert.deepEqual(textEdits('', 'a'), [['t', 'a']]);
  assert.deepEqual(textEdits('ab', 'a'), back);
  assert.deepEqual(textEdits('teh', 'the'), [...back, ...back, ['t', 'he']]);
  assert.deepEqual(textEdits('hi', 'hi\n'), [['t', '\n']]);
  assert.deepEqual(textEdits('same', 'same'), []);
  assert.deepEqual(textEdits('ok ', 'ok 👍'), [['t', '👍']]); // one character, not two halves
});
