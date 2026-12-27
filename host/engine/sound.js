// What this PC plays, for someone who has its screen open. Nothing is recorded while nobody listens.

/** Recording what the whole PC plays only works on Windows so far. */
export const canRecord = typeof process !== 'undefined' && process.platform === 'win32'
  && !!globalThis.navigator?.mediaDevices?.getUserMedia;

/**
 * Records everything the PC plays.
 * @param {() => void} onLost  the recording broke off, or the PC's speakers changed: start a new one
 * @returns {Promise<{ track: MediaStreamTrack, stop: () => void }>}
 */
export async function record(onLost) {
  // Chromium closes this whole window when asked for sound alone, so a tiny picture comes along and is dropped.
  const desktop = { chromeMediaSource: 'desktop' };
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: desktop },
    video: { mandatory: { ...desktop, maxWidth: 64, maxHeight: 64, maxFrameRate: 1 } },
  });
  for (const t of stream.getVideoTracks()) t.stop();
  const [track] = stream.getAudioTracks();
  if (!track) throw new Error('This computer has no sound to send.');
  track.contentHint = 'music'; // otherwise it is treated like a voice in a call
  const stop = () => {
    navigator.mediaDevices.removeEventListener('devicechange', lost);
    track.onended = null;
    track.stop();
  };
  const lost = () => { stop(); onLost(); };
  navigator.mediaDevices.addEventListener('devicechange', lost);
  track.onended = lost;
  return { track, stop };
}

/**
 * Hands over the samples of a track as they come, one Float32Array for each channel.
 * @returns {() => void} stops it
 */
export function listen(track, onSamples) {
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const channels = Array.from({ length: value.numberOfChannels }, (_, planeIndex) => {
        const samples = new Float32Array(value.numberOfFrames);
        value.copyTo(samples, { planeIndex, format: 'f32-planar' });
        return samples;
      });
      const rate = value.sampleRate;
      value.close();
      onSamples(channels, rate);
    }
  })().catch((e) => console.warn('[sound]', e.message));
  return () => { reader.cancel().catch(() => {}); };
}

const PACKET_SECONDS = 0.04;

/**
 * Makes small packets for the way through the server: one channel, half the samples, 16 bits.
 * That is 48 kB a second. Silence isn't sent at all.
 */
export class Packets {
  /** @param {(rate: number, bytes: Uint8Array) => void} send */
  constructor(send) {
    this.send = send;
    this.rest = new Float32Array(3); // the filter looks three samples back and three ahead
    this.at = 3;
    this.out = [];
  }

  add(channels, rate) {
    const n = channels[0].length;
    const all = new Float32Array(this.rest.length + n);
    all.set(this.rest);
    for (const c of channels) for (let i = 0; i < n; i++) all[this.rest.length + i] += c[i] / channels.length;

    let i = this.at;
    for (; i + 3 < all.length; i += 2) {
      // Takes out what half the samples can't hold, which would come back as a false tone.
      const v = (16 * all[i] + 9 * (all[i - 1] + all[i + 1]) - all[i - 3] - all[i + 3]) / 32;
      this.out.push(Math.round(Math.max(-1, Math.min(1, v)) * 32767));
    }
    this.rest = all.slice(i - 3);
    this.at = 3;

    const half = rate / 2;
    const size = Math.round(half * PACKET_SECONDS);
    while (this.out.length >= size) {
      const packet = Int16Array.from(this.out.splice(0, size));
      if (packet.some((v) => v)) this.send(half, new Uint8Array(packet.buffer));
    }
  }
}
