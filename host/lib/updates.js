// Tells the person at this PC that a newer OrbitDesk Host is out. They download it themselves.
const { EventEmitter } = require('node:events');

const HOUR = 3600e3;

/** Emits 'change' when there is something else to show, and 'new' once for every version. */
class Updates extends EventEmitter {
  /** @param {{ cfg:{ get:Function, set:Function }, version:string, platform?:string, appImage?:boolean, get?:typeof fetch }} o */
  constructor({ cfg, version, platform = process.platform, appImage = !!process.env.APPIMAGE, get }) {
    super();
    Object.assign(this, { cfg, version, get });
    this.file = platform === 'win32' ? 'OrbitDesk-Host-Windows.exe' : `OrbitDesk-Host-Linux.${appImage ? 'AppImage' : 'deb'}`;
    this.found = null;
  }

  /** Now, in a minute in case the PC wasn't online yet, and every few hours. GitHub is still asked once a day at most. */
  start() {
    this.look();
    this.timers = [setTimeout(() => this.look(), 60e3), setInterval(() => this.look(), 3 * HOUR)];
  }

  stop() { for (const t of this.timers || []) clearTimeout(t); }

  async look() {
    if (!this.cfg.get('checkUpdates')) { this.show(null); return; }
    const { newerVersion } = await import('../engine/protocol/updates.js');
    const memory = { load: () => this.cfg.get('lastUpdateCheck'), save: (last) => this.cfg.set({ lastUpdateCheck: last }) };
    const version = await newerVersion(this.version, memory, this.get ? { get: this.get } : {});
    if (!this.cfg.get('checkUpdates')) return; // turned off meanwhile
    this.show(version);
    if (version && this.cfg.get('toldAboutUpdate') !== version) {
      this.cfg.set({ toldAboutUpdate: version });
      this.emit('new', version);
    }
  }

  show(version) {
    if (version === this.found) return;
    this.found = version;
    this.emit('change');
  }

  /** Not this version. The next one is shown again. */
  hide() {
    this.cfg.set({ hiddenUpdate: this.found });
    this.emit('change');
  }

  /** What the window and the tray show, or null. */
  async view() {
    if (!this.found || this.cfg.get('hiddenUpdate') === this.found) return null;
    const { NEWEST, downloadLink } = await import('../engine/protocol/updates.js');
    return { version: this.found, current: this.version, download: downloadLink(this.file), notes: NEWEST, file: this.file };
  }
}

module.exports = { Updates };
