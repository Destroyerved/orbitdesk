// Finds out whether a newer OrbitDesk is out, by asking GitHub once a day.
//
// Only a version number is taken from the answer. The links are fixed, and nothing is downloaded
// or installed here: that is up to the person. The request carries nothing about them or their
// computers, but like any request it shows GitHub their internet address, so it can be turned off.
const LATEST = 'https://api.github.com/repos/Destroyerved/orbitdesk/releases/latest';
const DAY = 24 * 3600e3;

/** The page of the newest version, with what changed. */
export const NEWEST = 'https://github.com/Destroyerved/orbitdesk/releases/latest';
/** @param {string} file  One of the names in scripts/release-files.mjs */
export const downloadLink = (file) => `${NEWEST}/download/${file}`;

const VERSION = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;

/** Whether version a is newer than b. Anything that isn't a plain version number is not. */
export function isNewer(a, b) {
  const [x, y] = [VERSION.exec(a), VERSION.exec(b)];
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) if (x[i] !== y[i]) return Number(x[i]) > Number(y[i]);
  return false;
}

/**
 * @param {string} current  The version that is running
 * @param {{ load:()=>{at:number,version:string}|null, save:(last:{at:number,version:string})=>void }} memory
 *   Keeps the last answer, so that GitHub is asked once a day and not at every start
 * @param {{ now?:boolean, get?:typeof fetch }} [o]  now: ask even if the last answer is recent, and say so when it fails
 * @returns {Promise<string|null>} the newer version, or null
 */
export async function newerVersion(current, memory, { now = false, get = fetch } = {}) {
  let last = null;
  try { last = memory.load(); } catch { /* nothing remembered */ }
  const age = Date.now() - last?.at;
  if (now || !(age >= 0 && age < DAY)) {
    try {
      const res = await get(LATEST, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
      const version = VERSION.exec((await res.json()).tag_name)?.[0].replace('v', '');
      if (!version) throw new Error('GitHub named no version.');
      last = { at: Date.now(), version };
      try { memory.save(last); } catch { /* then it asks again next time */ }
    } catch (err) {
      if (now) throw new Error(`Couldn't ask GitHub for the newest version. ${err.message}`);
    }
  }
  return isNewer(last?.version, current) ? last.version : null;
}
