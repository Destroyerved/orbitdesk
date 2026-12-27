// "Full access" in the box with Allow: for some time, or always, the box doesn't open again for that device.
// Its app gets a secret for it inside the encrypted connection, so neither the server nor another device of
// the same person can make use of it. This PC only keeps a hash of the secret.
const crypto = require('node:crypto');

const LONGEST_TIMER = 2 ** 31 - 1; // about 24 days, setTimeout can't count further
const MOST_MINUTES = 999 * 24 * 60;
const hash = (pass) => crypto.createHash('sha256').update(pass).digest('hex');

/** The time the box answered, checked: in ms, null for always, or undefined for no full access. */
function timeOf(full) {
  if (full?.always === true) return null;
  const minutes = Math.round(Number(full?.minutes));
  return minutes >= 1 ? Math.min(minutes, MOST_MINUTES) * 60e3 : undefined;
}

/** What a visitor's app calls itself. It only helps to tell the devices apart. */
const nameOf = (client) => [client?.name, client?.platform]
  .map((s) => String(s ?? '').replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 40).trim()).filter(Boolean).join(', ');

class FullAccess {
  /**
   * @param {object} o
   * @param {() => object[]} o.load   what was saved: { id, email, device, until }, where until is null for always
   * @param {(list: object[]) => void} o.save
   * @param {(ids: string[]) => void} [o.ended]  these are over, so what came in through them has to end as well
   * @param {() => void} [o.changed]  the list is different now
   */
  constructor({ load, save, ended = () => {}, changed = () => {} }) {
    this.save = save;
    this.ended = ended;
    this.changed = () => {}; // not while this is still being made
    this.given = load() || [];
    this._tidy();
    this.changed = changed;
  }

  /**
   * Someone wants in: the box opens, unless this device has full access.
   * @param {object} request  what the box shows, and { pass, client } from the visitor's app
   * @param {(info: object) => Promise<{ accept: boolean, viewOnly?: boolean, full?: object }>} ask  opens the box
   */
  async letIn({ pass, client, ...info }, ask) {
    const held = this.holds(pass, info.email);
    if (held) return { accept: true, viewOnly: false, fullId: held };
    const { full, ...answer } = await ask(info);
    const ms = timeOf(full);
    if (!answer.accept || answer.viewOnly || ms === undefined) return answer;
    const given = this.give({ email: info.email, device: nameOf(client), ms });
    return { ...answer, fullId: given.id, full: { pass: given.pass, until: given.until } };
  }

  /** @param {number|null} ms how long, or null for always  @returns {{ id: string, pass: string, until: number|null }} */
  give({ email, device = '', ms }) {
    const pass = crypto.randomBytes(32).toString('base64url');
    const until = ms === null ? null : Date.now() + ms;
    const id = hash(pass);
    this._set([...this.given, { id, email, device, until }]);
    return { id, pass, until };
  }

  /** @returns {string|null} the id of what was given, if this secret still counts for this person */
  holds(pass, email) {
    if (typeof pass !== 'string') return null;
    const id = hash(pass);
    return this.given.some((g) => g.id === id && g.email === email && (g.until === null || Date.now() < g.until)) ? id : null;
  }

  end(id) { this._set(this.given.filter((g) => g.id !== id)); }

  /** Takes back what was given for a time only: from one person, or from everyone. "Always" stays until someone ends it. */
  endTimed(email = null) { this._set(this.given.filter((g) => g.until === null || (email !== null && g.email !== email))); }

  endAll() { this._set([]); }

  list() { return this.given.map((g) => ({ ...g })); }

  _set(next) {
    if (next.length === this.given.length && next.every((g, i) => g === this.given[i])) return;
    const over = this.given.filter((g) => !next.includes(g)).map((g) => g.id);
    this.given = next;
    this.save(this.list());
    if (over.length) this.ended(over);
    this._tidy();
    this.changed();
  }

  /** Forgets what has run out, now and when the next one does. */
  _tidy() {
    clearTimeout(this.timer);
    const now = Date.now();
    const left = this.given.filter((g) => g.until === null || g.until > now);
    if (left.length !== this.given.length) return this._set(left);
    const next = Math.min(...left.map((g) => g.until ?? Infinity));
    if (next === Infinity) return;
    this.timer = setTimeout(() => this._tidy(), Math.min(next - now, LONGEST_TIMER));
    this.timer.unref?.();
  }
}

module.exports = { FullAccess };
