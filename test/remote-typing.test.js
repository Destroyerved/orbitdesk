// Typing in the terminal with a phone's keyboard, which only says that its text changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { change, typeFromPhone } from '../web/remote-typing.js';

const DEL = '\x7f';

/** The parts of a terminal that count here. The field's events pass the element first, as in a page. */
function terminal() {
  const sent = [];
  let handler = () => true;
  const readers = [];
  const field = Object.assign(new EventTarget(), { value: '' });
  const element = new EventTarget();
  const term = {
    textarea: field,
    element,
    attachCustomKeyEventHandler: (fn) => { handler = fn; },
    onData: (fn) => readers.push(fn),
    input: (data) => { sent.push(data); readers.forEach((fn) => fn(data)); },
  };
  typeFromPhone(term);

  /** @returns whether the event got past the element, to xterm */
  const fire = (type) => {
    const e = new Event(type);
    let stopped = false;
    e.stopPropagation = () => { stopped = true; };
    element.dispatchEvent(e);
    if (!stopped) field.dispatchEvent(new Event(type));
    return !stopped;
  };
  return {
    term, field, sent, fire,
    /** @returns whether xterm gets the key */
    key: (keyCode) => handler({ type: 'keydown', keyCode }),
    /** What the keyboard does for one key: say 229, then change the text. */
    tap(value) {
      handler({ type: 'keydown', keyCode: 229 });
      fire('beforeinput');
      field.value = value;
      return fire('input');
    },
  };
}

test('only what is new is sent, after deleting what is gone', () => {
  assert.equal(change('', 'p'), 'p');
  assert.equal(change('pin', 'ping'), 'g');
  assert.equal(change('ping', 'pin'), DEL);
  assert.equal(change('teh', 'the'), `${DEL}${DEL}he`);
  assert.equal(change('same', 'same'), '');
  assert.equal(change('ok 👍', 'ok '), DEL);
  assert.equal(change('👍', '👎'), `${DEL}👎`);
  assert.equal(change('', 'cd /\nls\n'), 'cd /\rls\r');
});

test('letters that arrive in the same instant are sent once each', () => {
  const t = terminal();
  for (const value of ['p', 'pi', 'pin', 'ping']) t.tap(value);
  assert.deepEqual(t.sent, ['p', 'i', 'n', 'g']);
});

test('Backspace and corrected words reach the PC', () => {
  const t = terminal();
  for (const value of ['t', 'te', 'teh', 'the ', 'the', 'th']) t.tap(value);
  assert.equal(t.sent.join(''), `teh${DEL}${DEL}he ${DEL}${DEL}`);
});

test('after Enter, which empties the field, nothing is deleted on the PC', () => {
  const t = terminal();
  t.tap('l');
  t.tap('ls');
  assert.equal(t.key(13), true);
  t.field.value = ''; // xterm does this
  t.tap('p');
  assert.deepEqual(t.sent, ['l', 's', 'p']);
});

test('a keyboard with named keys is left to xterm', () => {
  const t = terminal();
  assert.equal(t.key(65), true);
  t.field.value = 'A';
  assert.equal(t.fire('input'), true);
  assert.deepEqual(t.sent, []);
});

test('a word that is put together first is sent by xterm alone, and typing goes on after it', async () => {
  const t = terminal();
  t.key(229);
  t.fire('compositionstart');
  t.field.value = '你好';
  t.fire('input');
  setTimeout(() => t.term.input(t.field.value)); // xterm's own delay
  t.fire('compositionend');
  t.tap('你好!'); // still before xterm has sent the word, so it's part of it
  await new Promise((r) => setTimeout(r, 5));
  t.tap('你好!a');
  assert.deepEqual(t.sent, ['你好!', 'a']);
});

test('typing goes on after a word that was given up', async () => {
  const t = terminal();
  t.key(229);
  t.fire('compositionstart');
  t.fire('compositionend');
  await new Promise((r) => setTimeout(r, 5));
  t.tap('a');
  assert.deepEqual(t.sent, ['a']);
});
