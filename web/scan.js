// Reads the QR code that OrbitDesk shows on a PC, with the camera of the phone.
// Every picture is looked at here on the phone, and none is kept.
import { serverAddress } from './lib/protocol/client.js';

const SIZE = 400; // px; with more, the noise of a camera in poor light gets in the way
const PAUSE = 120; // ms between two looks
let script = null;

/** The one that came with the app. It is 250 kB, so it is only loaded when someone scans. */
function ownReader() {
  script ??= new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'vendor/jsQR.js';
    tag.onload = () => resolve(window.jsQR);
    tag.onerror = () => { script = null; reject(new Error('This phone could not load the reader. Close OrbitDesk and open it again.')); };
    document.head.append(tag);
  });
  return script.then((read) => (canvas, ctx) => read(ctx.getImageData(0, 0, SIZE, SIZE).data, SIZE, SIZE, { inversionAttempts: 'dontInvert' })?.data);
}

/** Most phones have a faster reader built in. Some say so and then fail, and get the other one. */
async function makeReader() {
  const own = await ownReader();
  let detector = null;
  try { if ((await window.BarcodeDetector?.getSupportedFormats())?.includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { /* it has none */ }
  return async (canvas, ctx) => {
    if (detector) try { return (await detector.detect(canvas))[0]?.rawValue; } catch { detector = null; }
    return own(canvas, ctx);
  };
}

/** What a code says, if it can be the address of a server; otherwise null. */
export function addressIn(text) {
  const s = String(text || '').trim();
  if (!/^https?:\/\/[^\s/?#@]+(\/(app\/?)?)?$/i.test(s)) return null; // the web app is always at /app
  try { return serverAddress(new URL(s).href); } catch { return null; }
}

const cameraProblem = (err) => ({
  NotAllowedError: 'OrbitDesk may not use the camera. Allow it in the settings of your phone, under Apps, or type the address instead.',
  NotFoundError: 'This phone has no camera. Type the address instead.',
}[err.name] || `The camera didn't start. Close other apps that use it, or type the address instead. (${err.message})`);

/**
 * Fills the screen with the camera until it sees a code with an address.
 * @param {AbortSignal} signal  gives up
 * @returns {Promise<string|null>} the address, or null when the person closed it
 */
export async function scanAddress(signal) {
  const [view, video, text, cancel] = ['scanner', 'scanVideo', 'scanText', 'btnCancelScan'].map((id) => document.getElementById(id));
  text.textContent = 'Starting the camera…';
  view.classList.remove('stopped');
  view.classList.add('active');
  let camera = null;
  let closed = false;
  try {
    return await new Promise((resolve) => {
      const giveUp = () => resolve(null);
      signal.addEventListener('abort', giveUp, { once: true });
      cancel.onclick = giveUp;
      cancel.focus();

      (async () => {
        const read = await makeReader();
        camera = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (closed) { stop(camera); return; } // while it started
        video.srcObject = camera;
        await video.play();
        text.textContent = 'Point the camera at the QR code. OrbitDesk shows it on your PC, under This PC.';

        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = SIZE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.filter = 'blur(0.8px)';
        const look = async () => {
          if (closed) return;
          const { videoWidth: w, videoHeight: h } = video;
          if (w && !document.hidden) {
            const side = Math.min(w, h); // the middle, which is what the frame shows
            ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SIZE, SIZE);
            const code = await read(canvas, ctx);
            const address = addressIn(code);
            if (address) { resolve(address); return; }
            if (code) text.textContent = 'That is another QR code. The right one is in OrbitDesk on your PC, under This PC.';
          }
          setTimeout(look, PAUSE);
        };
        look();
      })().catch((err) => { view.classList.add('stopped'); text.textContent = err.name === 'Error' ? err.message : cameraProblem(err); });
    });
  } finally {
    closed = true;
    if (camera) stop(camera);
    video.srcObject = null;
    cancel.onclick = null;
    view.classList.remove('active');
  }
}

function stop(stream) { for (const track of stream.getTracks()) track.stop(); }
