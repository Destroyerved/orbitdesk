// A small desktop drawn on a canvas: windows you can move, a notepad that saves,
// a paint program, a file browser and a system monitor. It takes the same input
// events a real host injects into Windows, and its picture is streamed as JPEG frames.
const W = 1280, H = 720, BAR = 44, TITLE = 32;
const FONT = '"Segoe UI", system-ui, sans-serif';
const MONO = 'Consolas, Menlo, monospace';
const CLICKABLE = 6;

const CODES = {
  Space: '  ', Minus: '-_', Equal: '=+', BracketLeft: '[{', BracketRight: ']}', Backslash: '\\|', Semicolon: ';:',
  Quote: '\'"', Backquote: '`~', Comma: ',<', Period: '.>', Slash: '/?', NumpadAdd: '++', NumpadSubtract: '--',
  NumpadMultiply: '**', NumpadDivide: '//', NumpadDecimal: '..',
};
const DIGITS = ')!@#$%^&*(';

/** Physical key code + shift → character (US layout), or '' for keys that don't type. */
export function keyToText(code, shift) {
  let m;
  if ((m = /^Key([A-Z])$/.exec(code))) return shift ? m[1] : m[1].toLowerCase();
  if ((m = /^Digit(\d)$/.exec(code))) return shift ? DIGITS[m[1]] : m[1];
  if ((m = /^Numpad(\d)$/.exec(code))) return m[1];
  return CODES[code]?.[shift ? 1 : 0] ?? '';
}

const inside = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

// ------------------------------------------------------------------ programs
class Notes {
  constructor(files, path, text = null) {
    this.files = files;
    this.open(path, text);
    this.title = 'Notes';
  }
  open(path, text = null) {
    this.path = path;
    this.name = path.split(this.files.sep).pop();
    try { this.text = text ?? this.files.readText(path); } catch { this.text = ''; }
    this.at = this.text.length;
    this.top = 0;
  }
  save() { try { this.files.write(this.path, this.text); } catch { /* its folder was deleted */ } }
  type(s) { this.text = this.text.slice(0, this.at) + s + this.text.slice(this.at); this.at += s.length; this.save(); }
  key(code) {
    if (code === 'Enter' || code === 'NumpadEnter') this.type('\n');
    else if (code === 'Tab') this.type('  ');
    else if (code === 'Backspace' && this.at) {
      const n = [...this.text.slice(0, this.at)].pop().length;
      this.text = this.text.slice(0, this.at - n) + this.text.slice(this.at);
      this.at -= n; this.save();
    } else if (code === 'Delete') { this.text = this.text.slice(0, this.at) + this.text.slice(this.at + 1); this.save(); }
    else if (code === 'ArrowLeft') this.at = Math.max(0, this.at - 1);
    else if (code === 'ArrowRight') this.at = Math.min(this.text.length, this.at + 1);
    else if (code === 'Home') this.at = this.text.lastIndexOf('\n', this.at - 1) + 1;
    else if (code === 'End') { const e = this.text.indexOf('\n', this.at); this.at = e < 0 ? this.text.length : e; }
    else if (code === 'ArrowUp' || code === 'ArrowDown') {
      const lines = this.text.split('\n');
      let row = this.text.slice(0, this.at).split('\n').length - 1;
      const col = this.at - (this.text.lastIndexOf('\n', this.at - 1) + 1);
      row = Math.min(lines.length - 1, Math.max(0, row + (code === 'ArrowUp' ? -1 : 1)));
      this.at = lines.slice(0, row).reduce((n, l) => n + l.length + 1, 0) + Math.min(col, lines[row].length);
    }
  }
  wheel(dy) { this.top = Math.max(0, this.top - Math.sign(dy) * 2); this.scrolled = true; }
  layout(ctx, w) {
    ctx.font = `17px ${MONO}`;
    const cols = Math.max(8, Math.floor((w - 32) / ctx.measureText('M').width));
    const rows = [];
    let i = 0;
    for (const line of this.text.split('\n')) {
      for (let o = 0; o === 0 || o < line.length; o += cols) rows.push({ s: line.slice(o, o + cols), from: i + o, last: o + cols >= line.length });
      i += line.length + 1;
    }
    return rows;
  }
  down(x, y, r) {
    const row = this.rows?.[this.top + Math.floor((y - 46) / 24)];
    if (!row) { this.at = this.text.length; return; }
    this.at = row.from + Math.min(row.s.length, Math.max(0, Math.round((x - 16) / this.cw)));
  }
  draw(ctx, { w, h }, active) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#6b7278'; ctx.font = `13px ${FONT}`;
    ctx.fillText(`${this.name} · saved as you type`, 16, 22);
    this.rows = this.layout(ctx, w);
    this.cw = ctx.measureText('M').width;
    const fit = Math.max(1, Math.floor((h - 50) / 24));
    let cur = this.rows.findIndex((r) => this.at >= r.from && (this.at < r.from + r.s.length || (r.last && this.at === r.from + r.s.length)));
    if (cur < 0) cur = this.rows.length - 1;
    if (!this.scrolled) this.top = Math.min(Math.max(this.top, cur - fit + 1), cur);
    this.scrolled = false;
    this.top = Math.max(0, Math.min(this.top, this.rows.length - 1));
    ctx.fillStyle = '#2b2a24';
    this.rows.slice(this.top, this.top + fit).forEach((r, i) => ctx.fillText(r.s, 16, 63 + i * 24));
    if (active && cur >= this.top && cur < this.top + fit) {
      ctx.fillStyle = '#17191b';
      ctx.fillRect(16 + (this.at - this.rows[cur].from) * this.cw, 47 + (cur - this.top) * 24, 2, 21);
    }
  }
}

class Paint {
  constructor() {
    this.title = 'Paint';
    this.colors = ['#17191b', '#c8372d', '#e08a1e', '#2e7d4f', '#2b6cb0', '#7a4b2a'];
    this.color = 0;
    // A house, drawn by hand.
    this.strokes = [
      { c: '#17191b', p: [[92, 196], [91, 118], [93, 117], [204, 119], [206, 197], [90, 196]] },
      { c: '#c8372d', p: [[74, 122], [112, 88], [149, 57], [186, 90], [226, 124]] },
      { c: '#7a4b2a', p: [[136, 194], [137, 156], [161, 155], [162, 194]] },
      { c: '#2b6cb0', p: [[106, 136], [122, 135], [123, 150], [106, 151], [106, 135]] },
      { c: '#2e7d4f', p: [[22, 200], [80, 197], [150, 201], [240, 198], [318, 202], [390, 199]] },
      { c: '#e08a1e', p: Array.from({ length: 30 }, (_, i) => [318 + Math.cos(i / 4.4) * 24, 62 + Math.sin(i / 4.4) * 23]) },
    ];
  }
  down(x, y) {
    if (y < 44) {
      const i = Math.floor((x - 12) / 34);
      if (i >= 0 && i < this.colors.length) this.color = i;
      else if (i >= this.colors.length && i < this.colors.length + 2) this.strokes = [];
      return;
    }
    this.stroke = { c: this.colors[this.color], p: [[x, y - 44]] };
    this.strokes.push(this.stroke);
  }
  move(x, y) { if (this.stroke) this.stroke.p.push([x, Math.max(0, y - 44)]); }
  up() { this.stroke = null; }
  draw(ctx, { w, h }) {
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.save(); ctx.translate(0, 44);
    ctx.lineWidth = 6; ctx.lineCap = ctx.lineJoin = 'round';
    for (const s of this.strokes) {
      ctx.strokeStyle = s.c;
      ctx.beginPath(); ctx.moveTo(...s.p[0]);
      for (const p of s.p) ctx.lineTo(...p);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = '#eef2f7'; ctx.fillRect(0, 0, w, 44);
    this.colors.forEach((c, i) => {
      ctx.fillStyle = c; ctx.beginPath(); ctx.arc(27 + i * 34, 22, 11, 0, 7); ctx.fill();
      if (i === this.color) { ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(27 + i * 34, 22, 15, 0, 7); ctx.stroke(); }
    });
    ctx.fillStyle = '#334155'; ctx.font = `15px ${FONT}`;
    ctx.fillText('Clear', 24 + this.colors.length * 34, 27);
  }
}

class Files {
  constructor(files, openText) {
    this.title = 'Files';
    this.files = files;
    this.openText = openText;
    this.path = files.home;
    this.top = 0;
  }
  items() { try { return this.files.list(this.path); } catch { this.path = this.files.home; return this.files.list(this.path); } }
  down(x, y) {
    if (y < 40) { if (x < 80) { this.path = this.files.resolve('..', this.path); this.top = 0; } return; }
    const f = this.items()[this.top + Math.floor((y - 44) / 30)];
    if (!f) return;
    if (f.isDir) { this.path = f.path; this.top = 0; } else if (/\.(txt|md|log|csv|json|sh|yml)$/i.test(f.name)) this.openText(f.path);
  }
  wheel(dy) { this.top = Math.max(0, Math.min(this.items().length - 1, this.top - Math.sign(dy))); }
  draw(ctx, { w, h }) {
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#eceef0'; ctx.fillRect(0, 0, w, 40);
    ctx.fillStyle = '#17191b'; ctx.font = `600 15px ${FONT}`; ctx.fillText('↑ Up', 16, 26);
    ctx.fillStyle = '#475569'; ctx.font = `14px ${FONT}`; ctx.fillText(this.path, 84, 26, w - 96);
    this.items().slice(this.top, this.top + Math.floor((h - 44) / 30)).forEach((f, i) => {
      const y = 44 + i * 30;
      ctx.fillStyle = f.isDir ? '#f59e0b' : '#94a3b8';
      ctx.fillRect(18, y + 8, 18, 14);
      if (f.isDir) ctx.fillRect(18, y + 5, 8, 4);
      ctx.fillStyle = '#1e293b'; ctx.font = `15px ${FONT}`; ctx.fillText(f.name, 46, y + 20, w - 140);
      ctx.fillStyle = '#64748b'; ctx.textAlign = 'right';
      ctx.fillText(f.isDir ? '' : f.size < 1024 ? `${f.size} B` : `${(f.size / 1024).toFixed(1)} KB`, w - 16, y + 20);
      ctx.textAlign = 'left';
    });
  }
}

class Monitor {
  constructor(info) { this.title = 'Monitor'; this.info = info; this.cpu = Array.from({ length: 60 }, (_, i) => 22 + 14 * Math.sin(i / 5) + Math.random() * 8); this.live = true; }
  tick() { this.cpu.push(this.cpu.at(-1) * 0.6 + (this.info().cpu + Math.random() * 14 - 7) * 0.4); this.cpu.shift(); }
  draw(ctx, { w, h }) {
    const i = this.info();
    ctx.fillStyle = '#fbfbfb'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#17191b'; ctx.font = `600 26px ${FONT}`; ctx.fillText(`${Math.max(0, Math.round(this.cpu.at(-1)))}%`, 18, 40);
    ctx.fillStyle = '#5b6268'; ctx.font = `14px ${FONT}`; ctx.fillText('CPU, last minute', 84, 38);
    const g = { x: 18, y: 56, w: w - 36, h: h - 122 };
    ctx.strokeStyle = '#dfe2e5'; ctx.lineWidth = 1;
    for (let k = 0; k <= 4; k++) { ctx.beginPath(); ctx.moveTo(g.x, g.y + (g.h * k) / 4); ctx.lineTo(g.x + g.w, g.y + (g.h * k) / 4); ctx.stroke(); }
    ctx.beginPath();
    this.cpu.forEach((v, k) => ctx.lineTo(g.x + (g.w * k) / 59, g.y + g.h * (1 - Math.min(100, Math.max(0, v)) / 100)));
    ctx.strokeStyle = '#1f6f5c'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.lineTo(g.x + g.w, g.y + g.h); ctx.lineTo(g.x, g.y + g.h); ctx.fillStyle = 'rgba(31,111,92,.15)'; ctx.fill();
    const used = (i.memTotal - i.memFree) / i.memTotal;
    ctx.fillStyle = '#5b6268'; ctx.fillText('Memory', 18, h - 26);
    ctx.fillStyle = '#dfe2e5'; ctx.fillRect(84, h - 38, w - 102, 14);
    ctx.fillStyle = '#1f6f5c'; ctx.fillRect(84, h - 38, (w - 102) * used, 14);
  }
}

// ------------------------------------------------------------------- desktop
export class DemoDesktop {
  constructor({ name, colors, files, info, notes, display = 0 }) {
    this.name = name;
    this.colors = colors;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.mouse = { x: W / 2, y: H / 2 };
    this.held = new Set();
    this.menu = false;
    this.state = 'on';           // on | locked | off (with a message)
    this.clipboard = 'Copied on the remote PC';
    this.dirty = true;
    const win = (app, x, y, w, h) => ({ app, x, y, w, h, shown: true });
    const pad = new Notes(files, notes);
    const second = display > 0;  // Paint and Monitor side by side; the rest wait in the taskbar
    this.windows = [
      second ? win(new Monitor(info), 810, 150, 420, 340) : win(new Monitor(info), 850, 60, 380, 270),
      second ? win(new Paint(), 60, 70, 700, 520) : win(new Paint(), 800, 360, 430, 290),
      win(new Files(files, (p) => { pad.open(p); this.raise(this.windows.find((o) => o.app === pad)); }), 60, 400, 430, 250),
      win(pad, 150, 70, 600, 400),
    ];
    this.apps = [...this.windows].reverse(); // fixed order for the taskbar
    if (second) for (const w of this.windows.slice(2)) w.shown = false;
    files.listeners.add(() => { this.dirty = true; });
    this.timer = setInterval(() => { for (const o of this.windows) o.app.tick?.(); this.dirty = true; }, 1000);
  }

  stop() { clearInterval(this.timer); }
  get active() { return this.windows.findLast((w) => w.shown); }
  raise(w) { w.shown = true; this.windows.splice(this.windows.indexOf(w), 1); this.windows.push(w); }

  /** Same events as host/lib/input.js: m, d, u, w, kd, ku, t, combo. */
  input(ev) {
    this.dirty = true;
    const [t, a, b] = ev;
    if (t === 'm') { this.mouse = { x: a * W, y: b * H }; this.moved(); }
    else if (t === 'd') { if (a === 0) this.pressed(); else if (a === 2) this.menu = !this.menu && this.state === 'on'; }
    else if (t === 'u') { this.drag = null; this.grab?.app.up?.(); this.grab = null; }
    else if (t === 'w') { const w = this.under(); w?.app.wheel?.(a); }
    else if (t === 'kd') this.keyDown(a);
    else if (t === 'ku') this.held.delete(a);
    else if (t === 't') for (const part of String(a).split(/(\n)/)) { if (part === '\n') this.active?.app.key?.('Enter'); else if (part) this.typed(part); }
    else if (t === 'combo') {
      if (a.includes('Delete') && a.length === 3) this.state = 'locked';
      else if (a.includes('Tab')) { const w = this.windows.find((o) => o.shown); if (w) this.raise(w); }
      else if (a.includes('MetaLeft')) this.menu = !this.menu;
      else { a.forEach((code) => this.keyDown(code)); this.held.clear(); }
    }
  }

  typed(s) { if (this.state === 'locked') this.state = 'on'; else if (this.state === 'on') this.active?.app.type?.(s); }

  keyDown(code) {
    this.held.add(code);
    const has = (k) => this.held.has(k + 'Left') || this.held.has(k + 'Right');
    if (this.state === 'locked') { this.state = 'on'; return; }
    if (/^Meta/.test(code)) { this.menu = !this.menu; return; }
    if (code === 'Escape') { this.menu = false; return; }
    if (has('Control') || has('Alt')) {
      if (code === 'KeyV' && has('Control')) this.active?.app.type?.(this.clipboard);
      if (code === 'KeyC' && has('Control') && this.active?.app.text) this.clipboard = this.active.app.text;
      return;
    }
    const ch = keyToText(code, has('Shift'));
    if (ch) this.typed(ch); else this.active?.app.key?.(code);
  }

  under() { return this.windows.findLast((w) => w.shown && inside(w, this.mouse.x, this.mouse.y)); }

  moved() {
    const { x, y } = this.mouse;
    if (this.drag) {
      this.drag.w.x = Math.max(60 - this.drag.w.w, Math.min(W - 60, x - this.drag.dx));
      this.drag.w.y = Math.max(0, Math.min(H - BAR - TITLE, y - this.drag.dy));
    } else if (this.grab) this.grab.app.move?.(x - this.grab.x, y - this.grab.y - TITLE);
  }

  pressed() {
    const { x, y } = this.mouse;
    if (this.state === 'locked') { this.state = 'on'; return; }
    if (this.state !== 'on') return;
    if (this.menu) {
      const i = Math.floor((y - (H - BAR - 14 - this.menuItems.length * 40)) / 40);
      this.menu = false;
      if (x > 10 && x < 230 && this.menuItems[i]) { this.menuItems[i][1](); return; }
    }
    if (y >= H - BAR) {
      if (x < 110) { this.menu = true; return; }
      const w = this.apps[Math.floor((x - 120) / 112)];
      if (w) { if (w.shown && w === this.active) w.shown = false; else this.raise(w); }
      return;
    }
    const w = this.under();
    if (!w) return;
    this.raise(w);
    if (y < w.y + TITLE) {
      if (x > w.x + w.w - 34 - CLICKABLE) w.shown = false;
      else this.drag = { w, dx: x - w.x, dy: y - w.y };
      return;
    }
    this.grab = w;
    w.app.down?.(x - w.x, y - w.y - TITLE, w);
  }

  get menuItems() {
    return [...this.apps.map((w) => [`Open ${w.app.title}`, () => this.raise(w)]), ['Lock screen', () => { this.state = 'locked'; }]];
  }

  draw() {
    const { ctx } = this;
    this.dirty = false;
    ctx.textAlign = 'left';
    this.wallpaper();

    if (this.state !== 'on') {
      ctx.fillStyle = 'rgba(3,7,18,.55)'; ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
      if (this.state === 'locked') {
        ctx.font = `300 92px ${FONT}`; ctx.fillText(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), W / 2, 320);
        ctx.font = `22px ${FONT}`; ctx.fillText(`${this.name} is locked. Click or press a key to unlock.`, W / 2, 380);
      } else { ctx.font = `28px ${FONT}`; ctx.fillText(this.state, W / 2, H / 2); }
      this.pointer();
      return;
    }

    for (const w of this.windows) if (w.shown) this.window(w, w === this.active);
    this.taskbar();
    if (this.menu) {
      const items = this.menuItems;
      const top = H - BAR - 14 - items.length * 40;
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.roundRect(10, top - 6, 220, items.length * 40 + 12, 7); ctx.fill();
      items.forEach(([label], i) => {
        const over = this.mouse.x < 230 && Math.floor((this.mouse.y - top) / 40) === i;
        if (over) { ctx.fillStyle = '#e3e6e8'; ctx.fillRect(14, top + i * 40, 212, 40); }
        ctx.fillStyle = '#17191b'; ctx.font = `16px ${FONT}`; ctx.fillText(label, 28, top + 26 + i * 40);
      });
    }
    this.pointer();
  }

  /** Hills in two flat colours under a flat sky. */
  wallpaper() {
    const { ctx } = this;
    const [sky, far, near] = this.colors;
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    const hill = (color, base, height, stretch, shift) => {
      ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 16) ctx.lineTo(x, base - height * (Math.sin(x / stretch + shift) + 0.4 * Math.sin(x / (stretch * 0.42) + shift * 2)));
      ctx.lineTo(W, H); ctx.fill();
    };
    hill(far, 480, 70, 210, 0.6);
    hill(near, 610, 50, 260, 3.4);
  }

  window(w, active) {
    const { ctx } = this;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.3)'; ctx.shadowBlur = active ? 22 : 8; ctx.shadowOffsetY = 5;
    ctx.fillStyle = active ? '#ffffff' : '#eceef0';
    ctx.beginPath(); ctx.roundRect(w.x, w.y, w.w, w.h, 7); ctx.fill();
    ctx.restore();
    ctx.fillStyle = active ? '#17191b' : '#6b7278'; ctx.font = `600 15px ${FONT}`;
    ctx.fillText(w.app.title, w.x + 14, w.y + 21);
    ctx.font = `17px ${FONT}`; ctx.fillText('✕', w.x + w.w - 27, w.y + 22);
    ctx.save();
    ctx.beginPath(); ctx.roundRect(w.x, w.y + TITLE, w.w, w.h - TITLE, [0, 0, 7, 7]); ctx.clip();
    ctx.translate(w.x, w.y + TITLE);
    w.app.draw(ctx, { w: w.w, h: w.h - TITLE }, active);
    ctx.restore();
  }

  taskbar() {
    const { ctx } = this;
    ctx.fillStyle = '#e9ebed'; ctx.fillRect(0, H - BAR, W, BAR);
    ctx.fillStyle = this.menu ? '#c3c9ce' : '#d7dbde';
    ctx.beginPath(); ctx.roundRect(8, H - BAR + 6, 100, BAR - 12, 7); ctx.fill();
    ctx.fillStyle = '#17191b'; ctx.font = `600 15px ${FONT}`; ctx.fillText('Menu', 38, H - BAR + 27);
    this.apps.forEach((w, i) => {
      const x = 120 + i * 112;
      if (w.shown) { ctx.fillStyle = w === this.active ? '#ffffff' : '#dde0e3'; ctx.beginPath(); ctx.roundRect(x, H - BAR + 6, 106, BAR - 12, 7); ctx.fill(); }
      ctx.fillStyle = '#17191b'; ctx.font = `15px ${FONT}`; ctx.fillText(w.app.title, x + 16, H - BAR + 27);
    });
    ctx.textAlign = 'right'; ctx.fillStyle = '#17191b';
    ctx.fillText(`${this.name}   ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, W - 16, H - BAR + 27);
    ctx.textAlign = 'left';
  }

  pointer() {
    const { ctx } = this;
    ctx.save(); ctx.translate(this.mouse.x, this.mouse.y);
    ctx.beginPath(); [[0, 0], [0, 17], [4, 13.5], [7, 20], [9.8, 18.8], [6.8, 12.6], [12, 12.2]].forEach((p) => ctx.lineTo(...p)); ctx.closePath();
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.3; ctx.stroke();
    ctx.restore();
  }

  /** The current picture as a JPEG, or null when nothing changed. */
  frame(force) {
    if (!this.dirty && !force) return null;
    this.draw();
    // Not toBlob: Chrome runs that when it is idle, up to a second later.
    const base64 = this.canvas.toDataURL('image/jpeg', 0.86).split(',')[1];
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  }
}
