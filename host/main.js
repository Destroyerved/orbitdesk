// OrbitDesk Host — main process.
//  * tray app + settings GUI + first-run wizard
//  * hidden "engine" renderer that runs sessions (WebRTC capture, terminal, files, tunnels)
//  * input injection, approval prompts, on-screen "being controlled" indicator
//  * optional embedded OrbitDesk server with one-click internet exposure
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
const system = require('./lib/system');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.setAppUserModelId('dev.orbitdesk.host');

let cfg, tray, engineWin, settingsWin, indicatorWin;
const input = new InputInjector();
const server = new EmbeddedServer();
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

function openSettings(page) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show(); settingsWin.focus();
    if (page) settingsWin.webContents.send('navigate', page);
    return;
  }
  settingsWin = new BrowserWindow({
    width: 1080, height: 740, minWidth: 900, minHeight: 620, show: false,
    title: 'OrbitDesk Host', icon: ICON, backgroundColor: '#0b0e14', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  settingsWin.webContents.setWindowOpenHandler(({ url }) => { safeOpen(url); return { action: 'deny' }; });
  settingsWin.webContents.on('will-navigate', (e) => e.preventDefault());
  settingsWin.loadFile(path.join(__dirname, 'ui', 'settings.html'), { query: page ? { page } : {} });
  settingsWin.once('ready-to-show', () => settingsWin.show());
}

function toUi(ch, data) {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send(ch, data);
}

function safeOpen(url) {
  if (/^https?:\/\//i.test(String(url))) shell.openExternal(url);
}

/** Frameless always-on-top prompt: "alice@x wants to control this PC". */
function askApproval(info) {
  return new Promise((resolve) => {
    const id = Math.random().toString(36).slice(2);
    const { workArea } = screen.getPrimaryDisplay();
    const w = 420, h = 300;
    const win = new BrowserWindow({
      width: w, height: h, x: workArea.x + workArea.width - w - 16, y: workArea.y + workArea.height - h - 16,
      frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: false, show: false, icon: ICON,
      backgroundColor: '#0b0e14', title: 'Incoming OrbitDesk connection',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    const timeout = Math.max(10, Number(cfg.get('approvalTimeout')) || 30);
    win.loadFile(path.join(__dirname, 'ui', 'approve.html'), {
      query: { id, data: JSON.stringify({ ...info, timeout }) },
    });
    win.once('ready-to-show', () => { win.show(); win.flashFrame(true); });
    const done = (answer) => {
      if (!pendingApprovals.has(id)) return;
      pendingApprovals.delete(id);
      clearTimeout(timer);
      if (!win.isDestroyed()) win.close();
      resolve(answer);
    };
    const timer = setTimeout(() => done({ accept: false, reason: 'No one answered at the host.' }), timeout * 1000);
    pendingApprovals.set(id, done);
    win.on('closed', () => done({ accept: false, reason: 'The request was dismissed at the host.' }));
  });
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
    const w = 380;
    indicatorWin = new BrowserWindow({
      width: w, height: 44, x: Math.round(workArea.x + (workArea.width - w) / 2), y: workArea.y + 6,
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

// ------------------------------------------------------------------ tray
function setControl(s, err = null) {
  state.control = s;
  state.controlError = err;
  refreshTray();
  toUi('state', state);
}

function refreshTray() {
  if (!tray) return;
  const labels = { online: 'Online', offline: 'Connecting…', unlinked: 'Not set up', error: 'Error' };
  const status = cfg.get('paused') ? 'Paused — new connections blocked' : (labels[state.control] || state.control);
  tray.setToolTip(`OrbitDesk Host — ${status}`);
  const sessionItems = state.sessions.map((s) => ({
    label: `Disconnect ${s.email} (${s.purpose})`, click: () => toEngine('kick', s.sid),
  }));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `OrbitDesk Host · ${status}`, enabled: false },
    { label: cfg.get('deviceName') || os.hostname(), enabled: false },
    { type: 'separator' },
    { label: 'Open OrbitDesk Host', click: () => openSettings() },
    ...(sessionItems.length ? [{ type: 'separator' }, ...sessionItems,
      { label: 'Disconnect everyone', click: () => toEngine('kick', '*') }] : []),
    { type: 'separator' },
    {
      label: 'Block new connections', type: 'checkbox', checked: !!cfg.get('paused'),
      click: (i) => { cfg.set({ paused: i.checked }); toEngine('config', engineConfig()); refreshTray(); toUi('config', cfg.publicView()); },
    },
    { type: 'separator' },
    { label: 'Quit OrbitDesk Host', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
}

// ------------------------------------------------------------------ engine IPC
const fromEngine = (e) => engineWin && e.sender === engineWin.webContents;

function engineConfig() {
  const d = cfg.data;
  return {
    serverUrl: d.serverUrl, deviceId: d.deviceId, deviceName: d.deviceName, unattended: d.unattended && !!d.pinHash,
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
        new Notification({ title: 'OrbitDesk — remote session started', body: `${x.email} connected (${x.purpose}) from ${x.ip || 'unknown IP'}`, icon: ICON }).show();
      }
    }
    refreshTray();
    updateIndicator();
    toUi('state', state);
  }
});

ipcMain.handle('engine:approve', (e, info) => (fromEngine(e) ? askApproval(info) : { accept: false }));
ipcMain.handle('engine:checkPin', (e, pin) => (fromEngine(e) ? cfg.checkPin(pin) : 'bad'));

ipcMain.handle('engine:sources', async (e) => {
  if (!fromEngine(e)) return [];
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay().id;
  return sources.map((s, i) => {
    const d = displays.find((x) => String(x.id) === String(s.display_id)) || displays[i] || displays[0];
    const phys = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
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
  new Notification({ title: 'OrbitDesk', body: 'This PC was removed from your account. Open OrbitDesk Host to link it again.', icon: ICON }).show();
  createEngine();
  toUi('config', cfg.publicView());
});
ipcMain.on('engine:renamed', (e, name) => { if (fromEngine(e)) { cfg.set({ deviceName: name }); toUi('config', cfg.publicView()); refreshTray(); } });

// ------------------------------------------------------------------ settings UI IPC
const fromUi = (e) => settingsWin && !settingsWin.isDestroyed() && e.sender === settingsWin.webContents;
const uiHandle = (name, fn) => ipcMain.handle(name, async (e, ...a) => {
  if (!fromUi(e)) throw new Error('denied');
  return fn(...a);
});

ipcMain.on('approve:answer', (e, id, answer) => pendingApprovals.get(id)?.({ accept: !!answer?.accept, viewOnly: !!answer?.viewOnly }));
ipcMain.on('indicator:disconnect', () => toEngine('kick', '*'));

uiHandle('ui:get', async () => ({
  config: cfg.publicView(), state, version: app.getVersion(),
  server: {
    running: server.running,
    port: server.port,
    localUrl: server.running ? server.localUrl : null,
    cfUrl: server.cfUrl,
    publicUrl: cfg.get('embeddedServer').publicUrl || server.cfUrl || '',
  },
  hostname: os.hostname(),
}));

const EDITABLE = {
  deviceName: (v) => String(v).trim().slice(0, 60) || os.hostname(),
  unattended: (v) => !!v && !!cfg.get('pinHash'),
  approvalTimeout: (v) => Math.min(Math.max(Number(v) || 30, 10), 300),
  permissions: (v) => Object.fromEntries(Object.keys(cfg.get('permissions')).map((k) => [k, !!v?.[k]])),
  tunnelTargets: (v) => (Array.isArray(v) ? v : []).map(String).map((s) => s.trim()).filter((s) => /^[\w.-]+:\d{1,5}$|^\*$/.test(s)).slice(0, 50),
  notifyOnSession: (v) => !!v,
  showBorder: (v) => !!v,
  paused: (v) => !!v,
  autoStart: (v) => !!v,
};

uiHandle('ui:set', async (patch) => {
  const clean = {};
  for (const [k, v] of Object.entries(patch || {})) if (EDITABLE[k]) clean[k] = EDITABLE[k](v);
  cfg.set(clean);
  if ('autoStart' in clean) applyAutoStart();
  toEngine('config', engineConfig());
  refreshTray();
  updateIndicator();
  return cfg.publicView();
});

uiHandle('ui:setPin', async (pin) => {
  if (pin && (typeof pin !== 'string' || pin.length < 8)) throw new Error('Use at least 8 characters for the access password.');
  cfg.setPin(pin || null);
  if (pin) cfg.set({ unattended: true });
  toEngine('config', engineConfig());
  return cfg.publicView();
});

async function enroll({ serverUrl, code, email, password, totp, deviceName }) {
  serverUrl = String(serverUrl || '').trim().replace(/\/$/, '');
  if (!/^https?:\/\//.test(serverUrl)) throw new Error('Server address must start with https:// (or http:// for this PC/LAN).');
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', kp.publicKey)).toString('base64url');
  const privateJwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const name = String(deviceName || cfg.get('deviceName') || os.hostname()).slice(0, 60);
  let res;
  try {
    res = await fetch(serverUrl + '/api/devices/enroll', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Orbit-Client': 'OrbitDesk Host' },
      body: JSON.stringify({ code, email, password, totp, name, platform: process.platform, pubkey: publicKey }),
    });
  } catch { throw new Error(`Cannot reach ${serverUrl}. Check the address and your internet connection.`); }
  const data = await res.json().catch(() => ({}));
  if (data.needTotp) return { needTotp: true };
  if (!res.ok) throw new Error(data.error || `Server said ${res.status}`);
  cfg.set({ serverUrl, deviceId: data.deviceId, deviceName: data.name, ownerEmail: data.owner.email, setupDone: true });
  cfg.setSecrets({ token: data.token, identity: { publicKey, privateJwk } });
  createEngine();
  refreshTray();
  return { ok: true, config: cfg.publicView() };
}

uiHandle('ui:link', enroll);

uiHandle('ui:unlink', async () => {
  const { token } = cfg.secrets();
  if (token) {
    try { await fetch(cfg.get('serverUrl') + '/api/device/self/unlink', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }); } catch {}
  }
  cfg.setSecrets({ token: null, identity: null });
  cfg.set({ deviceId: null, ownerEmail: null });
  createEngine();
  refreshTray();
  return cfg.publicView();
});

uiHandle('ui:kick', (sid) => toEngine('kick', sid));
uiHandle('ui:history', () => cfg.history());
uiHandle('ui:qr', (text) => QRCode.toDataURL(String(text), { margin: 1, width: 220, color: { dark: '#0b0e14', light: '#ffffff' } }));
uiHandle('ui:open', (url) => safeOpen(url));
uiHandle('ui:ssh-status', () => system.sshStatus());
uiHandle('ui:ssh-enable', () => system.enableSsh({ localhostOnly: true }));
uiHandle('ui:tailscale', () => server.tailscaleStatus());
uiHandle('ui:server-log', () => server.log);

uiHandle('ui:server', async (action, opts = {}) => {
  const es = { ...cfg.get('embeddedServer') };
  if (action === 'start') {
    es.enabled = true;
    es.port = Number(opts.port || es.port || 7443);
    cfg.set({ embeddedServer: es });
    await server.start({ port: es.port, publicUrl: es.publicUrl });
  } else if (action === 'stop') {
    es.enabled = false;
    cfg.set({ embeddedServer: es });
    if (es.exposure === 'funnel') await server.disableFunnel();
    server.stopCloudflare();
    await server.stop();
  } else if (action === 'expose') {
    if (!server.running) throw new Error('Start the server first.');
    if (es.exposure === 'funnel' && opts.method !== 'funnel') await server.disableFunnel();
    if (opts.method !== 'cloudflare') server.stopCloudflare();
    if (opts.method === 'funnel') es.publicUrl = await server.enableFunnel(server.port);
    else if (opts.method === 'cloudflare') es.publicUrl = await server.startCloudflare(server.port);
    else if (opts.method === 'custom') es.publicUrl = String(opts.url || '').replace(/\/$/, '');
    else es.publicUrl = '';
    es.exposure = opts.method;
    cfg.set({ embeddedServer: es });
    await server.restart({ port: es.port, publicUrl: es.publicUrl });
  }
  return {
    config: cfg.publicView(),
    server: {
      running: server.running,
      port: server.port,
      localUrl: server.running ? server.localUrl : null,
      cfUrl: server.cfUrl,
      publicUrl: cfg.get('embeddedServer').publicUrl || server.cfUrl || '',
    },
  };
});

/** One-click all-in-one setup: start server → create admin account → link this PC. */
uiHandle('ui:setup-allinone', async ({ name, email, password, deviceName, port }) => {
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
  return enroll({ serverUrl: localUrl, email, password, deviceName });
});

uiHandle('ui:finish-setup', () => { cfg.set({ setupDone: true }); return cfg.publicView(); });

function applyAutoStart() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!cfg.get('autoStart'), args: ['--hidden'] });
}

// ------------------------------------------------------------------ lifecycle
app.on('second-instance', () => openSettings());
app.on('window-all-closed', (e) => e.preventDefault?.()); // stay in the tray
app.on('before-quit', () => { app.isQuitting = true; input.stop(); server.stopCloudflare(); server.stop(); });

app.whenReady().then(async () => {
  cfg = new Config();
  const img = nativeImage.createFromPath(TRAY);
  tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }) : img);
  tray.on('click', () => openSettings());
  refreshTray();
  applyAutoStart();
  input.start();

  server.on('state', () => toUi('server', {
    running: server.running,
    port: server.port,
    localUrl: server.running ? server.localUrl : null,
    cfUrl: server.cfUrl,
    publicUrl: cfg.get('embeddedServer').publicUrl || server.cfUrl || '',
  }));
  server.on('log', (l) => toUi('server-log-line', l));
  const es = cfg.get('embeddedServer');
  if (es.enabled) {
    try {
      await server.start({ port: es.port, publicUrl: es.publicUrl });
      if (es.exposure === 'cloudflare') {
        es.publicUrl = await server.startCloudflare(es.port);
        cfg.set({ embeddedServer: es });
      }
    } catch (e) { console.error('[server]', e.message); }
  }

  createEngine();
  if (!cfg.get('setupDone') || !cfg.linked || !process.argv.includes('--hidden')) openSettings();
});
