// Drawing on a terminal: colours, text widths, boxes and the logo.
import { stripVTControlCharacters } from 'node:util';

const TAPE = [255, 214, 10];
const INK = [23, 25, 27];

/** Text styles for a terminal with this many bits of colour (1 means none). */
export function styles(depth) {
  const wrap = (on, off) => (depth > 1 ? (s) => `\x1b[${on}m${s}\x1b[${off}m` : (s) => String(s));
  const cube = ([r, g, b]) => 16 + 36 * Math.round(r / 51) + 6 * Math.round(g / 51) + Math.round(b / 51);
  const colour = (rgb, ground) => {
    if (depth >= 24) return `${ground ? 48 : 38};2;${rgb.join(';')}`;
    if (depth >= 8) return `${ground ? 48 : 38};5;${cube(rgb)}`;
    return rgb[0] > 128 ? (ground ? '103' : '93') : (ground ? '40' : '30');
  };
  const tape = wrap(`1;${colour(INK)};${colour(TAPE, true)}`, '22;39;49');
  return {
    depth, colour,
    bold: wrap(1, 22), dim: depth >= 8 ? wrap(90, 39) : wrap(2, 22),
    good: wrap(32, 39), bad: wrap(31, 39), underline: wrap(4, 24),
    /** Yellow label tape: a computer's name, as in the other OrbitDesk apps. */
    tape: (s) => (depth > 1 ? tape(` ${s} `) : `[${s}]`),
  };
}

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u;
const NONE = /[\p{Mn}\p{Me}\u200b-\u200d\ufe00-\ufe0f]/u;
const charWidth = (c) => (NONE.test(c) ? 0 : WIDE.test(c) ? 2 : 1);
/** How many columns a text takes up. */
export const width = (s) => { let n = 0; for (const c of stripVTControlCharacters(s)) n += charWidth(c); return n; };

/** Shortens plain text to a number of columns. */
export function cut(s, max) {
  if (width(s) <= max) return s;
  let out = '';
  let n = 1;
  for (const c of s) { n += charWidth(c); if (n > max) break; out += c; }
  return max > 0 ? `${out}…` : '';
}
/** The end of a plain text, for a box that scrolls while someone types. */
export function tail(s, max) {
  const chars = [...s];
  let n = 0;
  let i = chars.length;
  while (i > 0 && n + charWidth(chars[i - 1]) <= max) n += charWidth(chars[--i]);
  return chars.slice(i).join('');
}
export const pad = (s, to) => s + ' '.repeat(Math.max(0, to - width(s)));

export function wrapText(s, max) {
  const lines = [];
  for (const part of s.split('\n')) {
    let line = /^\s*/.exec(part)[0];
    let empty = true;
    for (const word of part.trim().split(/\s+/)) {
      if (!empty && width(line) + 1 + width(word) > max) { lines.push(line); line = ''; empty = true; }
      line += (empty ? '' : ' ') + cut(word, max);
      empty = false;
    }
    lines.push(line);
  }
  return lines;
}

/** A box with a title in its upper edge. */
export function box(st, cols, title, rows) {
  const inner = cols - 4;
  const head = title ? `─ ${title} ` : '';
  return [
    st.dim(`╭${head}${'─'.repeat(Math.max(0, cols - 2 - width(head)))}╮`),
    ...rows.map((r) => `${st.dim('│')} ${pad(r, inner)} ${st.dim('│')}`),
    st.dim(`╰${'─'.repeat(cols - 2)}╯`),
  ];
}

// The app's mark, an O standing on a desk, drawn pixel by pixel: the big icon scaled down
// to this size is a blur. Y is tape, K is ink.
const MARK = [
  ' YYYYYYYYYYYY ',
  'YYYYYYYYYYYYYY',
  'YYYYYKKKKYYYYY',
  'YYYYKKKKKKYYYY',
  'YYYKKYYYYKKYYY',
  'YYYKKYYYYKKYYY',
  'YYYKKYYYYKKYYY',
  'YYYKKYYYYKKYYY',
  'YYYYKKKKKKYYYY',
  'YYYYYKKKKYYYYY',
  'YYKKKKKKKKKKYY',
  'YYKKKKKKKKKKYY',
  'YYYYYYYYYYYYYY',
  ' YYYYYYYYYYYY ',
];

/** The mark as lines of text, two pixels to a character. */
export function logo(st) {
  if (st.depth === 1) return ['  .---.  ', ' (     ) ', "  '---'  ", ' ======= '];
  const pixel = { Y: TAPE, K: INK };
  const lines = [];
  for (let y = 0; y < MARK.length; y += 2) {
    let line = '';
    for (let x = 0; x < MARK[y].length; x++) {
      const [up, down] = [pixel[MARK[y][x]], pixel[MARK[y + 1][x]]];
      if (up && up === down) line += `\x1b[${st.colour(up, true)}m `; // a plain cell has no seams
      else if (up && down) line += `\x1b[${st.colour(up)};${st.colour(down, true)}m▀`;
      else line += up ? `\x1b[49;${st.colour(up)}m▀` : `\x1b[49;${st.colour(down)}m▄`;
    }
    lines.push(`${line}\x1b[39;49m`);
  }
  return lines;
}

/** Owns the window while the app runs and gives it back as it was. Only changed lines are sent. */
/** Undoes what a remote shell, or a program in it, may have switched on in this terminal. */
export const RESET = '\x1b[?9001l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1004l\x1b[?1006l\x1b[?2004l\x1b[?1l\x1b>\x1b[?25h\x1b[0m';

/**
 * Shows a remote shell's output, except for one request. Windows shells ask the terminal to send
 * every key in a format of Windows' own (mode 9001). They work without it, and with it Ctrl+]
 * can't be recognised any more.
 */
export function shellOutput(out) {
  const REQUEST = '\x1b[?9001';
  let held = ''; // the start of what may be the request, when a chunk ends in the middle of it
  return (chunk) => {
    let s = (held + Buffer.from(chunk).toString('latin1')).replace(/\x1b\[\?9001[hl]/g, '');
    let n = Math.min(REQUEST.length, s.length);
    while (n && !s.endsWith(REQUEST.slice(0, n))) n--;
    held = n ? s.slice(-n) : '';
    if (n) s = s.slice(0, -n);
    if (s) out.write(Buffer.from(s, 'latin1'));
  };
}

export class Screen {
  constructor(out) { this.out = out; this.shown = []; this.on = false; }

  get size() { return { cols: Math.max(24, this.out.columns || 80), rows: Math.max(8, this.out.rows || 24) }; }

  enter(title) {
    if (this.on) return;
    this.on = true;
    this.shown = [];
    this.out.write(`\x1b[?1049h\x1b[?25l\x1b[2J\x1b]0;${title}\x07`);
  }

  leave() {
    if (!this.on) return;
    this.on = false;
    this.out.write('\x1b[0m\x1b[?25h\x1b[?1049l\x1b]0;\x07');
  }

  clear() { this.shown = []; if (this.on) this.out.write('\x1b[2J'); }

  /** @param {{ lines:string[], cursor:[number,number]|null }} frame */
  paint({ lines, cursor }) {
    if (!this.on) return;
    const { cols, rows } = this.size;
    let s = '\x1b[?2026h\x1b[?25l'; // shown at once by terminals that can
    for (let i = 0; i < rows; i++) {
      const line = lines[i] ?? '';
      // After a line as wide as the window, clearing the rest would erase its last character.
      if (this.shown[i] !== line) s += `\x1b[${i + 1};1H\x1b[0m${line}\x1b[0m${width(line) < cols ? '\x1b[K' : ''}`;
      this.shown[i] = line;
    }
    if (cursor) s += `\x1b[${cursor[0] + 1};${cursor[1] + 1}H\x1b[?25h`;
    this.out.write(`${s}\x1b[?2026l`);
  }
}
