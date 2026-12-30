import {
  OrbitApi, ControlSocket, connectToDevice, HostKeyChangedError, HostKeyUnknownError, serverAddress, fingerprint, CH, CHUNK_SIZE,
  NEWEST, downloadLink, newerVersion,
} from './lib/protocol/index.js';
import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { createTouchInput, heldKeys, textEdits } from './remote-input.js';
import { showPicture } from './remote-picture.js';
import { createZoom } from './remote-zoom.js';
import { typeFromPhone } from './remote-typing.js';
import { createSound } from './remote-sound.js';
import * as here from './device.js';

// Pages that come from a server belong to that server. The apps ask which one to use.
const defaultServer = here.inApp ? '' : window.location.origin;

const state = {
  serverUrl: (localStorage.getItem('orbit_server') || defaultServer).replace(/\/$/, ''),
  token: localStorage.getItem('orbit_token'),
  publicUrl: null, // the server's address for other computers, if it knows one
  user: null,
  api: null,
  control: null,
  devices: [],
  thisPc: null, // in the desktop app: the id of the computer it runs on, if others can reach it
  activeSession: null,
  connecting: null, // the connection attempt in progress, if any
  authMode: 'login', // 'login' | 'register' | 'setup'
};

if (!here.inApp && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => {});
}

const el = {
  tabAdmin: document.getElementById('tabAdmin'),
  userBadge: document.getElementById('userBadge'),
  userEmailText: document.getElementById('userEmailText'),
  btnSignOut: document.getElementById('btnSignOut'),
  btnSignOutHere: document.getElementById('btnSignOutHere'),
  accountEmailText: document.getElementById('accountEmailText'),
  accountServerText: document.getElementById('accountServerText'),

  devicesList: document.getElementById('devicesList'),

  authModal: document.getElementById('authModal'),
  authModalTitle: document.getElementById('authModalTitle'),
  authServerGroup: document.getElementById('authServerGroup'),
  authServerInput: document.getElementById('authServerInput'),
  btnScan: document.getElementById('btnScan'),
  appHint: document.getElementById('appHint'),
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
  pinTitle: document.getElementById('pinTitle'),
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
  newKeyModal: document.getElementById('newKeyModal'),
  newKeyFp: document.getElementById('newKeyFp'),
  btnTrustFirstKey: document.getElementById('btnTrustFirstKey'),
  btnAbortNewKey: document.getElementById('btnAbortNewKey'),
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
  btnSound: document.getElementById('btnSound'),
  btnGetClipboard: document.getElementById('btnGetClipboard'),
  btnSyncClipboard: document.getElementById('btnSyncClipboard'),
  selectPowerAction: document.getElementById('selectPowerAction'),
  btnRemoteKeyboard: document.getElementById('btnRemoteKeyboard'),
  remoteTextInput: document.getElementById('remoteTextInput'),
  btnToggleFullscreen: document.getElementById('btnToggleFullscreen'),
  touchHelp: document.getElementById('touchHelp'),
  btnDisconnectDesktop: document.getElementById('btnDisconnectDesktop'),
  desktopStage: document.getElementById('desktopStage'),
  remotePicture: document.getElementById('remotePicture'),
  holdRing: document.getElementById('holdRing'),
  btnHideKeyboard: document.getElementById('btnHideKeyboard'),
  btnZoom: document.getElementById('btnZoom'),
  btnRotate: document.getElementById('btnRotate'),
  btnScreenMenu: document.getElementById('btnScreenMenu'),
  screenMenu: document.getElementById('screenMenu'),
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
  tabTunnels: document.getElementById('tabTunnels'),
  tunnelForm: document.getElementById('tunnelForm'),
  tunnelProgramSelect: document.getElementById('tunnelProgramSelect'),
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
  toastContainer: document.getElementById('toastContainer'),
};

function showToast(msg, type = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = msg;
  el.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), type === 'error' ? 7000 : 3500);
}

/** Says why something didn't work. Pressing Cancel is no failure. */
const showFailure = (err) => { if (err.code !== 'CANCELLED') showToast(err.message, 'error'); };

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
  try { await here.writeClipboard(text); showToast(done); } catch { showToast('This browser blocked copying. Select the text and copy it instead.', 'error'); }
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
window.desktop?.onNavigate(switchView); // its sidebar

/** Shows a screen, terminal or file list over everything else. */
function showSession(view) {
  view.classList.add('active');
  window.desktop?.inSession(true);
}
function hideSession(view) {
  view.classList.remove('active');
  window.desktop?.inSession(false);
}

// -------------------------------------------------------------
// TOFU Host Key Store
// -------------------------------------------------------------
const savedByPc = (name) => ({
  get(id) {
    try { return JSON.parse(localStorage.getItem(name) || '{}')[id] || null; } catch { return null; }
  },
  set(id, value) {
    try {
      const map = JSON.parse(localStorage.getItem(name) || '{}');
      map[id] = value;
      localStorage.setItem(name, JSON.stringify(map));
    } catch {}
  },
});
const browserKeyStore = savedByPc('orbit_known_hosts');
const fullAccess = savedByPc('orbit_full_access'); // from PCs that let this device in without asking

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

/** The first connection from this device: the person compares the key with the one the PC shows. */
async function promptFirstKey(presented) {
  el.newKeyFp.textContent = await fingerprint(presented);
  el.newKeyModal.classList.add('active');
  const same = await new Promise((resolve) => {
    el.btnAbortNewKey.onclick = () => resolve(false);
    el.btnTrustFirstKey.onclick = () => resolve(true);
  });
  el.newKeyModal.classList.remove('active');
  return same;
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

const gaveUp = () => Object.assign(new Error('Not connected.'), { code: 'CANCELLED' });

async function connectDeviceWithTofu(opts) {
  let acceptNewKey;
  for (;;) {
    try {
      return await connectToDevice({
        ...opts,
        keyStore: browserKeyStore,
        passStore: fullAccess,
        client: here.client,
        // In a browser this page itself comes from the server, so a question on it couldn't catch that server cheating.
        checkNewKey: here.inApp,
        acceptNewKey,
      });
    } catch (err) {
      if (err instanceof HostKeyUnknownError) {
        if (!await promptFirstKey(err.presented)) throw gaveUp();
      } else if (err instanceof HostKeyChangedError) {
        if (!await promptTrustNewKey(err.pinned, err.presented)) throw gaveUp();
      } else throw err;
      acceptNewKey = err.presented; // this one, not whatever the server sends next
    }
  }
}

// -------------------------------------------------------------
// Authentication & Initialization
// -------------------------------------------------------------
/** The desktop app knows this PC, and signs people in here with the account they just set it up with. */
async function askDesktop() {
  const { server, email, thisPc, signIn } = await window.desktop.hello();
  state.thisPc = thisPc;
  if (!state.serverUrl) state.serverUrl = server;
  if (!el.authEmailInput.value) el.authEmailInput.value = email;
  if (signIn && !state.token) { state.serverUrl = signIn.server; state.token = signIn.token; }
}
window.desktop?.onSignIn(() => { if (!state.token) init(); });

let listening = false;
async function init() {
  if (window.desktop) await askDesktop();
  el.authServerInput.value = state.serverUrl;
  el.authServerGroup.hidden = !here.inApp;
  el.authServerInput.required = here.inApp;
  state.api = new OrbitApi(state.serverUrl, state.token);
  if (!listening) here.followKeyboard();
  const offered = new URLSearchParams(location.search).get('server');
  if (offered && here.inApp) offerServer(offered);

  if (window.desktop && !listening) {
    el.desktopTunnelsSection.hidden = false;
    document.getElementById('orbitCommand').open = false; // the form does the same
    window.desktop.onTunnelEvent((ev) => {
      if (ev?.type === 'log') showToast(ev.message, 'info');
      if (ev?.type === 'waiting') showToast(`Waiting for someone at ${ev.deviceName} to allow this…`, 'info');
      renderDesktopTunnels();
    });
  }
  listening = true;

  if (!state.serverUrl) { showAuthModal(); return; }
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

  el.userEmailText.textContent = el.accountEmailText.textContent = user.email;
  el.accountServerText.textContent = state.serverUrl.replace(/^https?:\/\//, 'on ');
  el.userBadge.hidden = false;
  el.tabAdmin.hidden = user.role !== 'admin';

  window.desktop?.configureTunnels({ serverUrl: state.serverUrl, token }).catch(() => {});
  tellDesktop();

  el.tabTunnels.hidden = here.onTouch; // programs on a phone can't use them
  hideAuthModal();
  connectControlSocket();
  loadDevices();
}

/** What the desktop app's sidebar offers depends on who is signed in. */
function tellDesktop() {
  window.desktop?.tell({ signedIn: !!state.user, email: state.user?.email || '', admin: state.user?.role === 'admin' });
}

function connectControlSocket() {
  if (state.control) state.control.close();
  state.control = new ControlSocket(state.serverUrl, state.token, { WS: WebSocket });

  state.control.on('open', () => {
    console.log('[control] online');
    loadDevices(); // what changed while this device was asleep or offline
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
    window.desktop?.configureTunnels({ serverUrl: null, token: null }).catch(() => {});
    tellDesktop();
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
  if (here.inAndroidApp && !el.authServerInput.value) return; // they may want to scan it, and the phone's keyboard would be in the way
  if (here.inApp && !el.authServerInput.value) el.authServerInput.focus();
  else if (!el.authEmailInput.value) el.authEmailInput.focus();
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
  el.authIntro.textContent = setup ? 'The first account runs the server: it can invite people and change its settings.'
    : login ? 'Use the email and password you chose when you set up your PC.' : 'You need an invite code from the person who runs this server.';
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

async function signOut() {
  try { await state.api?.post('/api/auth/logout', {}); } catch {}
  localStorage.removeItem('orbit_token');
  localStorage.removeItem('orbit_full_access');
  state.token = null;
  state.user = null;
  if (state.control) state.control.close();
  await window.desktop?.configureTunnels({ serverUrl: null, token: null }).catch(() => {});
  tellDesktop();
  window.location.reload();
}
el.btnSignOut.addEventListener('click', signOut);
el.btnSignOutHere.addEventListener('click', signOut);

el.btnToggleAuthMode.addEventListener('click', () => {
  setAuthModalMode(state.authMode === 'login' ? 'register' : 'login');
});

async function submitAuth() {
  const server = here.inApp ? serverAddress(el.authServerInput.value) : state.serverUrl;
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

/** Someone opened a link to their server. It only fills in the address; signing in is up to them. */
function offerServer(address) {
  const server = serverAddress(address);
  if (!server || (server === state.serverUrl && state.token)) return;
  if (state.token) { showToast(`You're signed in to ${state.serverUrl}. Sign out first to use ${server}.`); return; }
  el.authServerInput.value = server;
  el.authEmailInput.focus();
}
window.offerServer = offerServer; // the Android app calls it when it is already open

// The QR code that OrbitDesk shows on the PC holds the address. Reading it needs the camera, which only the Android app asks for:
// in a browser the address is known already, and there the phone's own camera app opens the code.
let closeScanner = null;
el.btnScan.hidden = !here.inAndroidApp;
el.btnScan.addEventListener('click', async () => {
  const { scanAddress } = await import('./scan.js');
  const stop = new AbortController();
  closeScanner = () => stop.abort();
  const address = await scanAddress(stop.signal);
  closeScanner = null;
  if (!address) return;
  here.buzz();
  el.authServerInput.value = address;
  (el.authEmailInput.value ? el.authPasswordInput : el.authEmailInput).focus();
});

// -------------------------------------------------------------
// Computers
// -------------------------------------------------------------
async function loadDevices() {
  if (!state.api || !state.token) return;
  try {
    const { devices = [] } = await state.api.get('/api/devices');
    state.devices = devices;
    if (window.desktop) await askDesktop();
    renderDevices();
    populateTunnelDevices();
  } catch (err) {
    showToast('Could not load your computers: ' + err.message, 'error');
  }
}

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
  const parts = d.id === state.thisPc ? ['The PC you\'re using'] : [];
  const system = String(info.os || '').replace(/\s*\(.*\)$/, '');
  if (system) parts.push(system);
  if (d.online) {
    if (info.cpu !== undefined) parts.push(`CPU ${info.cpu}%`);
    if (info.memTotal && info.memFree !== undefined) parts.push(`memory ${Math.round((info.memTotal - info.memFree) / GB)} of ${Math.round(info.memTotal / GB)} GB`);
    if (info.uptime) parts.push(`on for ${howLong(info.uptime)}`);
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
  const canOpen = d.online && d.id !== state.thisPc; // its own screen inside its own screen helps nobody
  const row = h('article', { class: 'pc' },
    h('div', {},
      h('button', { class: `tape${d.online ? '' : ' off'}`, disabled: !canOpen, title: canOpen ? `Open the screen of ${d.name}` : null, onclick: act('desktop') }, d.name),
      facts),
    h('div', { class: 'pc-actions' },
      canOpen && [
        h('button', { class: 'btn btn-primary', onclick: act('desktop') }, 'Screen'),
        h('button', { class: 'btn', onclick: act('shell') }, 'Terminal'),
        h('button', { class: 'btn', onclick: act('files') }, 'Files'),
      ]),
    more);
  return { row, facts };
}

const asleepNote = h('p', { class: 'pcs-note quiet' }, 'A computer can be opened while it is on, awake and connected to the internet.');
const onlyThisNote = h('p', { class: 'pcs-note quiet' }, 'This is the only computer here so far. To open it from your phone or another computer, look under ',
  h('button', { class: 'link', onclick: () => window.desktop.showThisPc() }, 'This PC'), '.');

function renderDevices() {
  if (!state.devices.length) {
    deviceRows.clear();
    el.devicesList.replaceChildren(h('div', { class: 'pcs-empty' },
      h('p', {}, h('strong', {}, 'No computers here yet.')),
      h('p', { class: 'quiet' }, 'Install OrbitDesk on the computer you want to reach. Then press Add a computer here, and it tells you what to enter there.')));
    return;
  }
  // Status updates arrive every few seconds. Rebuild a row only when more than its
  // numbers changed, so an open menu or keyboard focus survives.
  const online = (d) => (d.online ? 0 : 1);
  const rows = [...state.devices].sort((a, b) => online(a) - online(b)).map((d) => {
    const look = JSON.stringify([d.name, !!d.online, d.owner, d.id === state.thisPc]);
    let entry = deviceRows.get(d.id);
    if (entry?.look === look) entry.facts.textContent = deviceFacts(d);
    else { entry = { ...deviceRow(d), look }; deviceRows.set(d.id, entry); }
    return entry.row;
  });
  if (state.devices.every((d) => d.id === state.thisPc)) rows.push(onlyThisNote);
  else if (!state.devices.some((d) => d.online)) rows.push(asleepNote);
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
    el.pinTitle.textContent = `Access password of ${device.name}`;
    el.pinModalReason.textContent = reason || '';
    el.pinModalReason.hidden = !reason;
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
  showSession(el.remoteDesktopView);
  el.sessionDeviceName.textContent = device.name;
  el.sessionTransportPill.textContent = '';
  el.sessionViewOnlyBadge.hidden = true;
  el.remoteDesktopView.classList.remove('view-only');
  el.selectDisplaySource.hidden = true;
  el.selectPowerAction.hidden = true;
  el.btnSound.hidden = true;
  el.sessionStateText.textContent = 'Connecting…';
  resetScreen();
  el.btnRotate.hidden = !here.canRotate;

  try {
    const mux = await connectForView({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'desktop',
      askPin: pinAsker(device),
      onState: (s) => { if (/Allow/.test(s)) el.sessionStateText.textContent = `Waiting for someone at ${device.name} to allow this…`; },
    });
    if (!mux) return;

    const perms = mux.host?.permissions || {};
    state.activeSession = { mux, device, type: 'desktop', perms };
    el.sessionStateText.textContent = '';
    el.sessionTransportPill.textContent = 'Through the server, encrypted';
    here.inSession(true);

    const updatePermsUi = (p) => {
      state.activeSession.perms = p || {};
      el.sessionViewOnlyBadge.hidden = !!p?.control;
      el.remoteDesktopView.classList.toggle('view-only', !p?.control);
      el.selectPowerAction.hidden = !p?.power;
      el.btnGetClipboard.hidden = el.btnSyncClipboard.hidden = !p?.clipboard;
      el.btnSound.hidden = !(mux.host?.sound && p?.control); // also there while it's turned off, to say where to turn it on
      if (here.onTouch && !p?.control) showToast(`You can only watch ${device.name}.`); // the bar that says so is hidden sideways
    };
    updatePermsUi(perms);
    el.touchHelp.hidden = !here.onTouch || !!localStorage.getItem('orbit_touch_help');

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

    const sound = createSound({ mux, channels: CH, here: /^\w+:\/\/(localhost|127\.|\[::1\])/.test(state.serverUrl), onChange: (on) => el.btnSound.setAttribute('aria-pressed', on) });
    state.activeSession.sound = sound;
    const zoom = setupZoom();
    const picture = showPicture({ mux, video: el.remoteVideo, canvas: el.remoteCanvas, channels: CH, onVideo: sound.direct, onSize: zoom.picture });
    setupWebRtcViewer(mux, picture, sound);
    setupInputHandlers(mux, zoom);
  } catch (err) {
    if (el.remoteDesktopView.classList.contains('active')) showFailure(err);
    closeDesktopSession();
  }
}

async function setupWebRtcViewer(mux, picture, sound) {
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

    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') picture.videoLost(); };
    pc.ontrack = (e) => {
      if (e.track.kind === 'audio') sound.arrives(e.track);
      else picture.videoArrives(e.streams[0] || new MediaStream([e.track]));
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
    if (mux.host?.sound) pc.addTransceiver('audio', { direction: 'recvonly' });
    const { type, sdp } = await pc.createOffer();
    // Browsers ask for one channel at a voice's quality, unless told otherwise.
    const offer = { type, sdp: sdp.replace(/useinbandfec=1(?!.*stereo)/g, 'useinbandfec=1;stereo=1;maxaveragebitrate=128000') };
    await pc.setLocalDescription(offer);
    mux.sendJson(CH.CTRL, { t: 'webrtc:offer', sdp: offer });
  } catch (e) {
    console.warn('[webrtc viewer] fallback to relay:', e.message);
  }
}

/** Puts the picture in its place: all of it in view at first, and with fingers as large as they like. */
function setupZoom() {
  const stage = el.desktopStage;
  const zoom = createZoom(({ x, y, width, height, zoom: by }) => {
    const { style } = el.remotePicture;
    style.width = `${width}px`;
    style.height = `${height}px`;
    style.transform = `translate(${x}px, ${y}px) scale(${by})`;
    const into = by > 1.01;
    el.btnZoom.setAttribute('aria-pressed', into);
    el.btnZoom.lastElementChild.textContent = into ? 'Zoom out' : 'Zoom in';
  });
  let last = { x: 0.5, y: 0.5 }; // where they clicked last, which is where they are about to type
  const typing = () => document.activeElement === el.remoteTextInput;
  const watch = new ResizeObserver(() => { // the phone was turned, its keyboard opened, or the window changed
    zoom.resize(stage.clientWidth, stage.clientHeight, typing());
    if (typing()) zoom.show(last);
  });
  watch.observe(stage);
  el.btnZoom.onclick = () => zoom.toggle(last);
  return Object.assign(zoom, {
    clicked(at) { last = at; },
    stop() { watch.disconnect(); el.btnZoom.onclick = null; el.btnZoom.setAttribute('aria-pressed', false); el.btnZoom.lastElementChild.textContent = 'Zoom in'; },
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
  el.btnHideKeyboard.onclick = () => box.blur();

  const holdButtons = [...document.querySelectorAll('#screenKeys [data-hold]')];
  const held = heldKeys((codes) => holdButtons.forEach((b) => b.setAttribute('aria-pressed', codes.has(b.dataset.hold))));
  for (const b of holdButtons) b.onclick = () => held.toggle(b.dataset.hold);

  // While typing, the keys that phones don't have take the place of the other buttons.
  box.onfocus = () => el.remoteDesktopView.classList.add('keys-open');
  box.onblur = () => { el.remoteDesktopView.classList.remove('keys-open'); held.clear(); };

  // Android's Back button hides the keyboard and leaves the box as it was, so watch for the room it gives back.
  const shown = window.visualViewport;
  let least = null;
  const onShown = () => {
    if (document.activeElement !== box) { least = null; return; }
    if (least?.width !== shown.width) least = { width: shown.width, height: shown.height }; // it was turned
    else if (shown.height > least.height + 120) { least = null; box.blur(); } else least.height = Math.min(least.height, shown.height);
  };
  shown?.addEventListener('resize', onShown);

  box.oninput = (e) => {
    const events = held.apply(textEdits(last, box.value));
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

  return {
    held,
    stop() {
      box.blur();
      shown?.removeEventListener('resize', onShown);
      for (const k of ['oninput', 'onfocus', 'onblur', 'onkeydown', 'onkeyup']) box[k] = null;
      for (const b of [el.btnRemoteKeyboard, el.btnHideKeyboard, ...holdButtons]) b.onclick = null;
      el.remoteDesktopView.classList.remove('keys-open');
    },
  };
}

function setupInputHandlers(mux, zoom) {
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
    const activeEl = el.remoteVideo.classList.contains('waiting') ? el.remoteCanvas : el.remoteVideo;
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
  const inStage = (x, y) => { const r = target.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  const touch = createTouchInput({
    send: sendEvent,
    toRemote: (x, y) => { const at = getCoords(x, y); zoom.clicked(at); return at; },
    zoom: { get zoomed() { return zoom.zoomed; }, pan: zoom.pan, pinch: (x, y, by) => zoom.pinch(...inStage(x, y), by) },
    onHold(at) {
      el.holdRing.hidden = !at;
      if (!at) return;
      const [x, y] = inStage(at.clientX, at.clientY);
      Object.assign(el.holdRing.style, { left: `${x}px`, top: `${y}px` });
      here.buzz();
    },
  });
  target.ontouchstart = (e) => { e.preventDefault(); closeScreenMenu(); touch.start(e.touches); };
  target.ontouchmove = (e) => {
    e.preventDefault();
    const now = performance.now();
    if (now - lastMoveSent < 16) return;
    lastMoveSent = now;
    touch.move(e.touches);
  };
  target.ontouchend = (e) => { e.preventDefault(); touch.end(e.touches.length, e.changedTouches[0]); };
  target.ontouchcancel = () => touch.cancel();

  const typing = setupRemoteTyping(sendEvent);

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
      typing.stop();
      zoom.stop();
      el.holdRing.hidden = true;
      el.selectDisplaySource.onchange = null;
    };
  }

  document.getElementById('screenKeys').onpointerdown = (e) => e.preventDefault(); // the phone's keyboard stays open
  document.querySelectorAll('#screenKeys [data-vk]').forEach((btn) => {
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
          delete: 'Delete',
          up: 'ArrowUp',
          down: 'ArrowDown',
          left: 'ArrowLeft',
          right: 'ArrowRight',
        };
        const code = keyMap[vk];
        if (code) sendEvent(typing.held.press(code));
      }
    };
  });
}

/** Forget the last picture so it can't show up in the next session. */
function resetScreen() {
  el.remoteVideo.srcObject = null;
  el.remoteVideo.classList.add('waiting');
  el.remoteCanvas.style.display = 'none';
  el.remoteCanvas.width = el.remoteCanvas.width; // clears it
}

function closeDesktopSession() {
  const s = state.activeSession;
  state.activeSession = null;
  state.connecting = null;
  s?.cleanupInput?.();
  s?.sound?.close();
  if (s?.mux) s.mux.close();
  if (s?.pc) s.pc.close();
  resetScreen();
  here.inSession(false);
  leaveFullScreen();
  closeScreenMenu();
  hideSession(el.remoteDesktopView);
}

el.btnDisconnectDesktop.addEventListener('click', closeDesktopSession);
document.getElementById('btnLeaveScreen').addEventListener('click', closeDesktopSession);

// On a phone, what isn't needed all the time is in a menu.
function closeScreenMenu() {
  el.remoteDesktopView.classList.remove('menu-open');
  el.btnScreenMenu.setAttribute('aria-expanded', false);
}
el.btnScreenMenu.addEventListener('click', () => el.btnScreenMenu.setAttribute('aria-expanded', el.remoteDesktopView.classList.toggle('menu-open')));
el.screenMenu.addEventListener('click', (e) => { if (e.target.closest('button')) closeScreenMenu(); });
el.screenMenu.addEventListener('change', closeScreenMenu);
document.getElementById('btnShowTouchHelp').addEventListener('click', () => { el.touchHelp.hidden = false; });
el.btnRotate.addEventListener('click', () => here.rotate(el.remoteDesktopView).catch(() => showToast('This browser doesn\'t let a page turn. Turn off the rotation lock of your phone instead.', 'error')));

// With fingers on a small screen the picture needs all of it, so the buttons go as well.
// iPhones have no full screen for pages, so there it is only the buttons.
el.btnToggleFullscreen.addEventListener('click', () => {
  const view = el.remoteDesktopView;
  if (here.onTouch || !view.requestFullscreen) view.classList.add('whole');
  else if (document.fullscreenElement) { document.exitFullscreen(); return; }
  if (!document.fullscreenElement) view.requestFullscreen?.().catch(() => {});
});
function leaveFullScreen() {
  el.remoteDesktopView.classList.remove('whole');
  if (document.fullscreenElement) document.exitFullscreen();
}
document.getElementById('btnShowBars').addEventListener('click', leaveFullScreen);
document.getElementById('btnTouchHelp').addEventListener('click', () => {
  el.touchHelp.hidden = true;
  localStorage.setItem('orbit_touch_help', 'seen');
});
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) leaveFullScreen(); });

el.btnSound.addEventListener('click', async () => {
  const sound = state.activeSession?.sound;
  if (!sound) return;
  if (sound.on) return sound.stop();
  el.btnSound.disabled = true;
  try {
    await sound.start();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    el.btnSound.disabled = false;
  }
});

el.btnSyncClipboard.addEventListener('click', async () => {
  if (!state.activeSession?.mux) return;
  try {
    const text = await here.readClipboard();
    await state.activeSession.mux.request(CH.CTRL, { t: 'clipboard:write', text });
    showToast(`Copied to ${state.activeSession.device.name}. Paste it there.`);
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
      await here.writeClipboard(text);
      showToast('Copied. You can paste it on this device.');
    } catch {
      showToast(text ? `This browser blocked copying. What was copied there: ${text.slice(0, 80)}` : 'Nothing was copied on that PC yet.');
    }
  } catch (err) {
    showToast(err.message || 'Could not read what was copied on that PC.', 'error');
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
/** The row of keys that phone keyboards don't have. Ctrl counts for the next key. */
function shellKeys(term, send) {
  const bar = document.getElementById('shellKeys');
  const ctrl = bar.querySelector('[data-key=ctrl]');
  let held = false;
  const hold = (on) => { held = on; ctrl.setAttribute('aria-pressed', on); };
  const arrows = { up: 'A', down: 'B', right: 'C', left: 'D' };
  bar.onpointerdown = (e) => e.preventDefault(); // the phone's keyboard stays open
  bar.onclick = (e) => {
    const key = e.target.closest('[data-key]')?.dataset.key;
    if (!key) return;
    if (key === 'ctrl') hold(!held);
    else if (arrows[key]) send(`\x1b${held ? '[1;5' : term.modes.applicationCursorKeysMode ? 'O' : '['}${arrows[key]}`);
    else send({ esc: '\x1b', tab: '\t' }[key] || key);
    if (key !== 'ctrl') hold(false);
    term.focus();
  };
  hold(false);
  return {
    withCtrl(data) {
      if (!held) return data;
      hold(false);
      return /^[a-z@[\\\]^_ ]$/i.test(data) ? String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31) : data;
    },
    off() { bar.onclick = null; bar.onpointerdown = null; },
  };
}

async function startTerminalSession(device) {
  showSession(el.remoteTerminalView);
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
    typeFromPhone(term);
    fit.fit();

    const isWin = mux.host?.platform === 'win32';
    el.selectShellType.innerHTML = isWin
      ? '<option value="powershell.exe">PowerShell</option><option value="cmd.exe">Command Prompt</option><option value="bash">Bash (WSL)</option>'
      : '<option value="">Standard</option><option value="/bin/bash">Bash</option><option value="/bin/sh">sh</option><option value="/bin/zsh">Zsh</option>';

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
          ? '\r\n[The terminal was turned off on that computer]'
          : `\r\n[It ended${m.code ? ` with code ${m.code}` : ''}. Press Disconnect to go back.]`);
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

    const send = (data) => { if (!mux.closed) mux.sendBin(CH.TERM, streamId, new TextEncoder().encode(data)); };
    const keys = shellKeys(term, send);
    term.onData((data) => send(keys.withCtrl(data)));
    here.inSession(true);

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
    const resized = new ResizeObserver(onResize); // a window that changes, or a phone's keyboard that opens
    resized.observe(el.terminalContainer);
    state.activeSession.cleanupTerm = () => {
      resized.disconnect();
      keys.off();
      el.selectShellType.onchange = null;
      if (!mux.closed) mux.sendJson(CH.TERM, { t: 'close', sid: streamId });
      term.dispose();
    };
    term.focus();
  } catch (err) {
    if (el.remoteTerminalView.classList.contains('active')) showFailure(err);
    closeTerminalSession();
  }
}

function closeTerminalSession() {
  const s = state.activeSession;
  state.activeSession = null;
  state.connecting = null;
  s?.cleanupTerm?.();
  if (s?.mux) s.mux.close();
  here.inSession(false);
  hideSession(el.remoteTerminalView);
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
  showSession(el.remoteFilesView);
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
    if (el.remoteFilesView.classList.contains('active')) showFailure(err);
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
  const changed = item.mtime ? when(item.mtime) : '';
  const actions = [
    !item.isDir && h('button', { class: 'link', onclick: () => downloadRemoteFile(item.path, item.name) }, 'Download'),
    h('button', { class: 'link', onclick: rename }, 'Rename'),
    h('button', { class: 'link bad', onclick: remove }, 'Delete')];
  return h('tr', { class: item.isDir ? 'folder' : null, onclick: (e) => { if (item.isDir && !e.target.closest('button, .more')) loadRemoteDirectory(item.path); } },
    h('td', {}, name, h('span', { class: 'file-facts' }, [!item.isDir && formatBytes(item.size), changed].filter(Boolean).join(', '))),
    h('td', { class: 'num' }, item.isDir ? '' : formatBytes(item.size)),
    h('td', {}, changed),
    h('td', {}, here.onTouch
      ? h('details', { class: 'more' }, h('summary', { class: 'btn btn-small', 'aria-label': `More for ${item.name}` }, 'More'), h('div', {}, actions))
      : actions));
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
      here.saveFile(fileName, chunks, (name) => askConfirm({ title: `${name} is ready`, message: 'Choose where to keep it on this device.', ok: 'Save' }))
        .then((saved) => { if (saved) showToast(`Downloaded ${fileName}.`); }, (err) => showToast(`Could not save ${fileName}. ${err.message}`, 'error'));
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
      if (mux.closed) throw new Error('The connection was closed.');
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
  hideSession(el.remoteFilesView);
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
  if (!window.desktop) return;
  populateTunnelDevices();
  try {
    const list = await window.desktop.listTunnels();
    el.desktopTunnelsList.replaceChildren(...(list.length ? list.map((t) => h('div', {},
      h('span', {}, h('span', { class: 'tape' }, t.deviceName), programName(t.target) === t.target
        ? [' ', h('code', {}, t.target), ' there is ', h('code', {}, `127.0.0.1:${t.localPort}`), ' here']
        : [` ${programName(t.target)} can connect to `, h('code', {}, `127.0.0.1:${t.localPort}`)]),
      h('span', { class: 'pc-actions' },
        h('button', { class: 'btn btn-small', onclick: () => copyText(`127.0.0.1:${t.localPort}`, 'Address copied.') }, 'Copy address'),
        h('button', { class: 'btn btn-small btn-danger', onclick: async () => { await window.desktop.stopTunnel(t.id); renderDesktopTunnels(); } }, 'Close'))))
      : []));
  } catch {}
}

const programName = (target) => [...el.tunnelProgramSelect.options].find((o) => o.value === target)?.text || target;
el.tunnelProgramSelect.addEventListener('change', () => {
  for (const f of el.tunnelForm.querySelectorAll('[data-custom]')) f.hidden = !!el.tunnelProgramSelect.value;
});

el.tunnelForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const deviceId = el.tunnelDeviceSelect.value;
  const dev = state.devices.find((d) => d.id === deviceId);
  if (!dev) return showToast('Pick a computer that is online.', 'error');
  const program = el.tunnelProgramSelect.value;
  const target = program || el.tunnelTargetInput.value.trim();
  if (!target) return el.tunnelTargetInput.focus();
  const localPort = program ? 0 : Number(el.tunnelLocalPortInput.value) || 0;
  el.btnStartDesktopTunnel.disabled = true;
  try {
    const res = await startDesktopTunnel(dev, { deviceId, deviceName: dev.name, target, localPort });
    if (!res) return;
    showToast(`Ready. Connect ${program ? programName(target) : 'your program'} to 127.0.0.1:${res.localPort}.`);
    renderDesktopTunnels();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    el.btnStartDesktopTunnel.disabled = false;
  }
});

/** Asks for the access password, or about a changed key, and tries again. Null when the person gives up. */
async function startDesktopTunnel(dev, opts) {
  const askPin = pinAsker(dev);
  opts = { ...opts, knownKey: browserKeyStore.get(dev.id), pass: fullAccess.get(dev.id) };
  for (;;) {
    const res = await window.desktop.startTunnel(opts);
    if (res.code === 'NEED_PIN') {
      const pin = await askPin(opts.pin ? res.error : '');
      if (pin === null) return null;
      opts = { ...opts, pin };
    } else if (res.code === 'HOST_KEY_NEW') {
      if (!await promptFirstKey(res.presented)) return null;
      opts = { ...opts, acceptNewKey: res.presented };
    } else if (res.code === 'HOST_KEY_CHANGED') {
      if (!await promptTrustNewKey(res.pinned, res.presented)) return null;
      opts = { ...opts, acceptNewKey: res.presented };
    } else if (res.error) {
      throw new Error(res.error);
    } else {
      if (opts.acceptNewKey) browserKeyStore.set(dev.id, opts.acceptNewKey);
      if (res.newPass) fullAccess.set(dev.id, res.newPass);
      return res;
    }
  }
}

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
    const hosts = files.filter((f) => f.kind === 'host');
    if (hosts.length === 1) el.linkHostDownloadLink.href = state.serverUrl + hosts[0].url; // else the release page has them all
  } catch { /* the link leads to the newest release */ }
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
    title: `Remove ${device.name}?`, message: 'Nobody can connect to it any more. You can add it again later with a new code.', ok: 'Remove', danger: true,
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
  'session.requested': 'asked to open', 'session.connected': 'connected to', 'session.rejected': 'was refused by', 'session.wrong_password': 'gave a wrong access password to',
  'session.full_access': 'got full access to',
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
    el.adminStatsGrid.textContent = `${count(st.users, 'person', 'people')}, ${count(st.devices, 'computer')} (${st.onlineDevices ?? 0} online), ${count(st.activeSessions, 'connection')} open right now.`;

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
    showToast('Could not load this page: ' + err.message, 'error');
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

// -------------------------------------------------------------
// Phones
// -------------------------------------------------------------
/** The Back button of the Android app: closes the topmost thing. False when nothing is open. */
window.goBack = () => {
  const open = (id) => document.getElementById(id).classList.contains('active');
  if (closeDialog) closeDialog(null);
  else if (closeScanner) closeScanner();
  else if (open('pinModal')) el.btnCancelPin.click();
  else if (open('hostKeyModal')) el.btnAbortHostKey.click();
  else if (open('newKeyModal')) el.btnAbortNewKey.click();
  else if (open('linkDeviceModal')) el.btnCloseLinkModalBtn.click();
  else if (open('shareDeviceModal')) el.btnCancelShare.click();
  else if (open('remoteFilesView')) {
    if (state.activeSession && parentRemotePath(currentRemotePath) !== currentRemotePath) el.btnFileUp.click();
    else closeFilesSession();
  } else if (el.remoteDesktopView.classList.contains('menu-open')) closeScreenMenu();
  else if (el.remoteDesktopView.classList.contains('whole')) leaveFullScreen();
  else if (open('remoteDesktopView')) leaveSession(closeDesktopSession);
  else if (open('remoteTerminalView')) leaveSession(closeTerminalSession);
  else if (open('authModal') || open('devicesView')) return false;
  else switchView('devicesView');
  return true;
};
async function leaveSession(close) {
  const s = state.activeSession;
  if (!s || await askConfirm({ title: `Disconnect from ${s.device.name}?`, ok: 'Disconnect' })) close();
}

/** Tells people on a phone about the better way to open this, until they close the hint. */
function showAppHint() {
  if (here.inApp || here.onHomeScreen || localStorage.getItem('orbit_hint') === 'closed') return;
  const releases = 'https://github.com/Destroyerved/orbitdesk/releases/latest';
  const text = here.onIPhone
    ? ['Use OrbitDesk like an app: tap Share in Safari, then ', h('strong', {}, 'Add to Home Screen'), '.']
    : here.onAndroid
      ? ['There is an Android app too. ', h('a', { href: `intent://connect?server=${encodeURIComponent(state.serverUrl)}#Intent;scheme=orbitdesk;package=dev.orbitdesk.app;S.browser_fallback_url=${encodeURIComponent(releases)};end` }, 'Open or get it')]
      : null;
  if (!text) return;
  el.appHint.replaceChildren(h('span', {}, ...text), h('button', { class: 'link', onclick: () => { localStorage.setItem('orbit_hint', 'closed'); el.appHint.hidden = true; } }, 'Close'));
  el.appHint.hidden = false;
}
showAppHint();

/** In the Android app: says when a newer one is out. */
async function lookForUpdate() {
  const about = here.aboutApp();
  if (!about) return;
  const [box, panel] = [document.getElementById('checkUpdates'), document.getElementById('appPanel')];
  document.getElementById('appVersion').textContent = `Version ${about.version}`;
  box.checked = localStorage.getItem('orbit_updates') !== 'off';
  box.onchange = () => { localStorage.setItem('orbit_updates', box.checked ? 'on' : 'off'); look(); };
  panel.hidden = false;

  async function look() {
    const version = box.checked ? await newerVersion(about.version, {
      load: () => JSON.parse(localStorage.getItem('orbit_last_check')),
      save: (last) => localStorage.setItem('orbit_last_check', JSON.stringify(last)),
    }) : null;
    const show = box.checked && version && localStorage.getItem('orbit_hidden_update') !== version;
    el.appHint.hidden = !show;
    if (!show) return;
    el.appHint.classList.add('news');
    el.appHint.replaceChildren(
      h('span', {}, h('strong', {}, `OrbitDesk ${version} is out. `), 'Open the downloaded file to update. You stay signed in.'),
      h('span', { class: 'app-hint-actions' },
        h('a', { href: downloadLink(about.file), target: '_blank', rel: 'noopener' }, 'Download'),
        h('a', { href: NEWEST, target: '_blank', rel: 'noopener' }, "What's new"),
        h('button', { class: 'link', onclick: () => { localStorage.setItem('orbit_hidden_update', version); el.appHint.hidden = true; } }, 'Hide')));
  }
  await look();
  setInterval(look, 3 * 3600e3); // apps stay open for days; GitHub is still asked once a day at most
}
lookForUpdate().catch((err) => console.warn('Looking for a newer version:', err.message));

if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', init);
else init();
