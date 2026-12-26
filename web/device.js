// What this device can do. The same pages run in a browser tab, on a phone's home screen,
// in the desktop app (window.desktop, see client-desktop/preload.js) and in the Android app
// (window.phone, see android/app/src/main/java/dev/orbitdesk/app/Phone.java).
const { phone, desktop } = window;

export const inAndroidApp = !!phone;
/** The pages came with an app instead of from a server, so the person says where the server is. */
export const inApp = inAndroidApp || !!desktop?.isDesktop;

const agent = navigator.userAgent;
export const onIPhone = /iPhone|iPod/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1); // iPads say they are Macs
export const onAndroid = /Android/.test(agent);
/** Used with fingers. A phone can report a mouse as well, so asking for its pointer is not enough. */
export const onTouch = inAndroidApp || onIPhone || onAndroid || matchMedia('(pointer: coarse)').matches;
document.documentElement.classList.toggle('touch', onTouch);
export const onHomeScreen = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

/** How this device appears to the computer it connects to. */
export const client = {
  name: inAndroidApp ? 'OrbitDesk for Android' : desktop?.isDesktop ? 'OrbitDesk for desktop' : 'OrbitDesk Web',
  platform: navigator.platform || 'web',
  kind: desktop?.isDesktop ? 'desktop' : 'web',
};

/** The app's version and the file that brings a newer one. In a browser the server brings the pages, so there is null. */
export async function aboutApp() {
  if (phone) return { version: phone.version(), file: 'OrbitDesk-Android.apk' };
  return desktop?.about ? desktop.about() : null;
}

export async function readClipboard() {
  if (phone) return phone.readClipboard();
  if (!navigator.clipboard?.readText) throw new Error("This browser doesn't let pages read the clipboard.");
  return navigator.clipboard.readText();
}

export async function writeClipboard(text) {
  if (phone) phone.writeClipboard(text);
  else await navigator.clipboard.writeText(text);
}

// ------------------------------------------------------------------ files
const asBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/**
 * Saves a file on this device.
 * @param {string} name
 * @param {Uint8Array[]} parts
 * @param {(name:string)=>Promise<boolean>} askToSave  iPhones only open their save sheet right after a tap
 * @returns {Promise<boolean>} false when the person decided not to
 */
export async function saveFile(name, parts, askToSave) {
  const blob = new Blob(parts);
  if (phone) {
    let ok = phone.saveStart(name);
    const step = 3 * 256 * 1024;
    for (let at = 0; ok && at < blob.size; at += step) ok = phone.saveMore(await asBase64(blob.slice(at, at + step)));
    if (!phone.saveEnd(ok)) throw new Error('Check that this phone has enough free space.');
    return true;
  }
  if (onIPhone && onHomeScreen && navigator.canShare) {
    const file = new File([blob], name, { type: 'application/octet-stream' });
    if (navigator.canShare({ files: [file] })) {
      if (!await askToSave(name)) return false;
      try { await navigator.share({ files: [file] }); return true; } catch (err) {
        if (err.name === 'AbortError') return false; // the sheet was closed
        throw err;
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}

// ------------------------------------------------------------------ screen
let wantAwake = false;
let lock = null;
async function holdLock() {
  if (!wantAwake || lock || document.hidden) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; }); // browsers let go when the page is hidden
    if (!wantAwake) lock.release();
  } catch { /* low battery, or not supported */ }
}
if (!phone) document.addEventListener('visibilitychange', holdLock);

/** While a remote screen or shell is open: this screen stays on, and an Android phone's own bars go dark like the session. */
export function inSession(on) {
  wantAwake = on;
  if (phone) phone.inSession(on);
  else if (on) holdLock();
  else lock?.release();
}

/**
 * Keeps full-height pages above the phone's keyboard, which covers the page instead of resizing it.
 * They read --shown-height and --shown-top.
 */
export function followKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  const follow = () => {
    const zoomed = view.scale > 1.01;
    const covered = !zoomed && window.innerHeight - view.height > 60;
    document.documentElement.style.setProperty('--shown-height', covered ? `${view.height}px` : '100%');
    document.documentElement.style.setProperty('--shown-top', covered ? `${view.offsetTop}px` : '0px');
    document.documentElement.classList.toggle('typing', covered);
  };
  view.addEventListener('resize', follow);
  view.addEventListener('scroll', follow);
}
