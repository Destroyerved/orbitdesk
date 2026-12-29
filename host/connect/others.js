// The side of the app that opens other computers: its page, its sign-in and its tunnels.
// What the page may ask for is in preload.js.
const { ipcMain } = require('electron');
const { EventEmitter } = require('node:events');
const os = require('node:os');

const text = (v) => (typeof v === 'string' ? v.slice(0, 300) : '');

/** Emits 'change' when the person signs in or out, or a tunnel opens or closes. */
class Others extends EventEmitter {
  /**
   * @param {{ window: import('../lib/window').AppWindow, knownHostsFile: string, known: () => object }} o
   *   known: the address, email and id of this PC, to fill in and to recognise it in the list
   */
  constructor({ window, knownHostsFile, known }) {
    super();
    Object.assign(this, { window, knownHostsFile, known });
    this.account = { signedIn: false, email: '', admin: false };
    this.signIn = null; // waits here until the page asks
    this.tunnels = null;

    const handle = (name, fn) => ipcMain.handle(name, async (e, ...a) => {
      if (!window.isFrom(e, 'others')) throw new Error('denied');
      return fn(...a);
    });
    const listen = (name, fn) => ipcMain.on(name, (e, ...a) => { if (window.isFrom(e, 'others')) fn(...a); });

    handle('desktop:hello', () => {
      const { signIn } = this;
      this.signIn = null;
      return { ...this.known(), signIn };
    });
    listen('desktop:state', (s) => {
      this.account = { signedIn: !!s?.signedIn, email: text(s?.email), admin: !!s?.admin };
      this.emit('change');
    });
    listen('desktop:session', (on) => window.setInSession(!!on));
    listen('desktop:this-pc', () => window.go('pc'));

    handle('tunnel:configure', async (o) => {
      const done = (await this._tunnels()).configure({ serverUrl: o?.serverUrl, token: o?.token });
      this.emit('change');
      return done;
    });
    handle('tunnel:start', async (o) => {
      try {
        return await (await this._tunnels()).start(o);
      } catch (err) { // thrown from here, it would reach the page without its code
        return { error: err.message, code: err.code, pinned: err.pinned, presented: err.presented };
      } finally { this.emit('change'); }
    });
    handle('tunnel:stop', (id) => this.stop(id));
    handle('tunnel:list', () => this.list());
  }

  _tunnels() {
    this.loading ??= import('./tunnels.mjs').then(({ TunnelManager }) => {
      this.tunnels = new TunnelManager({
        knownHostsFile: this.knownHostsFile,
        onEvent: (ev) => { this.window.send('others', 'tunnel:event', ev); if (/closed|stopped/.test(ev.type)) this.emit('change'); },
      });
      return this.tunnels;
    });
    return this.loading;
  }

  list() { return this.tunnels?.list() || []; }

  stop(id) { return this.tunnels?.stop(id) || false; }

  /** The server the person is signed in to here, with a way to ask it for something. Null when they aren't. */
  get server() {
    const t = this.tunnels;
    return this.account.signedIn && t?.serverUrl && t.token ? { url: t.serverUrl, email: this.account.email, token: t.token } : null;
  }

  /** Someone just set up this PC with their account, so they don't have to type it all again here. */
  async signInWith({ server, email, password }) {
    if (this.account.signedIn) return;
    try {
      const res = await fetch(`${server}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Orbit-Client': `OrbitDesk on ${os.hostname()}` }, body: JSON.stringify({ email, password }),
      });
      const { token } = await res.json();
      if (!token) return; // two-step sign-in, for example: they do it themselves
      this.signIn = { server, token };
      this.window.send('others', 'sign-in', null); // if the page is open, it asks for it now
    } catch { /* the page has a form for it */ }
  }

  destroy() { this.tunnels?.destroyAll(); }
}

module.exports = { Others };
