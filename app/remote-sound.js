// Plays the sound of the remote PC, whichever way it arrives.

const LEAD = 0.25; // seconds kept in hand, so that short delays on the way can't be heard
const MOST = 1;    // further behind the PC than this, it skips ahead

/**
 * With a direct connection the sound comes with the video, as a track. Otherwise it comes in small
 * packets of samples through the server. The picture decides which of the two is played (`direct`).
 *
 * Browsers only play sound after a press, so `start` has to be called from one.
 *
 * `here` means that the server runs on this very computer. The PC uses it to notice that it would record itself.
 */
export function createSound({ mux, channels: CH, here = false, onChange = () => {}, Context = globalThis.AudioContext || globalThis.webkitAudioContext }) {
  let ctx = null;
  let playing = false;
  let isDirect = false;
  let stream = null;    // the sound that comes with the video
  let keeper = null;    // Chromium only lets a track through when some element has it
  let node = null;
  let next = 0;         // when the next packet is due
  let skipping = false;

  const wake = () => ctx?.resume().catch(() => {});

  const route = () => {
    node?.disconnect();
    node = null;
    if (!playing || !isDirect || !stream) return;
    node = ctx.createMediaStreamSource(stream);
    node.connect(ctx.destination);
  };

  const set = (on) => {
    if (on === playing) return;
    playing = on;
    next = 0;
    skipping = false;
    route();
    if (!on) ctx?.suspend().catch(() => {});
    onChange(on);
  };

  mux.on('bin:' + CH.SOUND, (rate, bytes) => {
    if (!playing || isDirect || bytes.length < 2) return;
    const now = ctx.currentTime;
    if (next < now) next = now + LEAD; // the first one, or it ran dry
    const ahead = next - now;
    if (ahead > MOST) skipping = true;
    if (skipping && ahead > LEAD) return;
    skipping = false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const buffer = ctx.createBuffer(1, bytes.length >> 1, rate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(next);
    next += buffer.duration;
  });

  mux.on('json:' + CH.CTRL, (m) => { if (m.t === 'sound:off') set(false); }); // the PC ended it

  return {
    get on() { return playing; },

    async start() {
      if (globalThis.navigator?.audioSession) navigator.audioSession.type = 'playback'; // an iPhone on silent would play nothing
      if (!ctx) {
        ctx = new Context();
        ctx.onstatechange = () => { if (playing && ctx.state !== 'running') wake(); }; // a phone call pauses it
      }
      wake(); // right away, while the press still counts
      try {
        await mux.request(CH.CTRL, { t: 'sound', on: true, here });
      } catch (err) {
        ctx?.suspend().catch(() => {});
        throw err;
      }
      if (!mux.closed) set(true);
    },

    stop() {
      if (!playing) return;
      set(false);
      if (!mux.closed) mux.sendJson(CH.CTRL, { t: 'sound', on: false });
    },

    arrives(track) {
      stream = new MediaStream([track]);
      keeper = new Audio();
      keeper.muted = true;
      keeper.srcObject = stream;
      keeper.play().catch(() => {});
      route();
    },

    direct(on) { isDirect = on; next = 0; route(); },

    close() {
      set(false);
      if (keeper) keeper.srcObject = null;
      ctx?.close().catch(() => {});
      ctx = null;
    },
  };
}
