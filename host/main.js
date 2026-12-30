// OrbitDesk: main process.
//  * one window (lib/window.js): your other computers (connect/), and everything about this PC (ui/)
//  * hidden "engine" renderer that runs the sessions of whoever opens this PC (screen, terminal, files, tunnels)
//  * input injection, approval prompts, on-screen "being controlled" indicator
//  * optional embedded OrbitDesk server, reachable from anywhere with one button
const {
  app, BrowserWindow, Tray, Menu, ipcMain, desktopCapturer, screen, clipboard,
  Notification, shell, nativeImage,
} = require('electron');
const path = require('node:path');
const os = require('node:os');
const QRCode = require('qrcode');
const { Config } = require('./lib/config');
const { InputInjector } = require('./lib/input');
const { EmbeddedServer } = require('./lib/server-runner');
const { Anywhere } = require('./lib/anywhere');
const { QuickTunnel } = require('./lib/quick-tunnel');
const { Updates } = require('./lib/updates');
const { FullAccess } = require('./lib/full-access');
const { AppWindow, ground, safeOpen } = require('./lib/window');
const { Others } = require('./connect/others');
const system = require('./lib/system');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('dev.orbitdesk.host');

let cfg, fullAccess, tray, engineWin, indicatorWin, updates;
let update = null; // the newer version there is, see Updates.view()
const input = new InputInjector({ onProblem: () => toUi('state', stateView()) });
const server = new EmbeddedServer();
const anywhere = new Anywhere({ openUrl: (url) => safeOpen(url) });
const tunnel = new QuickTunnel({ dir: path.join(app.getPath('userData'), 'cloudflared') });
const state = { control: 'offline', controlError: null, sessions: [], owner: null };
const pendingApprovals = new Map();
const ICON = path.join(__dirname, 'assets', 'icon.png');
const TRAY = path.join(__dirname, 'assets', 'tray.png');

// ------------------------------------------------------------------ windows
function createEngine() {
  if (engineWin && !engineWin.isDestroyed()) engineWin.destroy();
  if (!cfg.linked) { setControl('unlinked'); return; }
  engineWin = new BrowserWindow({
    show: false, width: 640, height: 400, title: 'OrbitDesk Engine',
    webPreferences: {
      // The engine only ever loads this local file; it needs Node for PTYs,
      // file access and TCP tunnels. It never renders remote content.
      nodeIntegration: true, contextIsolation: false, sandbox: false,
      backgroundThrottling: false, webSecurity: true,
    },
  });
  engineWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  engineWin.webContents.on('will-navigate', (e) => e.preventDefault());
  engineWin.webContents.on('render-process-gone', () => { setControl('offline'); setTimeout(createEngine, 3000); });
  engineWin.loadFile(path.join(__dirname, 'engine', 'engine.html'));
  if (process.env.ORBIT_DEBUG) engineWin.webContents.openDevTools({ mode: 'detach' });
}

function toEngine(ch, ...args) {
  if (engineWin && !engineWin.isDestroyed()) engineWin.webContents.send(ch, ...args);
}

const win = new AppWindow();
const others = new Others({
  window: win,
  knownHostsFile: path.join(app.getPath('userData'), 'known-hosts.json'),
  known: () => ({ server: cfg.get('serverUrl') || '', email: cfg.get('ownerEmail') || '', thisPc: cfg.linked ? cfg.get('deviceId') : null }),
});

/** Other people's computers can depend on this one: they can open it, or it runs the server they sign in to. */
const isNeeded = () => cfg.linked || cfg.get('embeddedServer').enabled;

function openWindow(place) {
  win.alone = !cfg.get('setupDone') && !cfg.linked;
  win.open(win.alone ? 'pc' : place || (win.isOpen ? undefined : cfg.get('lastPlace') || (cfg.linked ? 'pc' : 'computers')));
  tellSidebar();
}
win.on('moved', (place) => { cfg.set({ lastPlace: place }); tellSidebar(); });

const toUi = (ch, data) => win.send('pc', ch, data);

const STATUS = { online: 'Ready', offline: 'Connecting…', unlinked: 'Not set up', error: 'Not reachable' };

function tellSidebar() {
  const on = state.sessions.length;
  win.send('shell', 'state', {
    where: win.where, account: { signedIn: others.account.signedIn, admin: others.account.admin },
    pc: {
      name: cfg.get('deviceName') || os.hostname(), linked: cfg.linked, ready: cfg.linked && state.control === 'online' && !cfg.get('paused'),
      status: !cfg.linked ? STATUS.unlinked : cfg.get('paused') ? 'Paused' : on ? `${on} connected now` : STATUS[state.control] || state.control,
    },
    update: update?.version || null, version: app.getVersion(),
  });
}
others.on('change', () => { refreshTray(); tellSidebar(); });
ipcMain.on('shell:ready', (e) => { if (win.isFrom(e, 'shell')) tellSidebar(); });
ipcMain.on('shell:go', (e, place) => { if (win.isFrom(e, 'shell')) win.go(String(place)); });

/** Frameless always-on-top prompt: "alice@x wants to control this PC". */
function askApproval(info) {
  // One box per person, or someone could cover the screen with them.
  if ([...pendingApprovals.values()].some((p) => p.email === info.email)) {
    return Promise.resolve({ accept: false, reason: 'That computer is already asking about another connection of yours.' });
  }
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const { workArea } = screen.getPrimaryDisplay();
    const w = 420, h = 340;
    const win = new BrowserWindow({
      width: w, height: h, x: workArea.x + workArea.width - w - 16, y: workArea.y + workArea.height - h - 16,
      frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: false, show: false, icon: ICON,
      backgroundColor: ground(), title: 'Someone wants to connect',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    const timeout = EDITABLE.approvalTimeout(cfg.get('approvalTimeout'));
    win.loadFile(path.join(__dirname, 'ui', 'approve.html'), {
      query: { id, data: JSON.stringify({ ...info, timeout, sound: process.platform === 'win32' && !!cfg.get('permissions').audio }) },
    });
    win.once('ready-to-show', () => { win.show(); win.flashFrame(true); });
    const done = (answer) => {
      if (!pendingApprovals.has(id)) return;
      pendingApprovals.delete(id);
      clearTimeout(timer);
      if (!win.isDestroyed()) win.close();
      resolve(answer);
    };
    const timer = setTimeout(() => done({ accept: false, reason: 'No one answered at that computer.' }), timeout * 1000);
    pendingApprovals.set(id, { done, win, sid: info.sid, email: info.email });
    win.on('closed', () => done({ accept: false, reason: 'Someone at that computer closed the question without answering.' }));
  });
}

/** Disconnects someone, or everyone with '*'. Full access for a time ends with it, "always" doesn't. */
function kick(sid) {
  if (sid === '*') fullAccess.endTimed();
  else fullAccess.endTimed(state.sessions.find((s) => s.sid === sid)?.email || '');
  toEngine('kick', sid);
}

/** Small pill at the top of the screen while someone is connected. */
function updateIndicator() {
  const active = state.sessions.filter((s) => s.purpose === 'desktop' || s.control);
  if (!active.length || !cfg.get('showBorder')) {
    if (indicatorWin && !indicatorWin.isDestroyed()) indicatorWin.close();
    indicatorWin = null;
    return;
  }
  const text = active.length === 1 ? `${active[0].email} is connected` : `${active.length} people are connected`;
  if (!indicatorWin || indicatorWin.isDestroyed()) {
    const { workArea } = screen.getPrimaryDisplay();
    const w = 440;
    indicatorWin = new BrowserWindow({
      width: w, height: 48, x: Math.round(workArea.x + (workArea.width - w) / 2), y: workArea.y + 6,
      frame: false, transparent: true, resizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
    });
    indicatorWin.setAlwaysOnTop(true, 'screen-saver');
    indicatorWin.setContentProtection(true); // keep the pill itself out of the remote stream
    indicatorWin.loadFile(path.join(__dirname, 'ui', 'indicator.html'));
    indicatorWin.once('ready-to-show', () => indicatorWin.showInactive());
    indicatorWin.webContents.once('did-finish-load', () => indicatorWin.webContents.send('indicator', text));
  } else {
    indicatorWin.webContents.send('indicator', text);
  }
}

/** What the window shows, with anything that keeps the screen of this computer out of reach. */
const stateView = () => ({
  ...state,
  fullAccess: fullAccess?.list() || [],
  problem: process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland'
    ? 'This desktop uses Wayland, which keeps other programs from controlling the screen. To see and control it from elsewhere, sign in with an Xorg (X11) session. The terminal, files and other programs work either way.'
    : input.problem,
});

// ------------------------------------------------------------------ tray
const OPENED = { desktop: 'screen', shell: 'terminal', files: 'files', tunnel: 'way in for another program' };

function setControl(s, err = null) {
  state.control = s;
  state.controlError = err;
  refreshTray();
  toUi('state', stateView());
}

function refreshTray() {
  tellSidebar();
  const open = others.list();
  if (!isNeeded() && !open.length) { // nothing goes on without the window, so there is no need for an icon
    tray?.destroy();
    tray = null;
    return;
  }
  if (!tray) {
    const img = nativeImage.createFromPath(TRAY);
    tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }) : img);
    tray.on('click', () => openWindow());
  }
  const status = cfg.linked && cfg.get('paused') ? 'Paused, nobody can connect' : STATUS[state.control] || state.control;
  tray.setToolTip(`OrbitDesk: ${status}`);
  const sessionItems = state.sessions.map((s) => ({
    label: `Disconnect ${s.email} (${OPENED[s.purpose] || s.purpose})`, click: () => kick(s.sid),
  }));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: cfg.get('deviceName') || os.hostname(), enabled: false },
    { label: status, enabled: false },
    { type: 'separator' },
    { label: 'Open OrbitDesk', click: () => openWindow() },
    ...(update ? [{ label: `Version ${update.version} is out…`, click: () => openWindow('pc') }] : []),
    ...(open.length ? [{ type: 'separator' }, ...open.map((t) => ({ label: `Close the way to ${t.deviceName} (${t.target})`, click: () => others.stop(t.id) }))] : []),
    ...(sessionItems.length ? [{ type: 'separator' }, ...sessionItems,
      { label: 'Disconnect everyone', click: () => kick('*') }] : []),
    ...(cfg.linked ? [{ type: 'separator' }, {
      label: 'Pause (nobody can connect)', type: 'checkbox', checked: !!cfg.get('paused'),
      click: (i) => { cfg.set({ paused: i.checked }); toEngine('config', engineConfig()); refreshTray(); toUi('config', cfg.publicView()); },
    }] : []),
    { type: 'separator' },
    { label: 'Quit OrbitDesk', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

// ------------------------------------------------------------------ engine IPC
const fromEngine = (e) => engineWin && e.sender === engineWin.webContents;

function engineConfig() {
  const d = cfg.data;
  return {
    serverUrl: d.serverUrl, deviceId: d.deviceId, deviceName: d.deviceName, unattended: d.unattended && !!d.pinHash, allowToo: d.allowToo,
    permissions: d.permissions, tunnelTargets: d.tunnelTargets, paused: d.paused, publicKey: d.publicKey,
  };
}

ipcMain.handle('engine:boot', (e) => {
  if (!fromEngine(e)) throw new Error('denied');
  const s = cfg.secrets();
  return { config: engineConfig(), token: s.token, privateJwk: s.privateJwk, version: app.getVersion() };
});

ipcMain.on('engine:state', (e, s) => {
  if (!fromEngine(e)) return;
  if (s.control) {
    state.owner = s.owner || state.owner;
    setControl(s.control, s.error || null);
  }
  if (s.sessions) {
    const before = new Set(state.sessions.map((x) => x.sid));
    state.sessions = s.sessions;
    if (!state.sessions.some((x) => x.control)) input.releaseAll();
    for (const x of s.sessions) {
      if (!before.has(x.sid) && cfg.get('notifyOnSession')) {
        new Notification({ title: `${x.email} is connected`, body: `They opened the ${OPENED[x.purpose] || x.purpose}, from ${x.ip || 'an unknown address'}.`, icon: ICON }).show();
      }
    }
    refreshTray();
    updateIndicator();
    toUi('state', stateView());
  }
});

ipcMain.handle('engine:approve', (e, request) => (fromEngine(e) ? fullAccess.letIn(request, askApproval) : { accept: false }));
ipcMain.on('engine:withdraw', (e, sid) => {
  if (fromEngine(e)) for (const p of [...pendingApprovals.values()]) if (p.sid === sid) p.done({ accept: false });
});
ipcMain.handle('engine:checkPin', (e, pin) => (fromEngine(e) ? cfg.checkPin(pin) : 'bad'));

/** Where a display is on the whole desktop, in real pixels, which is what mouse positions use. */
function inPixels(d) {
  if (process.platform === 'win32') return screen.dipToScreenRect(null, d.bounds);
  if (process.platform !== 'linux') return d.bounds;
  const { x, y } = screen.dipToScreenPoint?.({ x: d.bounds.x, y: d.bounds.y }) ?? { x: d.bounds.x * d.scaleFactor, y: d.bounds.y * d.scaleFactor };
  return { x: Math.round(x), y: Math.round(y), width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) };
}

ipcMain.handle('engine:sources', async (e) => {
  if (!fromEngine(e)) return [];
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay().id;
  return sources.map((s, i) => {
    const d = displays.find((x) => String(x.id) === String(s.display_id)) || displays[i] || displays[0];
    const phys = inPixels(d);
    return {
      id: s.id, name: s.name || `Display ${i + 1}`, displayId: String(d.id), primary: d.id === primary,
      rect: phys, scale: d.scaleFactor, size: { width: phys.width, height: phys.height },
    };
  });
});

ipcMain.on('engine:input', (e, ev, rect) => { if (fromEngine(e)) input.handle(ev, rect); });
ipcMain.on('engine:releaseInput', (e) => { if (fromEngine(e)) input.releaseAll(); });
ipcMain.handle('engine:clipboard', (e, op, text) => {
  if (!fromEngine(e)) return null;
  if (op === 'write') { clipboard.writeText(String(text).slice(0, 1e6)); return true; }
  return clipboard.readText();
});
ipcMain.handle('engine:power', (e, action) => { if (fromEngine(e)) system.power(action); return true; });
ipcMain.handle('engine:trash', async (e, p) => { if (!fromEngine(e)) return false; await shell.trashItem(p); return true; });
ipcMain.handle('engine:sysinfo', (e, detailed) => (fromEngine(e) ? (detailed ? system.details() : system.summary()) : null));
ipcMain.on('engine:history', (e, entry) => { if (fromEngine(e)) cfg.addHistory(entry); });
ipcMain.on('engine:revoked', (e) => {
  if (!fromEngine(e)) return;
  cfg.setSecrets({ token: null, identity: null });
  cfg.set({ deviceId: null, ownerEmail: null });
  fullAccess.endAll();
  applyAutoStart();
  new Notification({ title: 'OrbitDesk', body: 'This PC was removed from your account, so nobody can connect to it. Open OrbitDesk to set it up again.', icon: ICON }).show();
  createEngine();
  toUi('config', cfg.publicView());
});
ipcMain.on('engine:renamed', (e, name) => { if (fromEngine(e)) { cfg.set({ deviceName: name }); toUi('config', cfg.publicView()); refreshTray(); } });

// ------------------------------------------------------------------ settings UI IPC
const fromUi = (e) => win.isFrom(e, 'pc');
const uiHandle = (name, fn) => ipcMain.handle(name, async (e, ...a) => {
  if (!fromUi(e)) throw new Error('denied');
  return fn(...a);
});

ipcMain.on('approve:answer', (e, id, answer) => {
  const asked = pendingApprovals.get(id);
  if (asked && !asked.win.isDestroyed() && e.sender === asked.win.webContents) asked.done({ accept: !!answer?.accept, viewOnly: !!answer?.viewOnly, full: answer?.full });
});
ipcMain.on('indicator:disconnect', () => kick('*'));

const serverView = () => ({
  running: server.running,
  port: server.port,
  localUrl: server.running ? server.localUrl : null,
  publicUrl: cfg.get('embeddedServer').exposure === 'cloudflare' ? tunnel.url : cfg.get('embeddedServer').publicUrl || '',
  opens: cfg.get('embeddedServer').exposure !== 'cloudflare' || tunnel.open, // false while Cloudflare hasn't published the address yet
});

uiHandle('ui:get', async () => ({
  config: cfg.publicView(), state: stateView(), version: app.getVersion(), platform: process.platform,
  server: serverView(), hostname: os.hostname(), user: os.userInfo().username, update,
  account: accountView(),
}));

/** The account the person uses on the other side of the window. They can add this PC to it with one button. */
const accountView = () => (others.server ? { url: others.server.url, email: others.server.email } : null);
others.on('change', () => toUi('account', accountView()));

const EDITABLE = {
  deviceName: (v) => String(v).trim().slice(0, 60) || os.hostname(),
  unattended: (v) => !!v && !!cfg.get('pinHash'),
  allowToo: (v) => !!v,
  approvalTimeout: (v) => Math.min(Math.max(Number(v) || 30, 10), 90), // the other device gives up after 95
  permissions: (v) => Object.fromEntries(Object.keys(cfg.get('permissions')).map((k) => [k, !!v?.[k]])),
  tunnelTargets: (v) => (Array.isArray(v) ? v : []).map(String).map((s) => s.trim()).filter((s) => /^[\w.-]+:\d{1,5}$|^\*$/.test(s)).slice(0, 50),
  notifyOnSession: (v) => !!v,
  showBorder: (v) => !!v,
  paused: (v) => !!v,
  autoStart: (v) => !!v,
  checkUpdates: (v) => !!v,
};

uiHandle('ui:set', async (patch) => {
  const clean = {};
  for (const [k, v] of Object.entries(patch || {})) if (EDITABLE[k]) clean[k] = EDITABLE[k](v);
  cfg.set(clean);
  if ('autoStart' in clean) applyAutoStart();
  if ('checkUpdates' in clean) updates.look();
  toEngine('config', engineConfig());
  refreshTray();
  updateIndicator();
  return cfg.publicView();
});

uiHandle('ui:setPin', async (pin) => {
  checkAccessPassword(pin);
  cfg.setPin(pin || null);
  if (pin) cfg.set({ unattended: true });
  toEngine('config', engineConfig());
  return cfg.publicView();
});

async function enroll({ serverUrl, code, email, password, totp, deviceName }) {
  serverUrl = String(serverUrl || '').trim().replace(/\/$/, '');
  if (!serverUrl) throw new Error("Enter the server's address.");
  if (!/^https?:\/\//.test(serverUrl)) serverUrl = `https://${serverUrl}`;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('base64url');
  const privateJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const name = String(deviceName || cfg.get('deviceName') || os.hostname()).slice(0, 60);
  let res;
  try {
    res = await fetch(serverUrl + '/api/devices/enroll', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Orbit-Client': `OrbitDesk on ${os.hostname()}` },
      body: JSON.stringify({ code, email, password, totp, name, platform: process.platform, pubkey: publicKey }),
    });
  } catch { throw new Error(`Cannot reach ${serverUrl}. Check the address and your internet connection.`); }
  const data = await res.json().catch(() => ({}));
  if (data.needTotp) return { needTotp: true };
  if (!res.ok) throw new Error(data.error || `The server answered with error ${res.status}. Try again.`);
  cfg.set({ serverUrl, deviceId: data.deviceId, deviceName: data.name, ownerEmail: data.owner.email, setupDone: true });
  cfg.setSecrets({ token: data.token, identity: { publicKey, privateJwk } });
  win.setAlone(false);
  applyAutoStart();
  createEngine();
  refreshTray();
  if (email && password) others.signInWith({ server: serverUrl, email, password });
  return { ok: true, config: cfg.publicView() };
}

uiHandle('ui:link', enroll);

/** Adds this PC to the account they are signed in to in this window already. Only this PC's own page can ask for it. */
uiHandle('ui:link-account', async ({ deviceName, accessPassword }) => {
  checkAccessPassword(accessPassword);
  const { server: s } = others;
  if (!s) throw new Error('You were signed out in the meantime. Sign in again under Computers.');
  let res;
  try {
    res = await fetch(`${s.url}/api/devices/enroll-code`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.token}` }, body: '{}' });
  } catch { throw new Error(`Cannot reach ${s.url}. Check your internet connection.`); }
  const { code, error } = await res.json().catch(() => ({}));
  if (!code) throw new Error(error || `The server answered with error ${res.status}. Try again.`);
  return withAccessPassword(await enroll({ serverUrl: s.url, code, deviceName }), accessPassword);
});

function checkAccessPassword(pin) {
  if (pin && (typeof pin !== 'string' || pin.length < 8)) throw new Error('Use at least 8 characters for the access password.');
}

function withAccessPassword(linked, pin) {
  if (!linked.ok || !pin) return linked;
  cfg.setPin(pin);
  cfg.set({ unattended: true });
  toEngine('config', engineConfig());
  return { ...linked, config: cfg.publicView() };
}

uiHandle('ui:unlink', async () => {
  const { token } = cfg.secrets();
  if (token) {
    try { await fetch(cfg.get('serverUrl') + '/api/device/self/unlink', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }); } catch {}
  }
  cfg.setSecrets({ token: null, identity: null });
  cfg.set({ deviceId: null, ownerEmail: null });
  fullAccess.endAll();
  applyAutoStart();
  createEngine();
  refreshTray();
  return cfg.publicView();
});

uiHandle('ui:kick', (sid) => kick(sid));
uiHandle('ui:end-full-access', (id) => fullAccess.end(String(id)));
uiHandle('ui:history', () => cfg.history());
uiHandle('ui:qr', (text) => QRCode.toDataURL(String(text), { margin: 1, width: 220, color: { dark: '#17191b', light: '#ffffff' } }));
uiHandle('ui:open', (url) => safeOpen(url));
uiHandle('ui:hide-update', () => updates.hide());

// ------------------------------------------------------------------ reach this PC from anywhere
let settingUp = null;
let startingTunnel = false;
const publicPort = () => (cfg.get('embeddedServer').exposure === 'funnel' ? cfg.get('embeddedServer').publicPort || 8443 : null);

/** @param {{ ssh:boolean }} o  Steps are reported to the window as 'anywhere' events. */
async function reachFromAnywhere({ ssh }) {
  if (settingUp) return settingUp;
  settingUp = (async () => {
    const r = await anywhere.setup({
      webPort: server.running ? server.port : null, ssh: !!ssh,
      onStep: (step, status, text) => toUi('anywhere', { step, status, text }),
      onWeb: ({ url, webPort }) => { // kept even if SSH fails afterwards
        tunnel.stop();
        cfg.set({ embeddedServer: { ...cfg.get('embeddedServer'), exposure: 'funnel', publicUrl: url, publicPort: webPort } });
        server.setPublicUrl(url);
        toUi('server', serverView());
        toUi('config', cfg.publicView());
      },
    });
    if (r.ssh) cfg.set({ sshCommand: r.ssh });
    return { ...r, config: cfg.publicView(), server: serverView() };
  })().finally(() => { settingUp = null; });
  return settingUp;
}

/** A web address without an account. It lasts until OrbitDesk or the PC restarts. */
async function quickAddress() {
  if (settingUp) return settingUp;
  if (!server.running) throw new Error('Start the server first.');
  startingTunnel = true;
  settingUp = (async () => {
    const { ready } = await tunnel.start(server.port, (step, status, text) => toUi('anywhere', { step, status, text }));
    const es = cfg.get('embeddedServer');
    if (es.exposure === 'funnel') await anywhere.turnOff({ webPort: publicPort(), ssh: false });
    cfg.set({ embeddedServer: { ...es, exposure: 'cloudflare', publicUrl: '' } });
    server.setPublicUrl(ready ? tunnel.url : '');
    return { config: cfg.publicView(), server: serverView() };
  })().catch((err) => { tunnel.stop(); throw err; }).finally(() => { settingUp = null; startingTunnel = false; });
  return settingUp;
}

/** The tunnel got another address by itself, after a start of the PC or after losing the old one. It isn't of use yet. */
tunnel.on('address', () => {
  if (startingTunnel || cfg.get('embeddedServer').exposure !== 'cloudflare') return;
  server.setPublicUrl('');
  toUi('server', serverView());
});
tunnel.on('open', (url) => {
  if (startingTunnel || cfg.get('embeddedServer').exposure !== 'cloudflare') return;
  server.setPublicUrl(url);
  toUi('server', serverView());
  const note = new Notification({ title: 'Your web address is ready', body: `${url}/app`, icon: ICON });
  note.on('click', () => openWindow('pc'));
  note.show();
});

uiHandle('ui:anywhere', async (action, opts = {}) => {
  if (action === 'overview') return anywhere.overview(publicPort());
  if (action === 'setup') return reachFromAnywhere(opts);
  if (action === 'quick') return quickAddress();
  if (action === 'cancel') return startingTunnel ? tunnel.stop() : anywhere.cancel();
  if (action === 'ssh-only') return anywhere.enableSshOnly();
  if (action === 'off') {
    await anywhere.turnOff({ webPort: publicPort() });
    const es = cfg.get('embeddedServer');
    if (es.exposure === 'cloudflare') tunnel.stop();
    if (es.exposure !== 'custom') { cfg.set({ embeddedServer: { ...es, exposure: 'none', publicUrl: '' } }); server.setPublicUrl(''); }
    cfg.set({ sshCommand: '' });
    return { config: cfg.publicView(), server: serverView() };
  }
  throw new Error('Unknown action.');
});
uiHandle('ui:server-log', () => server.log);

uiHandle('ui:server', async (action, opts = {}) => {
  const es = { ...cfg.get('embeddedServer') };
  if (action === 'start') {
    es.enabled = true;
    es.port = Number(opts.port || es.port || 7443);
    cfg.set({ embeddedServer: es });
    await server.start({ port: es.port, publicUrl: es.publicUrl });
    if (es.exposure === 'cloudflare') tunnel.keep(es.port);
  } else if (action === 'stop') {
    if (es.exposure === 'funnel') { await anywhere.turnOff({ webPort: publicPort(), ssh: false }); es.exposure = 'none'; es.publicUrl = ''; }
    es.enabled = false;
    cfg.set({ embeddedServer: es });
    tunnel.stop();
    await server.stop();
  } else if (action === 'expose') {
    if (!server.running) throw new Error('Start the server first.');
    const url = opts.method === 'custom' ? String(opts.url || '').trim().replace(/\/$/, '') : '';
    if (opts.method === 'custom' && !/^https?:\/\/[^\s/]+/.test(url)) throw new Error('Enter the whole address, starting with https://');
    if (es.exposure === 'funnel') await anywhere.turnOff({ webPort: publicPort(), ssh: false });
    tunnel.stop();
    es.exposure = opts.method === 'custom' ? 'custom' : 'none';
    es.publicUrl = url;
    cfg.set({ embeddedServer: es });
    server.setPublicUrl(es.publicUrl);
  }
  applyAutoStart();
  refreshTray();
  return { config: cfg.publicView(), server: serverView() };
});

/** First-run setup: start the server, create the account, link this PC. */
uiHandle('ui:setup-allinone', async ({ name, email, password, deviceName, port, accessPassword }) => {
  checkAccessPassword(accessPassword);
  port = Number(port) || 7443;
  cfg.set({ embeddedServer: { ...cfg.get('embeddedServer'), enabled: true, port } });
  const localUrl = await server.start({ port, publicUrl: cfg.get('embeddedServer').publicUrl });
  const conf = await (await fetch(localUrl + '/api/config')).json();
  if (conf.setupRequired) {
    const r = await fetch(localUrl + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not create the account.');
  }
  return withAccessPassword(await enroll({ serverUrl: localUrl, email, password, deviceName }), accessPassword);
});

/** First run: they only want to open other computers. This PC stays out of reach, and can be set up later. */
uiHandle('ui:only-connect', () => {
  cfg.set({ setupDone: true });
  win.setAlone(false);
  win.go('computers');
});

/** With Windows, or when they sign in on Linux. There is no point in it while nobody can reach this PC. */
function applyAutoStart() {
  if (!app.isPackaged) return;
  const on = !!cfg.get('autoStart') && isNeeded();
  if (process.platform === 'linux') { system.startWithDesktop(on, process.env.APPIMAGE || process.execPath); return; }
  app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
}

// ------------------------------------------------------------------ lifecycle
app.on('second-instance', () => openWindow());
app.on('window-all-closed', () => { if (!isNeeded() && !others.list().length) app.quit(); }); // otherwise it stays in the tray
app.on('before-quit', () => { app.isQuitting = true; others.destroy(); anywhere.cancel(); tunnel.stop(); input.stop(); server.stop(); updates?.stop(); });

app.whenReady().then(async () => {
  cfg = new Config();
  fullAccess = new FullAccess({
    load: () => cfg.get('fullAccess'),
    save: (list) => cfg.set({ fullAccess: list }),
    ended: (ids) => toEngine('full-access-ended', ids),
    changed: () => toUi('state', stateView()),
  });
  refreshTray();
  applyAutoStart();
  input.start();

  server.on('state', () => toUi('server', serverView()));
  server.on('log', (l) => toUi('server-log-line', l));
  const es = cfg.get('embeddedServer');
  if (es.enabled) {
    try {
      await server.start({ port: es.port, publicUrl: es.publicUrl });
      if (es.exposure === 'cloudflare') tunnel.keep(es.port); // in its own time: the PC may not be online yet
    } catch (e) { console.error('[server]', e.message); }
  }

  updates = new Updates({ cfg, version: app.getVersion() });
  updates.on('change', async () => { update = await updates.view(); refreshTray(); toUi('update', update); });
  updates.on('new', (version) => {
    const note = new Notification({ title: `OrbitDesk ${version} is out`, body: 'Click to see how to get it.', icon: ICON });
    note.on('click', () => openWindow('pc'));
    note.show();
  });
  updates.start();

  createEngine();
  if (!isNeeded() || !process.argv.includes('--hidden')) openWindow();
});
