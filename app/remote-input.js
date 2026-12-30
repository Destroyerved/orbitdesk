// Turns touch gestures and on-screen-keyboard typing into the input events the
// host understands. Kept free of page state so it can be tested without a browser.

const MOVE_THRESHOLD = 8;    // px a finger may wander and still count as a tap
const LONG_PRESS_MS = 500;
const SCROLL_SPEED = 3;      // wheel units per px of two-finger drag
const TWICE_MS = 400;        // a second tap this soon...
const TWICE_NEAR = 28;       // ...and this close, in px, lands on the same spot, so it counts as a double click

/**
 * Touch gestures, the way remote desktop apps on phones work:
 *   tap = click · hold = right click · two fingers = scroll · pinch = zoom
 *   one finger = drag, or while zoomed in = move the picture; hold first to drag then
 *
 * @param {object} o
 * @param {(ev:Array)=>void} o.send                    input event, or a list of them
 * @param {(x:number,y:number)=>{x:number,y:number}} o.toRemote   client px -> 0..1 on the remote screen
 * @param {{ zoomed:boolean, pan:Function, pinch:Function }} [o.zoom]  pinch gets client px and a factor
 * @param {(at:{clientX:number,clientY:number}|null)=>void} [o.onHold]  a finger was held long enough, and null once it lifts or moves
 */
export function createTouchInput({ send, toRemote, zoom = null, onHold = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  let mode = 'idle';         // idle | pending | held | drag | pan | two | scroll | pinch | done
  let start = null;
  let last = null;           // where the finger, or the middle of two, was before
  let apart = 0;             // how far apart two fingers were before
  let timer = null;
  let tapped = null;         // the last tap: { clientX, clientY, time }

  const point = (t) => ({ clientX: t.clientX, clientY: t.clientY });
  const at = (t) => { const p = toRemote(t.clientX, t.clientY); return ['m', p.x, p.y]; };
  const centre = (ts) => ({ clientX: (ts[0].clientX + ts[1].clientX) / 2, clientY: (ts[0].clientY + ts[1].clientY) / 2 });
  const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  const stopTimer = () => { clearTimer(timer); timer = null; };

  function two(touches) {
    const c = centre(touches);
    const d = distance(touches[0], touches[1]);
    if (mode === 'two') { // which of the two is it? The one that has moved more.
      const moved = distance(c, last);
      const spread = Math.abs(d - apart);
      if (zoom && spread > 12 && spread > moved) mode = 'pinch';
      else if (moved > 10 || (!zoom && moved > 0)) mode = 'scroll';
      else return;
    }
    if (mode === 'pinch') {
      zoom.pan(c.clientX - last.clientX, c.clientY - last.clientY);
      zoom.pinch(c.clientX, c.clientY, d / Math.max(apart, 1));
      last = c;
      apart = d;
      return;
    }
    const dy = Math.round((c.clientY - last.clientY) * SCROLL_SPEED);
    const dx = Math.round((last.clientX - c.clientX) * SCROLL_SPEED);
    if (!dx && !dy) return;
    last = c;
    send(['w', dy, dx]);
  }

  return {
    start(touches) {
      stopTimer();
      if (touches.length >= 2) {
        if (mode === 'drag') send(['u', 0]);
        if (mode === 'held') onHold(null);
        mode = 'two';
        last = centre(touches);
        apart = distance(touches[0], touches[1]);
        return;
      }
      mode = 'pending';
      start = last = point(touches[0]);
      timer = setTimer(() => {
        if (mode !== 'pending') return;
        mode = 'held';
        onHold(start);
      }, LONG_PRESS_MS);
    },

    move(touches) {
      if (mode === 'two' || mode === 'pinch' || mode === 'scroll') {
        if (touches.length >= 2) two(touches);
        return;
      }
      const t = touches[0];
      if (mode === 'pending' || mode === 'held') {
        if (distance(t, start) < MOVE_THRESHOLD) return;
        stopTimer();
        if (mode === 'held') onHold(null);
        mode = mode === 'pending' && zoom?.zoomed ? 'pan' : 'drag';
        if (mode === 'drag') { send([at(start), ['d', 0], at(t)]); return; }
      }
      if (mode === 'pan') { zoom.pan(t.clientX - last.clientX, t.clientY - last.clientY); last = point(t); }
      if (mode === 'drag') send(at(t));
    },

    /** @param remaining fingers still down  @param lifted the finger that just left */
    end(remaining, lifted) {
      stopTimer();
      if (mode === 'pending') {
        let where = point(lifted || start);
        if (tapped && now() - tapped.time < TWICE_MS && distance(tapped, where) < TWICE_NEAR) where = tapped;
        tapped = { ...where, time: now() };
        send([at(where), ['d', 0], ['u', 0]]);
      } else if (mode === 'held') {
        onHold(null);
        send([at(start), ['d', 2], ['u', 2]]);
      } else if (mode === 'drag') send(lifted ? [at(lifted), ['u', 0]] : ['u', 0]);
      // After two fingers, one that is still down must not start clicking.
      mode = remaining ? 'done' : 'idle';
    },

    /** The phone took the touch away, such as for a call. Nothing gets clicked. */
    cancel() {
      stopTimer();
      if (mode === 'drag') send(['u', 0]);
      if (mode === 'held') onHold(null);
      mode = 'idle';
    },
  };
}

/** Ctrl and Alt on a phone: pressed once, they count for the next thing that is typed. */
export function heldKeys(onChange = () => {}) {
  const held = new Set();
  return {
    get any() { return held.size > 0; },
    toggle(code) { if (!held.delete(code)) held.add(code); onChange(held); },
    clear() { if (held.size) { held.clear(); onChange(held); } },
    /** Events for a key, with whatever is held. */
    press(code) {
      if (!held.size) return [['kd', code], ['ku', code]];
      const all = [...held, code];
      this.clear();
      return [['combo', all]];
    },
    /** What was typed, with whatever is held: "c" with Ctrl is Ctrl+C. */
    apply(events) {
      if (!held.size) return events;
      const typed = events.find((e) => e[0] === 't')?.[1]?.at(-1) ?? '';
      const code = /[a-z]/i.test(typed) ? `Key${typed.toUpperCase()}` : /\d/.test(typed) ? `Digit${typed}` : typed === ' ' ? 'Space' : null;
      if (code) return this.press(code);
      if (!typed && events.length) return this.press(events[0][1]); // Backspace
      this.clear();
      return events;
    },
  };
}

/**
 * On-screen keyboards rewrite whole words (autocorrect, swipe typing), so key
 * events are unreliable. Compare the text box before and after instead.
 * @returns {Array} input events: backspaces for what went away, text for what was added
 */
export function textEdits(before, after) {
  const a = [...before];
  const b = [...after];
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  const events = [];
  for (let i = same; i < a.length; i++) events.push(['kd', 'Backspace'], ['ku', 'Backspace']);
  if (b.length > same) events.push(['t', b.slice(same).join('')]);
  return events;
}
