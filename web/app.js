import {
  OrbitApi, ControlSocket, connectToDevice, HostKeyChangedError, fingerprint, CH, CHUNK_SIZE,
} from './lib/protocol/index.js';
import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { createTouchInput, textEdits } from './remote-input.js';

const defaultServer = window.location.protocol.startsWith('http')
  ? window.location.origin
  : 'http://127.0.0.1:7443';

const state = {
  serverUrl: (localStorage.getItem('orbit_server') || defaultServer).replace(/\/$/, ''),
  token: localStorage.getItem('orbit_token'),
  publicUrl: null, // the server's address for other computers, if it knows one
  user: null,
  api: null,
  control: null,
  devices: [],
  activeSession: null,
  connecting: null, // the connection attempt in progress, if any
  authMode: 'login', // 'login' | 'register' | 'setup'
};

if (window.location.protocol.startsWith('http') && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => {});
}

const el = {
  tabAdmin: document.getElementById('tabAdmin'),
  userBadge: document.getElementById('userBadge'),
  userEmailText: document.getElementById('userEmailText'),
  btnSignOut: document.getElementById('btnSignOut'),

  devicesList: document.getElementById('devicesList'),

  authModal: document.getElementById('authModal'),
  authModalTitle: document.getElementById('authModalTitle'),
  authServerGroup: document.getElementById('authServerGroup'),
  authServerInput: document.getElementById('authServerInput'),
  authNameGroup: document.getElementById('authNameGroup'),
  authNameInput: document.getElementById('authNameInput'),
  authEmailInput: document.getElementById('authEmailInput'),
  authPasswordInput: document.getElementById('authPasswordInput'),
  authTotpGroup: document.getElementById('authTotpGroup'),
  authTotpInput: document.getElementById('authTotpInput'),
  authInviteGroup: document.getElementById('authInviteGroup'),
  authInviteInput: document.getElementById('authInviteInput'),
  btnToggleAuthMode: document.getElementById('btnToggleAuthMode'),
  btnSubmitAuth: document.getElementById('btnSubmitAuth'),
  authForm: document.getElementById('authForm'),
  authIntro: document.getElementById('authIntro'),
  authPasswordHint: document.getElementById('authPasswordHint'),
  authError: document.getElementById('authError'),

  pinModal: document.getElementById('pinModal'),
  pinInput: document.getElementById('pinInput'),
  pinModalReason: document.getElementById('pinModalReason'),
  pinForm: document.getElementById('pinForm'),
  btnCancelPin: document.getElementById('btnCancelPin'),

  dialogModal: document.getElementById('dialogModal'),
  dialogForm: document.getElementById('dialogForm'),
  dialogTitle: document.getElementById('dialogTitle'),
  dialogMessage: document.getElementById('dialogMessage'),
  dialogInput: document.getElementById('dialogInput'),
  btnDialogCancel: document.getElementById('btnDialogCancel'),
  btnDialogOk: document.getElementById('btnDialogOk'),

  hostKeyModal: document.getElementById('hostKeyModal'),
  hkPinnedFp: document.getElementById('hkPinnedFp'),
  hkPresentedFp: document.getElementById('hkPresentedFp'),
  btnAbortHostKey: document.getElementById('btnAbortHostKey'),
  btnTrustNewHostKey: document.getElementById('btnTrustNewHostKey'),

  linkDeviceModal: document.getElementById('linkDeviceModal'),
  btnAddDeviceModal: document.getElementById('btnAddDeviceModal'),
  btnGenerateLinkCode: document.getElementById('btnGenerateLinkCode'),
  linkCodeDisplay: document.getElementById('linkCodeDisplay'),
  linkCodeExpiry: document.getElementById('linkCodeExpiry'),
  btnCopyLinkCode: document.getElementById('btnCopyLinkCode'),
  linkServerText: document.getElementById('linkServerText'),
  linkHostDownload: document.getElementById('linkHostDownload'),
  linkHostDownloadLink: document.getElementById('linkHostDownloadLink'),
  btnCloseLinkModalBtn: document.getElementById('btnCloseLinkModalBtn'),

  shareDeviceModal: document.getElementById('shareDeviceModal'),
  shareModalTitle: document.getElementById('shareModalTitle'),
  shareEmailInput: document.getElementById('shareEmailInput'),
  existingSharesList: document.getElementById('existingSharesList'),
  btnCancelShare: document.getElementById('btnCancelShare'),
  btnConfirmShare: document.getElementById('btnConfirmShare'),

  remoteDesktopView: document.getElementById('remoteDesktopView'),
  sessionDeviceName: document.getElementById('sessionDeviceName'),
  sessionTransportPill: document.getElementById('sessionTransportPill'),
  sessionViewOnlyBadge: document.getElementById('sessionViewOnlyBadge'),
  sessionStateText: document.getElementById('sessionStateText'),
  selectDisplaySource: document.getElementById('selectDisplaySource'),
  btnGetClipboard: document.getElementById('btnGetClipboard'),
  btnSyncClipboard: document.getElementById('btnSyncClipboard'),
  selectPowerAction: document.getElementById('selectPowerAction'),
  btnRemoteKeyboard: document.getElementById('btnRemoteKeyboard'),
  remoteTextInput: document.getElementById('remoteTextInput'),
  btnToggleFullscreen: document.getElementById('btnToggleFullscreen'),
  btnDisconnectDesktop: document.getElementById('btnDisconnectDesktop'),
  desktopStage: document.getElementById('desktopStage'),
  remoteVideo: document.getElementById('remoteVideo'),
  remoteCanvas: document.getElementById('remoteCanvas'),

  remoteTerminalView: document.getElementById('remoteTerminalView'),
  termDeviceName: document.getElementById('termDeviceName'),
  selectShellType: document.getElementById('selectShellType'),
  btnDisconnectTerminal: document.getElementById('btnDisconnectTerminal'),
  terminalContainer: document.getElementById('terminalContainer'),

  remoteFilesView: document.getElementById('remoteFilesView'),
  filesDeviceName: document.getElementById('filesDeviceName'),
  selectDrive: document.getElementById('selectDrive'),
  filePathInput: document.getElementById('filePathInput'),
  btnFileUp: document.getElementById('btnFileUp'),
  btnFileRefresh: document.getElementById('btnFileRefresh'),
  btnFileMkdir: document.getElementById('btnFileMkdir'),
  btnTriggerUpload: document.getElementById('btnTriggerUpload'),
  fileUploadInput: document.getElementById('fileUploadInput'),
  fileDropZone: document.getElementById('fileDropZone'),
  fileTableBody: document.getElementById('fileTableBody'),
  btnDisconnectFiles: document.getElementById('btnDisconnectFiles'),

  desktopTunnelsSection: document.getElementById('desktopTunnelsSection'),
  tunnelDeviceSelect: document.getElementById('tunnelDeviceSelect'),
  tunnelTargetInput: document.getElementById('tunnelTargetInput'),
  tunnelLocalPortInput: document.getElementById('tunnelLocalPortInput'),
  btnStartDesktopTunnel: document.getElementById('btnStartDesktopTunnel'),
  desktopTunnelsList: document.getElementById('desktopTunnelsList'),

  adminStatsGrid: document.getElementById('adminStatsGrid'),
  adminServerName: document.getElementById('adminServerName'),
  adminRegistrationMode: document.getElementById('adminRegistrationMode'),
  btnSaveAdminSettings: document.getElementById('btnSaveAdminSettings'),
  inviteRoleSelect: document.getElementById('inviteRoleSelect'),
  inviteDaysInput: document.getElementById('inviteDaysInput'),
  inviteNoteInput: document.getElementById('inviteNoteInput'),
  btnCreateInviteModal: document.getElementById('btnCreateInviteModal'),
  newInviteResult: document.getElementById('newInviteResult'),
  newInviteCodeText: document.getElementById('newInviteCodeText'),
  btnCopyNewInvite: document.getElementById('btnCopyNewInvite'),
  adminUsersList: document.getElementById('adminUsersList'),
  adminInvitesList: document.getElementById('adminInvitesList'),
  adminAuditLogs: document.getElementById('adminAuditLogs'),

  inputProfileName: document.getElementById('inputProfileName'),
  btnSaveProfileName: document.getElementById('btnSaveProfileName'),
  totpSection: document.getElementById('totpSection'),
  passwordForm: document.getElementById('passwordForm'),
  inputOldPassword: document.getElementById('inputOldPassword'),
  inputNewPassword: document.getElementById('inputNewPassword'),
  mySessionsList: document.getElementById('mySessionsList'),
  btnRevokeOtherSessions: document.getElementById('btnRevokeOtherSessions'),
  myAuditList: document.getElementById('myAuditList'),
  btnRefreshDevices: document.getElementById('btnRefreshDevices'),
  toastContainer: document.getElementById('toastContainer'),
};

function showToast(msg, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = msg;
  el.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), type === 'error' ? 7000 : 3500);
}

/** Makes an element: h('button', { class: 'btn', onclick }, 'Save', child). Text is never parsed as HTML. */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

async function copyText(text, done) {
  try { await navigator.clipboard.writeText(text); showToast(done); } catch { showToast('This browser blocked copying. Select the text and copy it instead.', 'error'); }
}

const when = (t) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// In-page replacement for confirm() and prompt(). Electron has no prompt() at
// all, so renaming files and creating folders did nothing in the desktop app.
let closeDialog = null;
function openDialog({ title, message = '', input = null, ok = 'OK', danger = false }) {
  closeDialog?.(null);
  return new Promise((resolve) => {
    const asksForText = input !== null;
    el.dialogTitle.textContent = title;
    el.dialogMessage.textContent = message;
    el.dialogMessage.hidden = !message;
    el.dialogInput.hidden = !asksForText;
    el.dialogInput.value = input ?? '';
    el.btnDialogOk.textContent = ok;
    el.btnDialogOk.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
    el.dialogModal.classList.add('active');
    if (asksForText) { el.dialogInput.focus(); el.dialogInput.select(); } else el.btnDialogOk.focus();

    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeDialog(null);
    };
    closeDialog = (value) => {
      closeDialog = null;
      el.dialogModal.classList.remove('active');
      el.dialogForm.onsubmit = null;
      el.btnDialogCancel.onclick = null;
      window.removeEventListener('keydown', onKey, true);
      resolve(value);
    };
    window.addEventListener('keydown', onKey, true);
    el.btnDialogCancel.onclick = () => closeDialog(null);
    el.dialogForm.onsubmit = (e) => {
      e.preventDefault();
      closeDialog(asksForText ? el.dialogInput.value.trim() : true);
    };
  });
}
const askConfirm = async (opts) => (await openDialog(opts)) === true;
const askText = (opts) => openDialog({ input: '', ...opts });

function switchView(viewId) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  document.querySelectorAll('.nav-link').forEach((l) => { l.classList.remove('active'); l.removeAttribute('aria-current'); });
  const targetView = document.getElementById(viewId);
  if (targetView) targetView.classList.add('active');
  const targetTab = document.querySelector(`[data-view="${viewId}"]`);
  if (targetTab) { targetTab.classList.add('active'); targetTab.setAttribute('aria-current', 'page'); }

  if (viewId === 'adminView') loadAdminData();
  else if (viewId === 'settingsView') loadSettingsData();
  else if (viewId === 'tunnelsView') renderDesktopTunnels();
}

document.querySelectorAll('.header-nav .nav-link').forEach((link) => {
  link.addEventListener('click', () => switchView(link.getAttribute('data-view')));
});

document.getElementById('navBrand').addEventListener('click', () => switchView('devicesView'));

// -------------------------------------------------------------
// TOFU Host Key Store
// -------------------------------------------------------------
const browserKeyStore = {
  get(id) {
    try { return JSON.parse(localStorage.getItem('orbit_known_hosts') || '{}')[id] || null; } catch { return null; }
  },
  set(id, key) {
    try {
      const map = JSON.parse(localStorage.getItem('orbit_known_hosts') || '{}');
      map[id] = key;
      localStorage.setItem('orbit_known_hosts', JSON.stringify(map));
    } catch {}
  },
};

function promptTrustNewKey(pinned, presented) {
  return new Promise(async (resolve) => {
    el.hkPinnedFp.textContent = await fingerprint(pinned).catch(() => pinned.slice(0, 20));
    el.hkPresentedFp.textContent = await fingerprint(presented).catch(() => presented.slice(0, 20));
    el.hostKeyModal.classList.add('active');
    const cleanup = () => {
      el.hostKeyModal.classList.remove('active');
      el.btnAbortHostKey.onclick = null;
      el.btnTrustNewHostKey.onclick = null;
    };
    el.btnAbortHostKey.onclick = () => { cleanup(); resolve(false); };
    el.btnTrustNewHostKey.onclick = () => { cleanup(); resolve(true); };
  });
}

/**
 * Connects, unless the person closes the session screen first. In that case the
 * finished connection is dropped instead of staying open out of sight.
 */
async function connectForView(opts) {
  const attempt = {};
  state.connecting = attempt;
  const mux = await connectDeviceWithTofu(opts);
  if (state.connecting !== attempt) {
    mux.close('cancelled');
    return null;
  }
  state.connecting = null;
  return mux;
}

async function connectDeviceWithTofu(opts) {
  try {
    return await connectToDevice({
      ...opts,
      keyStore: browserKeyStore,
      client: { name: 'OrbitDesk Web', platform: navigator.platform || 'web', kind: window.desktop?.isDesktop ? 'desktop' : 'web' },
    });
  } catch (err) {
    if (err instanceof HostKeyChangedError) {
      const trust = await promptTrustNewKey(err.pinned, err.presented);
      if (!trust) throw new Error('Connection aborted — host identity key changed.');
      return connectToDevice({
        ...opts,
        keyStore: browserKeyStore,
        acceptNewKey: true,
        client: { name: 'OrbitDesk Web', platform: navigator.platform || 'web', kind: window.desktop?.isDesktop ? 'desktop' : 'web' },
      });
    }
    throw err;
  }
}

// -------------------------------------------------------------
// Authentication & Initialization
// -------------------------------------------------------------
async function init() {
  el.authServerInput.value = state.serverUrl;
  state.api = new OrbitApi(state.serverUrl, state.token);

  if (window.desktop?.isDesktop) {
    el.desktopTunnelsSection.hidden = false;
    el.authServerGroup.open = true;
    window.desktop.onTunnelEvent?.((ev) => {
      if (ev?.type === 'log') showToast(ev.message, 'info');
      renderDesktopTunnels();
    });
  }

  try {
    const config = await state.api.get('/api/config');
    state.publicUrl = config.publicUrl;
    if (config.setupRequired && !state.token) {
      setAuthModalMode('setup');
      showAuthModal();
      return;
    }
  } catch (err) {
    console.warn('Config fetch notice:', err.message);
  }

  if (state.token) {
    try {
      const { user } = await state.api.get('/api/me');
      handleAuthSuccess(user, state.token);
    } catch {
      localStorage.removeItem('orbit_token');
      state.token = null;
      showAuthModal();
    }
  } else {
    showAuthModal();
  }
}

function handleAuthSuccess(user, token) {
  state.user = user;
  state.token = token;
  localStorage.setItem('orbit_server', state.serverUrl);
  localStorage.setItem('orbit_token', token);
  state.api = new OrbitApi(state.serverUrl, token);

  el.userEmailText.textContent = user.email;
  el.userBadge.hidden = false;
  el.tabAdmin.hidden = user.role !== 'admin';

  if (window.desktop?.configureTunnels) {
    window.desktop.configureTunnels({ serverUrl: state.serverUrl, token }).catch(() => {});
  }

  hideAuthModal();
  connectControlSocket();
  loadDevices();
}

function connectControlSocket() {
  if (state.control) state.control.close();
  state.control = new ControlSocket(state.serverUrl, state.token, { WS: WebSocket });

  state.control.on('open', () => {
    console.log('[control] online');
  });

  state.control.on('presence', (p) => {
    const dev = state.devices.find((d) => d.id === p.deviceId);
    if (dev) {
      dev.online = p.online;
      dev.info = p.info || dev.info;
      dev.activeSessions = p.sessions;
      renderDevices();
      populateTunnelDevices();
    }
  });

  state.control.on('devices-changed', () => {
    loadDevices();
  });

  state.control.on('auth-failed', (err) => {
    localStorage.removeItem('orbit_token');
    state.token = null;
    state.user = null;
    window.desktop?.configureTunnels?.({ serverUrl: null, token: null }).catch(() => {});
    setAuthModalMode('login');
    authMessage(err || 'You were signed out. Sign in again.');
    showAuthModal();
  });

  state.control.on('close', () => {
    console.log('[control] offline');
  });
}

function showAuthModal() {
  el.authModal.classList.add('active');
  if (!el.authEmailInput.value) el.authEmailInput.focus();
}

function hideAuthModal() {
  el.authModal.classList.remove('active');
  el.authPasswordInput.value = '';
  el.authTotpInput.value = '';
}

function authMessage(text = '') {
  el.authError.textContent = text;
  el.authError.hidden = !text;
}

function setAuthModalMode(mode) {
  state.authMode = mode;
  const login = mode === 'login';
  const setup = mode === 'setup';
  el.authModalTitle.textContent = setup ? 'Set up this server' : login ? 'Sign in to OrbitDesk' : 'Create your account';
  el.authIntro.textContent = setup ? 'The first account runs the server: it can invite people and change its settings.' : '';
  el.authIntro.hidden = !setup;
  el.authNameGroup.hidden = login;
  el.authInviteGroup.hidden = mode !== 'register';
  el.authTotpGroup.hidden = true;
  el.authPasswordHint.hidden = login;
  el.authPasswordInput.autocomplete = login ? 'current-password' : 'new-password';
  el.btnToggleAuthMode.hidden = setup;
  el.btnToggleAuthMode.textContent = login ? 'I have an invite code' : 'I already have an account';
  el.btnSubmitAuth.textContent = login ? 'Sign in' : 'Create account';
  authMessage();
}

el.btnSignOut.addEventListener('click', async () => {
  try { await state.api?.post('/api/auth/logout', {}); } catch {}
  localStorage.removeItem('orbit_token');
  state.token = null;
  state.user = null;
  if (state.control) state.control.close();
  await window.desktop?.configureTunnels?.({ serverUrl: null, token: null }).catch(() => {});
  window.location.reload();
});

el.btnToggleAuthMode.addEventListener('click', () => {
  setAuthModalMode(state.authMode === 'login' ? 'register' : 'login');
});

async function submitAuth() {
  const server = (el.authServerInput.value.trim() || state.serverUrl).replace(/\/$/, '');
  const email = el.authEmailInput.value.trim();
  const password = el.authPasswordInput.value;
  const name = el.authNameInput.value.trim();
  const totp = el.authTotpInput.value.trim();
  const invite = el.authInviteInput.value.trim();

  state.serverUrl = server;
  state.api = new OrbitApi(server);

  authMessage();
  el.btnSubmitAuth.disabled = true;
  try {
    if (state.authMode === 'login') {
      const res = await state.api.post('/api/auth/login', { email, password, totp });
      if (res.needTotp) {
        el.authTotpGroup.hidden = false;
        el.authTotpInput.focus();
        return;
      }
      handleAuthSuccess(res.user, res.token);
    } else {
      const res = await state.api.post('/api/auth/register', { email, password, name, invite });
      handleAuthSuccess(res.user, res.token);
    }
  } catch (err) {
    authMessage(err.message);
  } finally {
    el.btnSubmitAuth.disabled = false;
  }
}

el.authForm.addEventListener('submit', (e) => { e.preventDefault(); submitAuth(); });

// -------------------------------------------------------------
// Computers
// -------------------------------------------------------------
async function loadDevices() {
  if (!state.api || !state.token) return;
  try {
    const { devices = [] } = await state.api.get('/api/devices');
    state.devices = devices;
    renderDevices();
    populateTunnelDevices();
  } catch (err) {
    showToast('Could not load your computers: ' + err.message, 'error');
  }
}

el.btnRefreshDevices.addEventListener('click', loadDevices);

const GB = 1024 ** 3;

function howLong(seconds) {
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h`;
  const days = Math.round(seconds / 86400);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** One line about a computer: what it runs and how busy it is, or how long it has been gone. */
function deviceFacts(d) {
  const info = d.info || {};
  const parts = [];
  const system = String(info.os || '').replace(/\s*\(.*\)$/, '');
  if (system) parts.push(system);
  if (d.online) {
    if (info.cpu !== undefined) parts.push(`CPU ${info.cpu}%`);
    if (info.memTotal && info.memFree !== undefined) parts.push(`${Math.round((info.memTotal - info.memFree) / GB)} of ${Math.round(info.memTotal / GB)} GB in use`);
    if (info.uptime) parts.push(`up\u00a0${howLong(info.uptime)}`);
  } else parts.push(d.lastSeen ? `offline since ${when(d.lastSeen)}` : 'offline');
  if (!d.owner) parts.push(`shared by ${d.ownerEmail}`);
  return parts.map((p) => p.replace(/(\d) (?=\S)/g, '$1\u00a0')).join(' · '); // keeps “9 h” on one line
}

const deviceRows = new Map(); // id -> { row, facts, look }

function deviceRow(d) {
  const act = (action) => () => handleDeviceAction(action, d.id);
  const facts = h('p', { class: 'pc-facts' }, deviceFacts(d));
  const more = d.owner && h('details', { class: 'more' },
    h('summary', { class: 'btn', 'aria-label': `More for ${d.name}` }, 'More'),
    h('div', {},
      h('button', { onclick: act('rename') }, 'Rename'),
      h('button', { onclick: act('share') }, 'Share'),
      h('button', { class: 'btn-danger', onclick: act('delete') }, 'Remove')));
  const row = h('article', { class: 'pc' },
    h('div', {},
      h('button', { class: `tape${d.online ? '' : ' off'}`, disabled: !d.online, title: d.online ? `Open ${d.name}` : null, onclick: act('desktop') }, d.name),
      facts),
    h('div', { class: 'pc-actions' },
      d.online && [
        h('button', { class: 'btn', onclick: act('desktop') }, 'Screen'),
        h('button', { class: 'btn', onclick: act('shell') }, 'Shell'),
        h('button', { class: 'btn', onclick: act('files') }, 'Files'),
      ],
      more || h('span', { class: 'more-gap' })));
  return { row, facts };
}

function renderDevices() {
  if (!state.devices.length) {
    deviceRows.clear();
    el.devicesList.replaceChildren(h('div', { class: 'pcs-empty' },
      h('p', {}, h('strong', {}, 'No computers here yet.')),
      h('p', { class: 'quiet' }, 'Install OrbitDesk Host on the computer you want to reach, then press Add a computer to connect the two.')));
    return;
  }
  // Status updates arrive every few seconds. Rebuild a row only when more than its
  // numbers changed, so an open menu or keyboard focus survives.
  const online = (d) => (d.online ? 0 : 1);
  const rows = [...state.devices].sort((a, b) => online(a) - online(b)).map((d) => {
    const look = JSON.stringify([d.name, !!d.online, d.owner]);
    let entry = deviceRows.get(d.id);
    if (entry?.look === look) entry.facts.textContent = deviceFacts(d);
    else { entry = { ...deviceRow(d), look }; deviceRows.set(d.id, entry); }
    return entry.row;
  });
  const shown = [...el.devicesList.children];
  if (rows.length !== shown.length || rows.some((r, i) => r !== shown[i])) el.devicesList.replaceChildren(...rows);
}

// A press outside an open "More" menu, or on something in it, closes it.
document.addEventListener('click', (e) => {
  for (const m of document.querySelectorAll('.more[open]')) if (!m.contains(e.target) || e.target.closest('.more > div')) m.open = false;
});

function handleDeviceAction(action, deviceId) {
  const device = state.devices.find((d) => d.id === deviceId);
  if (!device) return;

  if (action === 'desktop') startDesktopSession(device);
  else if (action === 'shell') startTerminalSession(device);
  else if (action === 'files') startFilesSession(device);
  else if (action === 'share') openShareModal(device);
  else if (action === 'rename') renameDevice(device);
  else if (action === 'delete') removeDevice(device);
}

// -------------------------------------------------------------
// Access password
// -------------------------------------------------------------
const knownPins = new Map(); // device id -> password that worked, kept until the page closes

/** Asks for a computer's access password, once: opening its shell or files afterwards doesn't ask again. */
function pinAsker(device) {
  let tried = false;
  return async (reason) => {
    if (!tried && knownPins.has(device.id)) { tried = true; return knownPins.get(device.id); }
    knownPins.delete(device.id);
    const pin = await promptHostPin(device, reason);
    tried = true;
    if (pin !== null) knownPins.set(device.id, pin);
    return pin;
  };
}

function promptHostPin(device, reason) {
  return new Promise((resolve) => {
    el.pinModalReason.textContent = reason || `Enter the access password that was chosen on ${device.name}.`;
    el.pinInput.value = '';
    el.pinModal.classList.add('active');
    el.pinInput.focus();
    const finish = (value) => {
      el.pinModal.classList.remove('active');
      el.pinForm.onsubmit = null;
      el.btnCancelPin.onclick = null;
      resolve(value);
    };
    el.pinForm.onsubmit = (e) => { e.preventDefault(); finish(el.pinInput.value); };
    el.btnCancelPin.onclick = () => finish(null);
  });
}

// -------------------------------------------------------------
// Remote Desktop Session
// -------------------------------------------------------------
const closedText = (device, reason) => (reason && !/^(closed|disconnected|bye)$/i.test(reason) ? `${device.name}: ${reason}` : `Disconnected from ${device.name}.`);

async function startDesktopSession(device) {
  el.remoteDesktopView.classList.add('active');
  el.sessionDeviceName.textContent = device.name;
  el.sessionTransportPill.textContent = '';
  el.sessionViewOnlyBadge.hidden = true;
  el.remoteDesktopView.classList.remove('view-only');
  el.selectDisplaySource.hidden = true;
  el.selectPowerAction.hidden = true;
  el.sessionStateText.textContent = 'Connecting…';
  resetScreen();

  try {
    const mux = await connectForView({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'desktop',
      askPin: pinAsker(device),
      onState: (s) => { if (/accept/i.test(s)) el.sessionStateText.textContent = `Waiting for someone at ${device.name} to allow this…`; },
    });
    if (!mux) return;

    const perms = mux.host?.permissions || {};
    state.activeSession = { mux, device, type: 'desktop', perms };
    el.sessionStateText.textContent = '';
    el.sessionTransportPill.textContent = 'Through the server, encrypted';

    const updatePermsUi = (p) => {
      state.activeSession.perms = p || {};
      el.sessionViewOnlyBadge.hidden = !!p?.control;
      el.remoteDesktopView.classList.toggle('view-only', !p?.control);
      el.selectPowerAction.hidden = !p?.power;
    };
    updatePermsUi(perms);

    mux.on('transport', (t) => {
      el.sessionTransportPill.textContent = t === 'p2p' ? 'Direct, encrypted' : 'Through the server, encrypted';
    });

    mux.on('json:' + CH.CTRL, (m) => {
      if (m.t === 'permissions') updatePermsUi(m.permissions);
    });

    mux.on('close', (reason) => {
      if (state.activeSession?.mux === mux) {
        showToast(closedText(device, reason));
        closeDesktopSession();
      }
    });

    if (mux.host?.sources?.length) {
      el.selectDisplaySource.innerHTML = '';
      for (const s of mux.host.sources) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name || `${s.rect.width} × ${s.rect.height}`;
        el.selectDisplaySource.appendChild(opt);
      }
      if (mux.host.sources.length > 1) el.selectDisplaySource.hidden = false;
      el.selectDisplaySource.onchange = async () => {
        try {
          await mux.request(CH.CTRL, { t: 'screen:switch', sourceId: el.selectDisplaySource.value });
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    }

    setupWebRtcViewer(mux);
    setupCanvasViewer(mux);
    setupInputHandlers(mux);
  } catch (err) {
    if (el.remoteDesktopView.classList.contains('active')) showToast(err.message, 'error');
    closeDesktopSession();
  }
}

async function setupWebRtcViewer(mux) {
  try {
    const iceRes = await state.api.get('/api/ice').catch(() => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }));
    const pc = new RTCPeerConnection({ iceServers: iceRes.iceServers || [] });
    if (!state.activeSession || state.activeSession.mux !== mux) { pc.close(); return; }
    state.activeSession.pc = pc;

    const dc = pc.createDataChannel('orbit-mux');
    mux.attachDataChannel(dc);

    pc.onicecandidate = (e) => {
      if (e.candidate && !mux.closed) mux.sendJson(CH.CTRL, { t: 'webrtc:candidate', candidate: e.candidate });
    };

    // If the direct link dies, go back to the relay's frames instead of
    // leaving the last video frame frozen on screen.
    pc.onconnectionstatechange = () => {
      if (pc.connectionState !== 'failed' || state.activeSession?.mux !== mux) return;
      el.remoteVideo.srcObject = null;
      el.remoteVideo.style.display = 'none';
    };

    pc.ontrack = (e) => {
      el.remoteVideo.srcObject = e.streams[0];
      el.remoteVideo.style.display = 'block';
      el.remoteCanvas.style.display = 'none';
      el.remoteVideo.play().catch(() => {});
    };

    const early = []; // candidates that arrive before the answer
    const addCandidate = (c) => pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    mux.on('json:' + CH.CTRL, async (m) => {
      if (pc.signalingState === 'closed') return;
      if (m.t === 'webrtc:answer') {
        await pc.setRemoteDescription(new RTCSessionDescription(m.sdp));
        early.splice(0).forEach(addCandidate);
      } else if (m.t === 'webrtc:candidate' && m.candidate) {
        if (pc.remoteDescription) addCandidate(m.candidate); else early.push(m.candidate);
      }
    });

    pc.addTransceiver('video', { direction: 'recvonly' });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    mux.sendJson(CH.CTRL, { t: 'webrtc:offer', sdp: offer });
  } catch (e) {
    console.warn('[webrtc viewer] fallback to relay:', e.message);
  }
}

function setupCanvasViewer(mux) {
  const ctx = el.remoteCanvas.getContext('2d');
  mux.on('bin:' + CH.SCREEN, (_frameId, data) => {
    if (el.remoteVideo.style.display === 'block' && el.remoteVideo.videoWidth > 0) return;

    el.remoteCanvas.style.display = 'block';
    el.remoteVideo.style.display = 'none';

    const blob = new Blob([data], { type: 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      el.remoteCanvas.width = img.width;
      el.remoteCanvas.height = img.height;
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  });
}

/** Opens the phone's keyboard and types what it produces on the remote PC. */
function setupRemoteTyping(sendEvent) {
  const box = el.remoteTextInput;
  // Phones send no event for backspace in an empty box, so keep it filled.
  const FILLER = ' '.repeat(40);
  let last = FILLER;
  const refill = () => { box.value = FILLER; last = FILLER; box.setSelectionRange(FILLER.length, FILLER.length); };

  el.btnRemoteKeyboard.onclick = () => {
    if (document.activeElement === box) { box.blur(); return; }
    refill();
    box.focus();
  };
  // Keep the box focused when its own button is pressed, so the click can close it.
  el.btnRemoteKeyboard.onpointerdown = (e) => e.preventDefault();
  box.onfocus = () => el.btnRemoteKeyboard.classList.add('active');
  box.onblur = () => el.btnRemoteKeyboard.classList.remove('active');

  box.oninput = (e) => {
    const events = textEdits(last, box.value);
    if (events.length) sendEvent(events);
    last = box.value;
    // Not while a word is still being composed: that would cancel it.
    if (!e.isComposing && (last.length < 8 || last.length > 400 || last.endsWith('\n'))) refill();
  };
  // Keys that don't type anything (arrows, Esc, F-keys, shortcuts) go through as keys.
  const isPlainText = (e) => !e.code || e.isComposing || e.key === 'Backspace' || e.key === 'Unidentified'
    || (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey);
  box.onkeydown = (e) => { if (!isPlainText(e)) { e.preventDefault(); sendEvent(['kd', e.code]); } };
  box.onkeyup = (e) => { if (!isPlainText(e)) { e.preventDefault(); sendEvent(['ku', e.code]); } };

  return () => {
    box.blur();
    for (const k of ['oninput', 'onfocus', 'onblur', 'onkeydown', 'onkeyup']) box[k] = null;
    el.btnRemoteKeyboard.onclick = null;
    el.btnRemoteKeyboard.onpointerdown = null;
    el.btnRemoteKeyboard.classList.remove('active');
  };
}

function setupInputHandlers(mux) {
  const target = el.desktopStage;
  let lastMoveSent = 0;

  function canControl() {
    return !!state.activeSession && state.activeSession.mux === mux && !mux.closed && state.activeSession.perms?.control !== false;
  }

  function sendEvent(ev) {
    if (!canControl()) return;
    mux.sendJson(CH.INPUT, ev);
  }

  function getCoords(clientX, clientY) {
    const activeEl = el.remoteVideo.style.display === 'block' ? el.remoteVideo : el.remoteCanvas;
    const r = activeEl.getBoundingClientRect();
    if (!r.width || !r.height) return { x: 0.5, y: 0.5 };
    const x = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    const y = Math.max(0, Math.min(1, (clientY - r.top) / r.height));
    return { x, y };
  }

  target.onmousemove = (e) => {
    const now = performance.now();
    if (now - lastMoveSent < 16) return;
    lastMoveSent = now;
    const { x, y } = getCoords(e.clientX, e.clientY);
    sendEvent(['m', x, y]);
  };

  target.onmousedown = (e) => {
    if (e.button < 0 || e.button > 4) return;
    const { x, y } = getCoords(e.clientX, e.clientY);
    sendEvent([['m', x, y], ['d', e.button]]);
  };

  target.onmouseup = (e) => {
    if (e.button < 0 || e.button > 4) return;
    const { x, y } = getCoords(e.clientX, e.clientY);
    sendEvent([['m', x, y], ['u', e.button]]);
  };

  target.oncontextmenu = (e) => e.preventDefault();

  target.onwheel = (e) => {
    e.preventDefault();
    sendEvent(['w', Math.round(-e.deltaY * 1.2), Math.round(e.deltaX * 1.2)]);
  };

  // preventDefault() stops the browser from repeating every tap as a mouse click.
  const touch = createTouchInput({ send: sendEvent, toRemote: getCoords });
  target.ontouchstart = (e) => { e.preventDefault(); touch.start(e.touches); };
  target.ontouchmove = (e) => {
    e.preventDefault();
    const now = performance.now();
    if (now - lastMoveSent < 16) return;
    lastMoveSent = now;
    touch.move(e.touches);
  };
  target.ontouchend = (e) => { e.preventDefault(); touch.end(e.touches.length, e.changedTouches[0]); };
  target.ontouchcancel = (e) => touch.end(e.touches.length);

  const stopTyping = setupRemoteTyping(sendEvent);

  const onKeyDown = (e) => {
    if (!canControl() || state.activeSession.type !== 'desktop') return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    e.preventDefault();
    if (e.code) sendEvent(['kd', e.code]);
  };

  const onKeyUp = (e) => {
    if (!canControl() || state.activeSession.type !== 'desktop') return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    e.preventDefault();
    if (e.code) sendEvent(['ku', e.code]);
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  if (state.activeSession) {
    state.activeSession.cleanupInput = () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      target.onmousemove = null;
      target.onmousedown = null;
      target.onmouseup = null;
      target.oncontextmenu = null;
      target.onwheel = null;
      target.ontouchstart = null;
      target.ontouchmove = null;
      target.ontouchend = null;
      target.ontouchcancel = null;
      stopTyping();
      el.selectDisplaySource.onchange = null;
    };
  }

  document.querySelectorAll('.vk-key').forEach((btn) => {
    btn.onclick = () => {
      const vk = btn.getAttribute('data-vk');
      if (vk === 'cad') {
        sendEvent(['combo', ['ControlLeft', 'AltLeft', 'Delete']]);
      } else if (vk === 'win') {
        sendEvent(['combo', ['MetaLeft']]);
      } else if (vk === 'alttab') {
        sendEvent(['combo', ['AltLeft', 'Tab']]);
      } else {
        const keyMap = {
          esc: 'Escape',
          tab: 'Tab',
          enter: 'Enter',
          backspace: 'Backspace',
          up: 'ArrowUp',
          down: 'ArrowDown',
          left: 'ArrowLeft',
          right: 'ArrowRight',
        };
        const code = keyMap[vk];
        if (code) sendEvent([['kd', code], ['ku', code]]);
      }
    };
  });
}

/** Forget the last picture so it can't show up in the next session. */
function resetScreen() {
  el.remoteVideo.srcObject = null;
  el.remoteVideo.style.display = 'none';
  el.remoteCanvas.style.display = 'none';
  el.remoteCanvas.width = el.remoteCanvas.width; // clears it
}

function closeDesktopSession() {
  const s = state.activeSession;
  state.activeSession = null;
  state.connecting = null;
  s?.cleanupInput?.();
  if (s?.mux) s.mux.close();
  if (s?.pc) s.pc.close();
  resetScreen();
  el.remoteDesktopView.classList.remove('active');
}

el.btnDisconnectDesktop.addEventListener('click', closeDesktopSession);

el.btnToggleFullscreen.addEventListener('click', () => {
  if (!document.fullscreenElement) el.remoteDesktopView.requestFullscreen?.();
  else document.exitFullscreen?.();
});

el.btnSyncClipboard.addEventListener('click', async () => {
  if (!state.activeSession?.mux) return;
  try {
    const text = await navigator.clipboard.readText();
    await state.activeSession.mux.request(CH.CTRL, { t: 'clipboard:write', text });
    showToast('Your clipboard is now on the remote PC.');
  } catch (err) {
    showToast(err.message || 'This browser blocked reading the clipboard.', 'error');
  }
});

el.btnGetClipboard.addEventListener('click', async () => {
  if (!state.activeSession?.mux) return;
  try {
    const res = await state.activeSession.mux.request(CH.CTRL, { t: 'clipboard:read' });
    const text = res.text || '';
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied from the remote PC.');
    } catch {
      showToast(text ? `On the remote clipboard: ${text.slice(0, 80)}` : 'The remote clipboard is empty.');
    }
  } catch (err) {
    showToast(err.message || 'Could not read the remote clipboard.', 'error');
  }
});

el.selectPowerAction.addEventListener('change', async (e) => {
  const action = e.target.value;
  e.target.value = '';
  if (!action || !state.activeSession?.mux) return;
  if (action === 'restart' || action === 'shutdown') {
    const verb = action === 'restart' ? 'Restart' : 'Shut down';
    const sure = await askConfirm({
      title: `${verb} this computer?`, message: 'Unsaved work on it will be lost.', ok: verb, danger: true,
    });
    if (!sure || !state.activeSession?.mux) return;
  }
  try {
    await state.activeSession.mux.request(CH.CTRL, { t: 'power', action });
    showToast({ lock: 'Locked.', sleep: 'Going to sleep.', restart: 'Restarting in 10 seconds.', shutdown: 'Shutting down in 10 seconds.' }[action]);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// -------------------------------------------------------------
// Remote Terminal Shell Session
// -------------------------------------------------------------
async function startTerminalSession(device) {
  el.remoteTerminalView.classList.add('active');
  el.termDeviceName.textContent = device.name;
  el.terminalContainer.replaceChildren(h('p', { class: 'quiet' }, `Connecting to ${device.name}…`));

  try {
    const mux = await connectForView({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'shell',
      askPin: pinAsker(device),
    });
    if (!mux) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: "'Cascadia Mono', Consolas, Menlo, monospace",
      theme: { background: '#101213', foreground: '#eff1f2', cursor: '#eff1f2', selectionBackground: '#4a5259' },
    });
    el.terminalContainer.replaceChildren();
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el.terminalContainer);
    fit.fit();

    const isWin = mux.host?.platform === 'win32';
    el.selectShellType.innerHTML = isWin
      ? '<option value="powershell.exe">PowerShell</option><option value="cmd.exe">Command Prompt</option><option value="bash">Bash (WSL)</option>'
      : '<option value="">Default shell</option><option value="/bin/bash">Bash</option><option value="/bin/sh">sh</option><option value="/bin/zsh">Zsh</option>';

    let streamId = mux.nextStreamId();
    state.activeSession = { mux, device, type: 'shell', term, get streamId() { return streamId; } };

    const openShellStream = async (shellVal) => {
      streamId = mux.nextStreamId();
      await mux.request(CH.TERM, { t: 'open', sid: streamId, cols: term.cols, rows: term.rows, shell: shellVal || undefined });
    };

    // Listen before opening, or the shell's first lines can be missed.
    mux.on('bin:' + CH.TERM, (sid, chunk) => {
      if (sid === streamId) term.write(chunk);
    });

    mux.on('json:' + CH.TERM, (m) => {
      if (m.t === 'exit' && m.sid === streamId) {
        term.writeln(m.reason === 'disabled'
          ? '\r\n[Shell access was turned off on that computer]'
          : `\r\n[The shell ended with code ${m.code ?? 0}]`);
      }
    });

    await openShellStream(el.selectShellType.value);

    el.selectShellType.onchange = async () => {
      try {
        mux.sendJson(CH.TERM, { t: 'close', sid: streamId });
        term.clear();
        await openShellStream(el.selectShellType.value);
        term.focus();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    term.onData((data) => {
      if (!mux.closed) mux.sendBin(CH.TERM, streamId, new TextEncoder().encode(data));
    });

    mux.on('close', (reason) => {
      if (state.activeSession?.mux === mux) {
        showToast(closedText(device, reason));
        closeTerminalSession();
      }
    });

    const onResize = () => {
      fit.fit();
      if (!mux.closed) {
        mux.sendJson(CH.TERM, { t: 'resize', sid: streamId, cols: term.cols, rows: term.rows });
      }
    };
    window.addEventListener('resize', onResize);
    state.activeSession.cleanupTerm = () => {
      window.removeEventListener('resize', onResize);
      el.selectShellType.onchange = null;
      if (!mux.closed) mux.sendJson(CH.TERM, { t: 'close', sid: streamId });
      term.dispose();
    };
    term.focus();
  } catch (err) {
    if (el.remoteTerminalView.classList.contains('active')) showToast(err.message, 'error');
    closeTerminalSession();
  }
}

function closeTerminalSession() {
  const s = state.activeSession;
  state.activeSession = null;
  state.connecting = null;
  s?.cleanupTerm?.();
  if (s?.mux) s.mux.close();
  el.remoteTerminalView.classList.remove('active');
}

el.btnDisconnectTerminal.addEventListener('click', closeTerminalSession);

// -------------------------------------------------------------
// Remote File Manager Session
// -------------------------------------------------------------
let currentRemotePath = '/';
let remotePathSep = '/';

function joinRemotePath(base, name) {
  if (!base || base === remotePathSep) return remotePathSep === '\\' ? `\\${name}` : `/${name}`;
  const clean = base.endsWith(remotePathSep) ? base.slice(0, -1) : base;
  return `${clean}${remotePathSep}${name}`;
}

function parentRemotePath(p) {
  if (remotePathSep === '\\') {
    if (/^[A-Za-z]:\\?$/.test(p)) return p.slice(0, 2) + '\\';
    const parts = p.replace(/\\+$/, '').split('\\');
    if (parts.length <= 1) return parts[0] + '\\';
    parts.pop();
    return parts.length === 1 ? parts[0] + '\\' : parts.join('\\');
  }
  const clean = p.replace(/\/+$/, '');
  if (!clean || clean === '/') return '/';
  const idx = clean.lastIndexOf('/');
  return idx <= 0 ? '/' : clean.slice(0, idx);
}

const fileMessage = (text) => el.fileTableBody.replaceChildren(h('tr', {}, h('td', { colspan: 4 }, text)));

async function startFilesSession(device) {
  el.remoteFilesView.classList.add('active');
  el.filesDeviceName.textContent = device.name;
  fileMessage(`Connecting to ${device.name}…`);

  try {
    const mux = await connectForView({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'files',
      askPin: pinAsker(device),
    });
    if (!mux) return;

    state.activeSession = { mux, device, type: 'files' };
    mux.on('close', (reason) => {
      if (state.activeSession?.mux === mux) {
        showToast(closedText(device, reason));
        closeFilesSession();
      }
    });

    const driveRes = await mux.request(CH.FILES, { t: 'drives' }).catch(() => ({ drives: ['/'], sep: '/' }));
    remotePathSep = driveRes.sep || (mux.host?.platform === 'win32' ? '\\' : '/');

    el.selectDrive.innerHTML = '';
    const drives = driveRes.drives?.length ? driveRes.drives : [remotePathSep];
    for (const d of drives) {
      const opt = document.createElement('option');
      opt.value = d;
      opt.textContent = d;
      el.selectDrive.appendChild(opt);
    }

    currentRemotePath = driveRes.home || drives[0] || remotePathSep;
    await loadRemoteDirectory(currentRemotePath);
  } catch (err) {
    if (el.remoteFilesView.classList.contains('active')) showToast(err.message, 'error');
    closeFilesSession();
  }
}

async function loadRemoteDirectory(dirPath) {
  if (!state.activeSession?.mux) return;
  el.filePathInput.value = dirPath;
  fileMessage('Loading…');

  try {
    const res = await state.activeSession.mux.request(CH.FILES, { t: 'list', path: dirPath });
    currentRemotePath = res.path || dirPath;
    el.filePathInput.value = currentRemotePath;
    if (!res.items || !res.items.length) { fileMessage('This folder is empty.'); return; }
    const sorted = [...res.items].sort((a, b) => (b.isDir ? 1 : 0) - (a.isDir ? 1 : 0) || a.name.localeCompare(b.name));
    el.fileTableBody.replaceChildren(...sorted.map(fileRow));
  } catch (err) {
    fileMessage(`Could not open this folder. ${err.message}`);
  }
}

function fileRow(item) {
  const change = (request) => async () => {
    try {
      const m = await request();
      if (!m) return;
      await state.activeSession?.mux.request(CH.FILES, m);
      loadRemoteDirectory(currentRemotePath);
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
  const rename = change(async () => {
    const name = await askText({ title: 'Rename', input: item.name, ok: 'Rename' });
    return name && name !== item.name ? { t: 'rename', from: item.path, to: joinRemotePath(currentRemotePath, name) } : null;
  });
  const remove = change(async () => (await askConfirm({ title: `Delete ${item.name}?`, message: 'It goes to the recycle bin on that computer.', ok: 'Delete', danger: true })
    ? { t: 'delete', path: item.path, trash: true } : null));
  const name = item.isDir
    ? h('button', { class: 'link', onclick: () => loadRemoteDirectory(item.path) }, item.name)
    : item.name;
  return h('tr', { class: item.isDir ? 'folder' : null, onclick: (e) => { if (item.isDir && !e.target.closest('button')) loadRemoteDirectory(item.path); } },
    h('td', {}, name),
    h('td', { class: 'num' }, item.isDir ? '' : formatBytes(item.size)),
    h('td', {}, item.mtime ? when(item.mtime) : ''),
    h('td', {},
      !item.isDir && h('button', { class: 'link', onclick: () => downloadRemoteFile(item.path, item.name) }, 'Download'),
      h('button', { class: 'link', onclick: rename }, 'Rename'),
      h('button', { class: 'link bad', onclick: remove }, 'Delete')));
}

async function downloadRemoteFile(remotePath, fileName) {
  const mux = state.activeSession?.mux;
  if (!mux) return;
  showToast(`Downloading ${fileName}…`);
  const sid = mux.nextStreamId();
  const chunks = [];

  const cleanup = () => {
    mux.off('bin:' + CH.FILES, onBin);
    mux.off('json:' + CH.FILES, onJson);
    mux.off('close', onClose);
  };

  const onBin = (id, chunk) => {
    if (id === sid) chunks.push(chunk);
  };
  const onJson = (m) => {
    if (m.sid !== sid) return;
    if (m.t === 'download:end') {
      cleanup();
      const url = URL.createObjectURL(new Blob(chunks));
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast(`Downloaded ${fileName}.`);
    } else if (m.t === 'download:error') {
      cleanup();
      showToast(m.error || `Could not download ${fileName}.`, 'error');
    }
  };
  const onClose = () => cleanup();

  mux.on('bin:' + CH.FILES, onBin);
  mux.on('json:' + CH.FILES, onJson);
  mux.on('close', onClose);

  try {
    await mux.request(CH.FILES, { t: 'download:start', sid, path: remotePath });
  } catch (err) {
    cleanup();
    showToast(`Could not download ${fileName}. ${err.message}`, 'error');
  }
}

async function uploadLocalFile(file) {
  const mux = state.activeSession?.mux;
  if (!file || !mux) return;
  showToast(`Uploading ${file.name}…`);
  const sid = mux.nextStreamId();
  const destPath = joinRemotePath(currentRemotePath, file.name);
  try {
    await mux.request(CH.FILES, { t: 'upload:start', sid, path: destPath });
    const buffer = await file.arrayBuffer();
    for (let i = 0; i < buffer.byteLength; i += CHUNK_SIZE) {
      if (mux.closed) throw new Error('Connection closed during upload');
      const slice = buffer.slice(i, i + CHUNK_SIZE);
      mux.sendBin(CH.FILES, sid, new Uint8Array(slice));
      await mux.drain();
    }
    await mux.request(CH.FILES, { t: 'upload:end', sid });
    showToast(`Uploaded ${file.name}.`);
  } catch (err) {
    showToast(`Could not upload ${file.name}. ${err.message}`, 'error');
  }
}

el.btnFileUp.addEventListener('click', () => {
  currentRemotePath = parentRemotePath(currentRemotePath);
  loadRemoteDirectory(currentRemotePath);
});

el.btnFileRefresh.addEventListener('click', () => loadRemoteDirectory(currentRemotePath));

el.filePathInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    currentRemotePath = el.filePathInput.value.trim() || currentRemotePath;
    loadRemoteDirectory(currentRemotePath);
  }
});

el.btnFileMkdir.addEventListener('click', async () => {
  const name = await askText({ title: 'New folder', ok: 'Create' });
  if (!name || !state.activeSession?.mux) return;
  try {
    await state.activeSession.mux.request(CH.FILES, { t: 'mkdir', path: joinRemotePath(currentRemotePath, name) });
    loadRemoteDirectory(currentRemotePath);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.selectDrive.addEventListener('change', (e) => {
  currentRemotePath = e.target.value;
  loadRemoteDirectory(currentRemotePath);
});

el.btnTriggerUpload.addEventListener('click', () => el.fileUploadInput.click());

el.fileUploadInput.addEventListener('change', async (e) => {
  const files = [...(e.target.files || [])];
  e.target.value = '';
  for (const file of files) await uploadLocalFile(file);
  if (files.length) loadRemoteDirectory(currentRemotePath);
});

el.fileDropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  el.fileDropZone.classList.add('drag-over');
});
el.fileDropZone.addEventListener('dragleave', () => {
  el.fileDropZone.classList.remove('drag-over');
});
el.fileDropZone.addEventListener('drop', async (e) => {
  e.preventDefault();
  el.fileDropZone.classList.remove('drag-over');
  const files = [...(e.dataTransfer?.files || [])];
  for (const file of files) await uploadLocalFile(file);
  if (files.length) loadRemoteDirectory(currentRemotePath);
});

function closeFilesSession() {
  const s = state.activeSession;
  state.activeSession = null;
  state.connecting = null;
  if (s?.mux) s.mux.close();
  el.remoteFilesView.classList.remove('active');
}

el.btnDisconnectFiles.addEventListener('click', closeFilesSession);

// -------------------------------------------------------------
// Desktop Native Tunnels (Electron Client)
// -------------------------------------------------------------
function populateTunnelDevices() {
  if (!el.tunnelDeviceSelect) return;
  const prev = el.tunnelDeviceSelect.value;
  el.tunnelDeviceSelect.innerHTML = '';
  for (const d of state.devices) {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = `${d.name}${d.online ? '' : ' (offline)'}`;
    opt.disabled = !d.online;
    el.tunnelDeviceSelect.appendChild(opt);
  }
  if (prev) el.tunnelDeviceSelect.value = prev;
}

async function renderDesktopTunnels() {
  if (!window.desktop?.isDesktop) return;
  populateTunnelDevices();
  try {
    const list = await window.desktop.listTunnels();
    el.desktopTunnelsList.replaceChildren(...(list.length ? list.map((t) => h('div', {},
      h('span', {}, h('code', {}, `127.0.0.1:${t.localPort}`), ' goes to ', h('code', {}, t.target), ' on ', h('span', { class: 'tape' }, t.deviceName)),
      h('button', { class: 'btn btn-small btn-danger', onclick: async () => { await window.desktop.stopTunnel(t.id); renderDesktopTunnels(); } }, 'Close')))
      : ['No tunnels open.']));
  } catch {}
}

el.btnStartDesktopTunnel?.addEventListener('click', async () => {
  if (!window.desktop?.startTunnel) return;
  const deviceId = el.tunnelDeviceSelect.value;
  const dev = state.devices.find((d) => d.id === deviceId);
  if (!dev) return showToast('Pick a computer that is online.', 'error');
  const target = el.tunnelTargetInput.value.trim() || '127.0.0.1:22';
  const localPort = Number(el.tunnelLocalPortInput.value) || 0;
  try {
    const res = await window.desktop.startTunnel({ deviceId, deviceName: dev.name, target, localPort });
    showToast(`Tunnel open on 127.0.0.1:${res.localPort}.`);
    renderDesktopTunnels();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// -------------------------------------------------------------
// Adding, sharing, renaming and removing computers
// -------------------------------------------------------------
async function newLinkCode() {
  el.linkCodeExpiry.textContent = '';
  try {
    const res = await state.api.post('/api/devices/enroll-code', {});
    el.linkCodeDisplay.textContent = res.code;
    el.linkCodeExpiry.textContent = `Works once, until ${new Date(res.expires).toLocaleTimeString([], { timeStyle: 'short' })}.`;
  } catch (err) {
    el.linkCodeExpiry.textContent = err.message;
  }
}

el.btnAddDeviceModal.addEventListener('click', async () => {
  el.linkServerText.textContent = state.publicUrl || state.serverUrl;
  el.linkCodeDisplay.textContent = '········';
  el.linkDeviceModal.classList.add('active');
  newLinkCode();
  try {
    const { files = [] } = await state.api.get('/api/downloads');
    const host = files.find((f) => f.kind === 'host');
    el.linkHostDownload.hidden = !host;
    if (host) el.linkHostDownloadLink.href = state.serverUrl + host.url;
  } catch { el.linkHostDownload.hidden = true; }
});
el.btnCloseLinkModalBtn.addEventListener('click', () => el.linkDeviceModal.classList.remove('active'));
el.btnGenerateLinkCode.addEventListener('click', newLinkCode);
el.btnCopyLinkCode.addEventListener('click', () => copyText(el.linkCodeDisplay.textContent, 'Code copied.'));

let sharingDevice = null;
async function loadDeviceShares(deviceId) {
  try {
    const { shares = [] } = await state.api.get(`/api/devices/${deviceId}/shares`);
    el.existingSharesList.replaceChildren(...(shares.length ? shares.map((s) => h('div', {},
      h('span', {}, s.name || s.email, s.name && h('small', {}, s.email)),
      h('button', { class: 'btn btn-small btn-danger', onclick: async () => {
        try {
          await state.api.del(`/api/devices/${deviceId}/shares/${s.id}`);
          loadDeviceShares(deviceId);
        } catch (err) { showToast(err.message, 'error'); }
      } }, 'Stop sharing')))
      : [h('span', { class: 'quiet' }, 'Only you can open it right now.')]));
  } catch (err) {
    el.existingSharesList.textContent = err.message;
  }
}

function openShareModal(device) {
  sharingDevice = device;
  el.shareModalTitle.textContent = `Share ${device.name}`;
  el.shareEmailInput.value = '';
  el.existingSharesList.textContent = 'Loading…';
  el.shareDeviceModal.classList.add('active');
  el.shareEmailInput.focus();
  loadDeviceShares(device.id);
}

el.btnCancelShare.addEventListener('click', () => el.shareDeviceModal.classList.remove('active'));

el.btnConfirmShare.addEventListener('click', async () => {
  const email = el.shareEmailInput.value.trim();
  if (!email || !sharingDevice) return;
  try {
    await state.api.post(`/api/devices/${sharingDevice.id}/shares`, { email });
    el.shareEmailInput.value = '';
    loadDeviceShares(sharingDevice.id);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function renameDevice(device) {
  const name = await askText({ title: `Rename ${device.name}`, input: device.name, ok: 'Rename' });
  if (!name || name === device.name) return;
  try {
    await state.api.patch(`/api/devices/${device.id}`, { name: name.slice(0, 60) });
    loadDevices();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function removeDevice(device) {
  const sure = await askConfirm({
    title: `Remove ${device.name}?`, message: 'You can add it again later with a new code.', ok: 'Remove', danger: true,
  });
  if (!sure) return;
  try {
    await state.api.del(`/api/devices/${device.id}`);
    loadDevices();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// -------------------------------------------------------------
// Server page (admins)
// -------------------------------------------------------------
const AUDIT_TEXT = {
  login: 'signed in', 'login.failed': 'failed to sign in', 'account.created': 'created an account',
  'device.enrolled': 'added', 'device.online': 'came online', 'device.removed': 'removed', 'device.unlinked': 'was unlinked from its own side',
  'device.shared': 'shared', 'device.unshared': 'stopped sharing',
  'session.requested': 'asked to open', 'session.connected': 'connected to', 'session.rejected': 'was refused by',
  'session.closed': 'disconnected from', 'session.ended': 'disconnected from',
};

function auditRows(events, withPerson) {
  if (!events.length) return [h('span', {}, 'Nothing yet.')];
  return events.flatMap((a) => [h('time', {}, when(a.ts)), h('span', {}, auditText(a, withPerson))]);
}

function auditText(a, withPerson) {
  const what = AUDIT_TEXT[a.event] || String(a.event || 'event').replace(/\./g, ' ');
  const device = a.device_name || a.detail?.name || '';
  const itself = /^device\.(online|unlinked)$/.test(a.event);
  const words = itself ? [device, what] : [withPerson && (a.email || a.user_id || 'Someone'), what, device];
  const text = `${words.filter(Boolean).join(' ')}${a.ip ? ` (${a.ip})` : ''}`;
  return text[0].toUpperCase() + text.slice(1);
}

function userRow(u) {
  const change = (fn) => async () => {
    try { if (await fn() !== false) loadAdminData(); } catch (err) { showToast(err.message, 'error'); }
  };
  const self = u.id === state.user.id;
  const facts = [u.email, u.role === 'admin' && 'admin', `${u.devices || 0} computer${u.devices === 1 ? '' : 's'}`, u.disabled && 'blocked'].filter(Boolean).join(' · ');
  return h('div', {},
    h('span', {}, u.name || u.email, self && ' (you)', h('small', {}, facts)),
    !self && h('details', { class: 'more' },
      h('summary', { class: 'btn btn-small', 'aria-label': `Change ${u.email}` }, 'Change'),
      h('div', {},
        h('button', { onclick: change(() => state.api.patch(`/api/admin/users/${u.id}`, { role: u.role === 'admin' ? 'user' : 'admin' })) }, u.role === 'admin' ? 'Remove admin rights' : 'Make admin'),
        h('button', { onclick: change(() => state.api.patch(`/api/admin/users/${u.id}`, { disabled: !u.disabled })) }, u.disabled ? 'Unblock' : 'Block'),
        h('button', { class: 'btn-danger', onclick: change(async () => {
          const sure = await askConfirm({ title: `Delete ${u.email}?`, message: 'Their computers are removed from this server too.', ok: 'Delete', danger: true });
          if (!sure) return false;
          return state.api.del(`/api/admin/users/${u.id}`);
        }) }, 'Delete'))));
}

async function loadAdminData() {
  if (!state.api || state.user?.role !== 'admin') return;
  try {
    const [settingsRes, usersRes, invitesRes, auditsRes] = await Promise.all([
      state.api.get('/api/admin/settings'),
      state.api.get('/api/admin/users'),
      state.api.get('/api/admin/invites'),
      state.api.get('/api/admin/audit'),
    ]);

    const st = settingsRes.stats || {};
    const count = (n, one, many = one + 's') => `${n ?? 0} ${n === 1 ? one : many}`;
    el.adminStatsGrid.textContent = `${count(st.users, 'person', 'people')}, ${count(st.devices, 'computer')} (${st.onlineDevices ?? 0} online), ${count(st.activeSessions, 'session')} open right now.`;

    el.adminServerName.value = settingsRes.serverName || 'OrbitDesk';
    el.adminRegistrationMode.value = settingsRes.registration || 'invite';

    el.adminUsersList.replaceChildren(...(usersRes.users || []).map(userRow));

    el.adminInvitesList.replaceChildren(...(invitesRes.invites || []).map((inv) => {
      const status = inv.used_by_email ? `Used by ${inv.used_by_email}`
        : inv.expires_at < Date.now() ? 'Expired' : `Not used yet, valid until ${new Date(inv.expires_at).toLocaleDateString()}`;
      return h('div', {},
        h('span', {}, inv.note || 'Invite', inv.role === 'admin' && ' (admin)', h('small', {}, status)),
        h('button', { class: 'btn btn-small', onclick: async () => {
          try { await state.api.del(`/api/admin/invites/${inv.id}`); loadAdminData(); } catch (err) { showToast(err.message, 'error'); }
        } }, inv.used_by_email || inv.expires_at < Date.now() ? 'Clear' : 'Cancel'));
    }));

    const events = auditsRes.events || [];
    el.adminAuditLogs.replaceChildren(...auditRows(events, true));
  } catch (err) {
    showToast('Could not load the server page: ' + err.message, 'error');
  }
}

el.btnSaveAdminSettings.addEventListener('click', async () => {
  try {
    await state.api.put('/api/admin/settings', {
      serverName: el.adminServerName.value.trim(),
      registration: el.adminRegistrationMode.value,
    });
    showToast('Saved.');
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnCreateInviteModal.addEventListener('click', async () => {
  try {
    const inv = await state.api.post('/api/admin/invites', {
      role: el.inviteRoleSelect.value,
      days: Number(el.inviteDaysInput.value) || 7,
      note: el.inviteNoteInput.value.trim(),
    });
    el.newInviteCodeText.textContent = inv.code;
    el.newInviteResult.hidden = false;
    el.inviteNoteInput.value = '';
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnCopyNewInvite.addEventListener('click', () => copyText(el.newInviteCodeText.textContent, 'Invite code copied.'));

// -------------------------------------------------------------
// Account page
// -------------------------------------------------------------
function renderTotpSection() {
  const code = () => h('input', { type: 'text', class: 'mono', inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code' });
  const field = (label, input) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
  const attempt = (fn) => async () => { try { await fn(); } catch (err) { showToast(err.message, 'error'); } };

  if (state.user?.totpEnabled) {
    const password = h('input', { type: 'password', autocomplete: 'current-password' });
    const current = code();
    el.totpSection.replaceChildren(
      h('p', { class: 'quiet' }, 'On. Signing in needs a code from your authenticator app.'),
      h('details', { class: 'spaced' }, h('summary', {}, 'Turn it off'),
        h('div', { class: 'spaced' }, field('Password', password), field('Current code', current),
          h('button', { type: 'button', class: 'btn btn-danger', onclick: attempt(async () => {
            await state.api.post('/api/me/totp/disable', { password: password.value, code: current.value.trim() });
            state.user.totpEnabled = false;
            renderTotpSection();
          }) }, 'Turn off'))));
    return;
  }
  el.totpSection.replaceChildren(
    h('p', { class: 'quiet' }, 'Off. Turn it on if this server can be reached from the internet: a stolen password is then not enough to get in.'),
    h('button', { type: 'button', class: 'btn spaced', onclick: attempt(async () => {
      const res = await state.api.post('/api/me/totp/setup', {});
      const first = code();
      el.totpSection.replaceChildren(
        h('p', {}, 'Scan this with an authenticator app, then type the code it shows.'),
        h('img', { class: 'spaced', src: res.qr, alt: 'QR code for your authenticator app', width: 180, height: 180 }),
        h('p', { class: 'hint' }, 'Or enter this key by hand: ', h('code', {}, res.secret)),
        h('div', { class: 'spaced' }, field('Code', first)),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: attempt(async () => {
          await state.api.post('/api/me/totp/enable', { code: first.value.trim() });
          state.user.totpEnabled = true;
          renderTotpSection();
        }) }, 'Turn on'));
    }) }, 'Set up'));
}

/** "Chrome on Windows" instead of the browser's whole user-agent string. */
function clientName(ua) {
  const s = String(ua || '');
  if (!/Mozilla/.test(s)) return s || 'Unknown app';
  const browser = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(([k]) => s.includes(k))?.[1] || 'Browser';
  const system = [['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', 'Android'], ['Windows', 'Windows'], ['Mac OS', 'Mac'], ['Linux', 'Linux']].find(([k]) => s.includes(k))?.[1];
  return system ? `${browser} on ${system}` : browser;
}

async function loadSettingsData() {
  if (!state.api || !state.token) return;
  try {
    const { user } = await state.api.get('/api/me');
    state.user = user;
    el.inputProfileName.value = user.name || '';
    renderTotpSection();

    const [{ sessions = [] }, { events = [] }] = await Promise.all([
      state.api.get('/api/me/sessions'),
      state.api.get('/api/me/audit'),
    ]);

    el.mySessionsList.replaceChildren(...sessions.map((s) => h('div', {},
      h('span', {}, clientName(s.client), s.current && ' (this one)', h('small', {}, `${s.ip || 'unknown address'}, last used ${when(s.last_seen)}`)),
      !s.current && h('button', { class: 'btn btn-small btn-danger', onclick: async () => {
        try { await state.api.del(`/api/me/sessions/${s.id}`); loadSettingsData(); } catch (err) { showToast(err.message, 'error'); }
      } }, 'Sign out'))));
    el.btnRevokeOtherSessions.hidden = sessions.length < 2;

    el.myAuditList.replaceChildren(...auditRows(events, false));
  } catch (err) {
    showToast(err.message, 'error');
  }
}

el.btnSaveProfileName.addEventListener('click', async () => {
  const name = el.inputProfileName.value.trim();
  if (!name) return showToast('Type a name first.', 'error');
  try {
    await state.api.patch('/api/me', { name });
    if (state.user) state.user.name = name;
    showToast('Saved.');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnRevokeOtherSessions.addEventListener('click', async () => {
  try {
    const r = await state.api.post('/api/me/sessions/revoke-others', {});
    showToast(r.revoked === 1 ? 'Signed out 1 other device.' : `Signed out ${r.revoked || 0} other devices.`);
    loadSettingsData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.passwordForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const current = el.inputOldPassword.value;
  const next = el.inputNewPassword.value;
  if (!current || !next) return showToast('Fill in both passwords.', 'error');
  try {
    await state.api.post('/api/me/password', { current, next });
    showToast('Password changed. Your other devices were signed out.');
    el.inputOldPassword.value = '';
    el.inputNewPassword.value = '';
    loadSettingsData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', init);
else init();
