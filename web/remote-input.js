// Turns touch gestures and on-screen-keyboard typing into the input events the
// host understands. Kept free of page state so it can be tested without a browser.

const MOVE_THRESHOLD = 8;    // px a finger may wander and still count as a tap
const LONG_PRESS_MS = 500;
const SCROLL_SPEED = 3;      // wheel units per px of two-finger drag

/**
 * Touch gestures, the way remote desktop apps on phones work:
 *   tap = click · drag = press and move · hold = right click · two fingers = scroll
 *
 * @param {object} o
 * @param {(ev:Array)=>void} o.send                    input event, or a list of them
 * @param {(x:number,y:number)=>{x:number,y:number}} o.toRemote   client px -> 0..1 on the remote screen
 */
export function createTouchInput({ send, toRemote, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let mode = 'idle';         // idle | pending | drag | scroll | done
  let start = null;
  let lastY = 0;
  let lastX = 0;
  let timer = null;

  const at = (t) => { const p = toRemote(t.clientX, t.clientY); return ['m', p.x, p.y]; };
  const centre = (ts) => ({ x: (ts[0].clientX + ts[1].clientX) / 2, y: (ts[0].clientY + ts[1].clientY) / 2 });
  const stopTimer = () => { clearTimer(timer); timer = null; };

  return {
    start(touches) {
      stopTimer();
      if (touches.length >= 2) {
        if (mode === 'drag') send(['u', 0]);
        mode = 'scroll';
        ({ x: lastX, y: lastY } = centre(touches));
        return;
      }
      mode = 'pending';
      start = { clientX: touches[0].clientX, clientY: touches[0].clientY };
      timer = setTimer(() => {
        if (mode !== 'pending') return;
        mode = 'done';
        send([at(start), ['d', 2], ['u', 2]]);
      }, LONG_PRESS_MS);
    },

    move(touches) {
      if (mode === 'scroll') {
        if (touches.length < 2) return;
        const c = centre(touches);
        const dy = Math.round((c.y - lastY) * SCROLL_SPEED);
        const dx = Math.round((lastX - c.x) * SCROLL_SPEED);
        if (!dx && !dy) return;
        lastX = c.x; lastY = c.y;
        send(['w', dy, dx]);
        return;
      }
      const t = touches[0];
      if (mode === 'pending') {
        if (Math.hypot(t.clientX - start.clientX, t.clientY - start.clientY) < MOVE_THRESHOLD) return;
        stopTimer();
        mode = 'drag';
        send([at(start), ['d', 0], at(t)]);
        return;
      }
      if (mode === 'drag') send(at(t));
    },

    /** @param remaining fingers still down  @param lifted the finger that just left */
    end(remaining, lifted) {
      stopTimer();
      if (mode === 'pending') send([at(lifted || start), ['d', 0], ['u', 0]]);
      else if (mode === 'drag') send(lifted ? [at(lifted), ['u', 0]] : ['u', 0]);
      // After a scroll, a finger that is still down must not start clicking.
      mode = remaining ? 'done' : 'idle';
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
