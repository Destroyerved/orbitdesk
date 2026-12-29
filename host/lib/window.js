// The one window of the app: a sidebar, and next to it either your other computers or this PC.
//
// The sidebar and the two sides are three separate pages, each with a bridge of its own. The side
// that shows other computers can't ask for anything that decides who gets into this one.
const { BrowserWindow, WebContentsView, nativeTheme, shell } = require('electron');
const { EventEmitter } = require('node:events');
const path = require('node:path');

const SIDEBAR = 216; // the same as in ui/shell.css
const ICON = path.join(__dirname, '..', 'assets', 'icon.png');
const FILES = {
  // Each has storage and permissions of its own: the sign-in on one side is out of the other's reach,
  // and what is refused here is not refused to the engine, which records the screen.
  others: { page: ['app', 'index.html'], bridge: ['connect', 'preload.js'], partition: 'persist:others' },
  pc: { page: ['ui', 'settings.html'], bridge: ['preload.js'], partition: 'this-pc' },
};
/** What the sidebar offers, and the page behind it. */
const PLACES = {
  computers: ['others', 'devicesView'], programs: ['others', 'tunnelsView'], people: ['others', 'adminView'], account: ['others', 'settingsView'],
  pc: ['pc', 'pc'], access: ['pc', 'access'], history: ['pc', 'history'], settings: ['pc', 'settings'],
};
// All that a page may ask the browser part for. Everything else, such as the camera, is refused.
const ALLOWED = new Set(['clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'screen-wake-lock', 'pointerLock']);

/** Window colour before a page has loaded; the same as --ground in base.css. */
const ground = () => (nativeTheme.shouldUseDarkColors ? '#17191b' : '#e9ebed');

function safeOpen(url) {
  if (/^https?:\/\//i.test(String(url))) shell.openExternal(String(url));
}

/** Pages stay where they are: links open in the browser. */
function fence(contents) {
  contents.setWindowOpenHandler(({ url }) => { safeOpen(url); return { action: 'deny' }; });
  contents.on('will-navigate', (e) => e.preventDefault());
}

class AppWindow extends EventEmitter {
  constructor() {
    super();
    this.win = null;
    this.views = {};
    this.where = 'computers';
    this.alone = false; // first run: only the question what this PC is for
    this.inSession = false; // a remote computer is open, and gets the whole window
  }

  get isOpen() { return !!this.win && !this.win.isDestroyed(); }

  /** @param {string} [place] one of PLACES, or else where it was */
  open(place) {
    if (place) this.where = place;
    if (this.isOpen) {
      if (this.win.isMinimized()) this.win.restore();
      this.win.show();
      this.win.focus();
      if (place) this.go(place);
      return;
    }
    const win = this.win = new BrowserWindow({
      width: 1180, height: 800, minWidth: 880, minHeight: 600, show: false,
      title: 'OrbitDesk', icon: ICON, backgroundColor: ground(),
      webPreferences: { preload: path.join(__dirname, '..', 'ui', 'shell-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    win.setMenuBarVisibility(false); // Alt belongs to the remote computer
    fence(win.webContents);
    for (const [side, { page, bridge, partition }] of Object.entries(FILES)) {
      const view = new WebContentsView({
        webPreferences: {
          preload: path.join(__dirname, '..', ...bridge), contextIsolation: true, sandbox: true, nodeIntegration: false, partition,
        },
      });
      view.setBackgroundColor(ground());
      fence(view.webContents);
      view.webContents.session.setPermissionRequestHandler((_wc, what, answer) => answer(ALLOWED.has(what)));
      win.contentView.addChildView(view);
      this.views[side] = view;
      view.webContents.on('did-finish-load', () => { if (PLACES[this.where][0] === side) this._tell(); });
      view.webContents.loadFile(path.join(__dirname, '..', ...page));
    }
    win.loadFile(path.join(__dirname, '..', 'ui', 'shell.html'));
    for (const e of ['resize', 'enter-full-screen', 'leave-full-screen', 'maximize', 'unmaximize']) win.on(e, () => this._layout());
    win.once('ready-to-show', () => win.show());
    win.on('focus', () => this._focus());
    win.on('closed', () => {
      for (const v of Object.values(this.views)) if (!v.webContents.isDestroyed()) v.webContents.close();
      this.win = null;
      this.views = {};
      this.inSession = false;
      this.emit('closed');
    });
    this._layout();
  }

  go(place) {
    if (!PLACES[place]) return;
    this.where = place;
    if (!this.isOpen) return;
    this._layout();
    this._tell();
    this._focus();
    this.emit('moved', place);
  }

  setAlone(on) { if (this.alone !== on) { this.alone = on; this._layout(); } }

  setInSession(on) { this.inSession = on; this._layout(); }

  _tell() {
    const [side, page] = PLACES[this.where];
    this.send(side, 'navigate', page);
  }

  _focus() { this.views[PLACES[this.where][0]]?.webContents.focus(); }

  _layout() {
    if (!this.isOpen) return;
    const side = this.alone ? 'pc' : PLACES[this.where][0];
    const { width, height } = this.win.getContentBounds();
    const left = this.alone || (this.inSession && side === 'others') ? 0 : SIDEBAR;
    for (const [name, view] of Object.entries(this.views)) {
      if (name === side) view.setBounds({ x: left, y: 0, width: Math.max(0, width - left), height });
      view.setVisible(name === side);
    }
  }

  /** @param {'shell'|'others'|'pc'} to */
  send(to, channel, data) {
    if (!this.isOpen) return;
    const contents = to === 'shell' ? this.win.webContents : this.views[to]?.webContents;
    if (contents && !contents.isDestroyed()) contents.send(channel, data);
  }

  /** Whether a message really comes from that page, and not from something inside it. */
  isFrom(event, who) {
    const contents = !this.isOpen ? null : who === 'shell' ? this.win.webContents : this.views[who]?.webContents;
    return !!contents && event.sender === contents && event.senderFrame === contents.mainFrame;
  }
}

module.exports = { AppWindow, PLACES, SIDEBAR, ground, safeOpen };
