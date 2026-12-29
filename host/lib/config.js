// Persistent host configuration. Secrets (device token, identity private key)
// are encrypted with Windows DPAPI through Electron's safeStorage.
const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULTS = {
  serverUrl: '',
  deviceId: null,
  deviceName: require('node:os').hostname(),
  ownerEmail: null,
  tokenEnc: null,
  identityEnc: null,
  publicKey: null,
  unattended: false, // let people in with the access password
  allowToo: false, // and even then someone here has to press Allow
  pinHash: null,
  approvalTimeout: 30,
  fullAccess: [], // devices that don't need Allow, see full-access.js
  permissions: { view: true, control: true, clipboard: true, terminal: true, files: true, tunnels: true, power: true, audio: false },
  tunnelTargets: ['127.0.0.1:22', '127.0.0.1:21', '127.0.0.1:3389', '127.0.0.1:5900'],
  notifyOnSession: true,
  showBorder: true,
  paused: false,
  autoStart: true,
  checkUpdates: true, // asks GitHub once a day, see updates.js
  lastUpdateCheck: null,
  toldAboutUpdate: null,
  hiddenUpdate: null,
  embeddedServer: { enabled: false, port: 7443, publicUrl: '', exposure: 'none' }, // publicPort: the one Tailscale Funnel uses
  sshCommand: '', // set once SSH works from outside
  setupDone: false,
  lastPlace: null, // where the window was, see PLACES in window.js
};

class Config {
  constructor() {
    this.file = path.join(app.getPath('userData'), 'config.json');
    this.historyFile = path.join(app.getPath('userData'), 'history.json');
    let data = {};
    try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch {}
    this.data = { ...DEFAULTS, ...data, permissions: { ...DEFAULTS.permissions, ...(data.permissions || {}) },
      embeddedServer: { ...DEFAULTS.embeddedServer, ...(data.embeddedServer || {}) } };
    this.pinFails = [];
  }

  get(k) { return this.data[k]; }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  set(patch) { Object.assign(this.data, patch); this.save(); }

  // ----- secrets
  _enc(s) { return safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString('base64') : 'plain:' + Buffer.from(s).toString('base64'); }
  _dec(s) {
    if (!s) return null;
    if (s.startsWith('plain:')) return Buffer.from(s.slice(6), 'base64').toString();
    return safeStorage.decryptString(Buffer.from(s, 'base64'));
  }
  setSecrets({ token, identity }) {
    if (token !== undefined) this.data.tokenEnc = token ? this._enc(token) : null;
    if (identity !== undefined) {
      this.data.identityEnc = identity ? this._enc(JSON.stringify(identity.privateJwk)) : null;
      this.data.publicKey = identity ? identity.publicKey : null;
    }
    this.save();
  }
  secrets() {
    try {
      return { token: this._dec(this.data.tokenEnc), privateJwk: JSON.parse(this._dec(this.data.identityEnc) || 'null') };
    } catch { return { token: null, privateJwk: null }; }
  }

  get linked() { return !!(this.data.tokenEnc && this.data.identityEnc && this.data.serverUrl); }

  // ----- unattended-access password (scrypt, with lockout)
  setPin(pin) {
    if (!pin) { this.set({ pinHash: null, unattended: false }); return; }
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(pin, salt, 32, { N: 16384, r: 8, p: 1 });
    this.set({ pinHash: salt.toString('base64') + ':' + hash.toString('base64') });
  }

  /** @returns {'ok'|'bad'|'locked'|'unset'} */
  checkPin(pin) {
    const now = Date.now();
    this.pinFails = this.pinFails.filter((t) => now - t < 10 * 60e3);
    if (this.pinFails.length >= 8) return 'locked';
    if (!this.data.pinHash) return 'unset';
    const [salt, hash] = this.data.pinHash.split(':');
    const got = crypto.scryptSync(String(pin || ''), Buffer.from(salt, 'base64'), 32, { N: 16384, r: 8, p: 1 });
    if (crypto.timingSafeEqual(got, Buffer.from(hash, 'base64'))) return 'ok';
    this.pinFails.push(now);
    return 'bad';
  }

  // ----- local session history
  history() { try { return JSON.parse(fs.readFileSync(this.historyFile, 'utf8')); } catch { return []; } }
  addHistory(entry) {
    const h = [entry, ...this.history()].slice(0, 200);
    fs.writeFileSync(this.historyFile, JSON.stringify(h));
  }

  /** View safe to send to the settings UI. */
  publicView() {
    const d = this.data;
    return {
      serverUrl: d.serverUrl, deviceId: d.deviceId, deviceName: d.deviceName, ownerEmail: d.ownerEmail,
      publicKey: d.publicKey, linked: this.linked, unattended: d.unattended, allowToo: d.allowToo, hasPin: !!d.pinHash,
      approvalTimeout: d.approvalTimeout, permissions: d.permissions, tunnelTargets: d.tunnelTargets,
      notifyOnSession: d.notifyOnSession, showBorder: d.showBorder, paused: d.paused, autoStart: d.autoStart, checkUpdates: d.checkUpdates,
      embeddedServer: d.embeddedServer, sshCommand: d.sshCommand, setupDone: d.setupDone,
    };
  }
}

module.exports = { Config };
