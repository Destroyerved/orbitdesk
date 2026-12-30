// Typing in the terminal with a phone's keyboard.
//
// Such a keyboard doesn't say which key was pressed. It reports key 229 and changes the text in
// the hidden field that xterm types into. xterm looks at that text a moment later, once for each
// key, so letters that arrive together were sent more than once. Here every change is sent as it
// happens. Words that a keyboard puts together first, as for Chinese, are still up to xterm.

import { textEdits } from './remote-input.js';

const UNNAMED = 229;
const DELETE = '\x7f';

/** What to type so that a line that ends with `before` ends with `after` instead. */
export const change = (before, after) => textEdits(before, after)
  .map(([kind, text]) => (kind === 't' ? text.replace(/\n/g, '\r') : kind === 'kd' ? DELETE : ''))
  .join('');

/** Call it once, after term.open(). */
export function typeFromPhone(term) {
  const field = term.textarea;
  let unnamed = false; // the last key was one without a name
  let composing = false; // a word is being put together, or xterm is about to send it
  let ended = false;
  let before = '';

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true;
    unnamed = e.keyCode === UNNAMED;
    before = field.value;
    return !unnamed;
  });

  // The element around the field hears of everything before xterm does.
  const listen = (type, fn) => term.element.addEventListener(type, fn, true);
  listen('beforeinput', () => { before = field.value; });
  listen('input', (e) => {
    if (!unnamed) return;
    e.stopPropagation();
    if (composing) return;
    const data = change(before, field.value);
    before = field.value;
    if (data) term.input(data);
  });

  listen('compositionstart', () => { composing = true; ended = false; });
  // xterm sends the word in a moment, with whatever was typed until then.
  field.addEventListener('compositionend', () => {
    ended = true;
    setTimeout(() => { if (ended) composing = false; });
  });
  term.onData(() => { if (ended) composing = false; });
}
