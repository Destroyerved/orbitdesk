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
  tabDevices: document.getElementById('tabDevices'),
  tabTunnels: document.getElementById('tabTunnels'),
  tabAdmin: document.getElementById('tabAdmin'),
  tabSettings: document.getElementById('tabSettings'),
  userBadge: document.getElementById('userBadge'),
  userAvatar: document.getElementById('userAvatar'),
  userEmailText: document.getElementById('userEmailText'),
  btnSignInModal: document.getElementById('btnSignInModal'),
  btnSignOut: document.getElementById('btnSignOut'),

  devicesView: document.getElementById('devicesView'),
  tunnelsView: document.getElementById('tunnelsView'),
  adminView: document.getElementById('adminView'),
  settingsView: document.getElementById('settingsView'),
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
  btnCloseAuthModal: document.getElementById('btnCloseAuthModal'),

  pinModal: document.getElementById('pinModal'),
  pinInput: document.getElementById('pinInput'),
  pinModalReason: document.getElementById('pinModalReason'),
  btnCancelPin: document.getElementById('btnCancelPin'),
  btnSubmitPin: document.getElementById('btnSubmitPin'),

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
  linkCodeWrapper: document.getElementById('linkCodeWrapper'),
  linkCodeDisplay: document.getElementById('linkCodeDisplay'),
  linkCodeExpiry: document.getElementById('linkCodeExpiry'),
  btnCopyLinkCode: document.getElementById('btnCopyLinkCode'),
  btnCloseLinkModal: document.getElementById('btnCloseLinkModal'),
  btnCloseLinkModalBtn: document.getElementById('btnCloseLinkModalBtn'),

  shareDeviceModal: document.getElementById('shareDeviceModal'),
  shareModalTitle: document.getElementById('shareModalTitle'),
  shareEmailInput: document.getElementById('shareEmailInput'),
  existingSharesList: document.getElementById('existingSharesList'),
  btnCancelShare: document.getElementById('btnCancelShare'),
  btnConfirmShare: document.getElementById('btnConfirmShare'),
  btnCloseShareModal: document.getElementById('btnCloseShareModal'),

  renameDeviceModal: document.getElementById('renameDeviceModal'),
  renameDeviceInput: document.getElementById('renameDeviceInput'),
  btnCancelRename: document.getElementById('btnCancelRename'),
  btnConfirmRename: document.getElementById('btnConfirmRename'),
  btnCloseRenameModal: document.getElementById('btnCloseRenameModal'),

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
  btnChangePassword: document.getElementById('btnChangePassword'),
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
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// In-page replacement for confirm() and prompt(). Electron has no prompt() at
// all, so renaming files and creating folders did nothing in the desktop app.
let closeDialog = null;
function openDialog({ title, message = '', input = null, ok = 'OK', danger = false }) {
  closeDialog?.(null);
  return new Promise((resolve) => {
    const asksForText = input !== null;
    el.dialogTitle.textContent = title;
    el.dialogMessage.textContent = message;
    el.dialogMessage.style.display = message ? 'block' : 'none';
    el.dialogInput.style.display = asksForText ? 'block' : 'none';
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
  document.querySelectorAll('.view-container').forEach((v) => v.classList.remove('active'));
  document.querySelectorAll('.header-nav .nav-link').forEach((l) => l.classList.remove('active'));
  const targetView = document.getElementById(viewId);
  if (targetView) targetView.classList.add('active');
  const targetTab = document.querySelector(`[data-view="${viewId}"]`);
  if (targetTab) targetTab.classList.add('active');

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
    el.desktopTunnelsSection.style.display = 'block';
    window.desktop.onTunnelEvent?.((ev) => {
      if (ev?.type === 'log') showToast(ev.message, 'info');
      renderDesktopTunnels();
    });
  }

  try {
    const config = await state.api.get('/api/config');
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
  el.userAvatar.textContent = (user.name || user.email || 'U')[0].toUpperCase();
  el.userBadge.style.display = 'flex';
  el.btnSignOut.style.display = 'inline-flex';
  el.btnSignInModal.style.display = 'none';

  el.tabAdmin.style.display = user.role === 'admin' ? 'flex' : 'none';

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
    showToast(err || 'Session expired. Please sign in again.', 'error');
    setAuthModalMode('login');
    showAuthModal();
  });

  state.control.on('close', () => {
    console.log('[control] offline');
  });
}

function showAuthModal() {
  el.authModal.classList.add('active');
}

function hideAuthModal() {
  el.authModal.classList.remove('active');
  el.authPasswordInput.value = '';
  el.authTotpInput.value = '';
}

function setAuthModalMode(mode) {
  state.authMode = mode;
  if (mode === 'setup') {
    el.authModalTitle.textContent = 'Welcome — Create Admin Account';
    el.authNameGroup.style.display = 'block';
    el.authInviteGroup.style.display = 'none';
    el.authTotpGroup.style.display = 'none';
    el.btnToggleAuthMode.style.display = 'none';
    el.btnSubmitAuth.textContent = 'Complete Setup';
  } else if (mode === 'register') {
    el.authModalTitle.textContent = 'Register Account';
    el.authNameGroup.style.display = 'block';
    el.authInviteGroup.style.display = 'block';
    el.authTotpGroup.style.display = 'none';
    el.btnToggleAuthMode.style.display = 'inline-flex';
    el.btnToggleAuthMode.textContent = 'Have an account? Sign In';
    el.btnSubmitAuth.textContent = 'Create Account';
  } else {
    el.authModalTitle.textContent = 'Sign in to OrbitDesk';
    el.authNameGroup.style.display = 'none';
    el.authInviteGroup.style.display = 'none';
    el.btnToggleAuthMode.style.display = 'inline-flex';
    el.btnToggleAuthMode.textContent = 'Need an account? Register';
    el.btnSubmitAuth.textContent = 'Sign In';
  }
}

el.btnSignInModal.addEventListener('click', showAuthModal);
el.btnCloseAuthModal.addEventListener('click', hideAuthModal);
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

  try {
    if (state.authMode === 'login') {
      const res = await state.api.post('/api/auth/login', { email, password, totp });
      if (res.needTotp) {
        el.authTotpGroup.style.display = 'block';
        el.authTotpInput.focus();
        showToast('Please enter your 2FA authentication code', 'info');
        return;
      }
      handleAuthSuccess(res.user, res.token);
      showToast('Signed in successfully!', 'success');
    } else {
      const res = await state.api.post('/api/auth/register', { email, password, name, invite });
      handleAuthSuccess(res.user, res.token);
      showToast('Account registered successfully!', 'success');
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

el.btnSubmitAuth.addEventListener('click', submitAuth);
[el.authServerInput, el.authNameInput, el.authEmailInput, el.authPasswordInput, el.authTotpInput, el.authInviteInput].forEach((inp) => {
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submitAuth(); }
  });
});

// -------------------------------------------------------------
// Devices Dashboard
// -------------------------------------------------------------
async function loadDevices() {
  if (!state.api || !state.token) return;
  try {
    const { devices = [] } = await state.api.get('/api/devices');
    state.devices = devices;
    renderDevices();
    populateTunnelDevices();
  } catch (err) {
    showToast('Failed to load devices: ' + err.message, 'error');
  }
}

el.btnRefreshDevices.addEventListener('click', loadDevices);

function renderDevices() {
  el.devicesList.innerHTML = '';
  if (!state.devices.length) {
    el.devicesList.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px; color: var(--text-muted);">
        No computers linked yet. Click <strong>"Link New PC"</strong> above to install the host agent on your computer!
      </div>
    `;
    return;
  }

  for (const d of state.devices) {
    const isOnline = !!d.online;
    const info = d.info || {};
    const card = document.createElement('div');
    card.className = `device-card ${isOnline ? 'online' : 'offline'}`;

    const osIcon = d.platform === 'win32' || String(info.os || '').toLowerCase().includes('win')
      ? '🪟'
      : (d.platform === 'darwin' || String(info.os || '').toLowerCase().includes('mac') ? '🍎' : '🐧');
    const cpuStr = info.cpu !== undefined ? `${info.cpu}%` : '—';
    const ramStr = info.memTotal && info.memFree !== undefined
      ? `${Math.max(0, Math.round((info.memTotal - info.memFree) / (1024 * 1024 * 1024)))}G`
      : '—';
    const uptimeStr = info.uptime ? `${Math.floor(info.uptime / 3600)}h` : '—';

    card.innerHTML = `
      <div class="device-card-header">
        <div class="device-main-info">
          <div class="device-os-icon">${osIcon}</div>
          <div class="device-names">
            <h3>${escapeHtml(d.name)}</h3>
            <p>${escapeHtml(info.hostname || d.id.slice(0, 12))}</p>
          </div>
        </div>
        <span class="status-pill ${isOnline ? 'online' : 'offline'}">
          <span class="pulse"></span> ${isOnline ? 'Online' : 'Offline'}
        </span>
      </div>

      ${!d.owner ? `<div style="font-size: 11px; color: #c084fc; margin-bottom: 10px;">Shared by ${escapeHtml(d.ownerEmail)}</div>` : ''}

      <div class="device-stats">
        <div class="stat-box">
          <div class="stat-label">CPU</div>
          <div class="stat-val">${cpuStr}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">RAM</div>
          <div class="stat-val">${ramStr}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">UPTIME</div>
          <div class="stat-val">${uptimeStr}</div>
        </div>
      </div>

      <div class="device-actions">
        <button class="btn btn-action" data-action="desktop" data-id="${d.id}" ${!isOnline ? 'disabled' : ''}>🖥️ Desktop</button>
        <button class="btn btn-action" data-action="shell" data-id="${d.id}" ${!isOnline ? 'disabled' : ''}>💻 Shell</button>
        <button class="btn btn-action" data-action="files" data-id="${d.id}" ${!isOnline ? 'disabled' : ''}>📁 Files</button>
      </div>

      ${d.owner ? `
      <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; font-size: 11px;">
        <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" data-action="rename" data-id="${d.id}">✏️ Rename</button>
        <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" data-action="share" data-id="${d.id}">🔗 Share</button>
        <button class="btn btn-danger" style="padding: 4px 8px; font-size: 11px;" data-action="delete" data-id="${d.id}">✕ Remove</button>
      </div>` : ''}
    `;

    card.querySelectorAll('[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleDeviceAction(btn.getAttribute('data-action'), btn.getAttribute('data-id'));
      });
    });

    el.devicesList.appendChild(card);
  }
}

function handleDeviceAction(action, deviceId) {
  const device = state.devices.find((d) => d.id === deviceId);
  if (!device) return;

  if (action === 'desktop') startDesktopSession(device);
  else if (action === 'shell') startTerminalSession(device);
  else if (action === 'files') startFilesSession(device);
  else if (action === 'share') openShareModal(device);
  else if (action === 'rename') openRenameModal(device);
  else if (action === 'delete') removeDevice(device);
}

// -------------------------------------------------------------
// PIN Request Dialog Helper
// -------------------------------------------------------------
function promptHostPin(reason) {
  return new Promise((resolve) => {
    el.pinModalReason.textContent = reason || 'This computer requires an access password.';
    el.pinInput.value = '';
    el.pinModal.classList.add('active');
    setTimeout(() => el.pinInput.focus(), 50);

    const cleanup = () => {
      el.pinModal.classList.remove('active');
      el.btnSubmitPin.onclick = null;
      el.btnCancelPin.onclick = null;
      el.pinInput.onkeydown = null;
    };

    const submit = () => {
      const pin = el.pinInput.value;
      cleanup();
      resolve(pin);
    };

    el.btnSubmitPin.onclick = submit;
    el.pinInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
    el.btnCancelPin.onclick = () => { cleanup(); resolve(null); };
  });
}

// -------------------------------------------------------------
// Remote Desktop Session
// -------------------------------------------------------------
async function startDesktopSession(device) {
  showToast(`Connecting to ${device.name}…`, 'info');
  el.remoteDesktopView.classList.add('active');
  el.sessionDeviceName.textContent = device.name;
  el.sessionTransportPill.textContent = 'Encrypted Relay';
  el.sessionViewOnlyBadge.style.display = 'none';
  el.remoteDesktopView.classList.remove('view-only');
  el.selectDisplaySource.style.display = 'none';
  el.selectPowerAction.style.display = 'none';
  el.sessionStateText.textContent = 'Connecting…';
  resetScreen();

  try {
    const mux = await connectForView({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'desktop',
      askPin: promptHostPin,
      onState: (s) => { el.sessionStateText.textContent = s; },
    });
    if (!mux) return;

    const perms = mux.host?.permissions || {};
    state.activeSession = { mux, device, type: 'desktop', perms };
    el.sessionStateText.textContent = 'Secure Pipe Active';

    const updatePermsUi = (p) => {
      state.activeSession.perms = p || {};
      el.sessionViewOnlyBadge.style.display = p?.control ? 'none' : 'inline-flex';
      el.remoteDesktopView.classList.toggle('view-only', !p?.control);
      el.selectPowerAction.style.display = p?.power ? 'inline-block' : 'none';
    };
    updatePermsUi(perms);

    mux.on('transport', (t) => {
      el.sessionTransportPill.textContent = t === 'p2p' ? 'Direct P2P' : 'Encrypted Relay';
    });

    mux.on('json:' + CH.CTRL, (m) => {
      if (m.t === 'permissions') updatePermsUi(m.permissions);
    });

    mux.on('close', (reason) => {
      if (state.activeSession?.mux === mux) {
        showToast(`Session closed (${reason || 'disconnected'})`, 'info');
        closeDesktopSession();
      }
    });

    if (mux.host?.sources?.length) {
      el.selectDisplaySource.innerHTML = '';
      for (const s of mux.host.sources) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name || `Display (${s.rect.width}x${s.rect.height})`;
        el.selectDisplaySource.appendChild(opt);
      }
      if (mux.host.sources.length > 1) el.selectDisplaySource.style.display = 'inline-block';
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
    showToast('Local clipboard sent to remote PC', 'success');
  } catch (err) {
    showToast(err.message || 'Clipboard access denied by browser', 'error');
  }
});

el.btnGetClipboard.addEventListener('click', async () => {
  if (!state.activeSession?.mux) return;
  try {
    const res = await state.activeSession.mux.request(CH.CTRL, { t: 'clipboard:read' });
    const text = res.text || '';
    try {
      await navigator.clipboard.writeText(text);
      showToast('Remote clipboard copied to local clipboard', 'success');
    } catch {
      showToast(text ? `Remote clipboard: ${text.slice(0, 80)}` : 'Remote clipboard is empty', 'info');
    }
  } catch (err) {
    showToast(err.message || 'Failed to read remote clipboard', 'error');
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
    showToast(`Power command "${action}" sent.`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// -------------------------------------------------------------
// Remote Terminal Shell Session
// -------------------------------------------------------------
async function startTerminalSession(device) {
  showToast(`Opening shell on ${device.name}…`, 'info');
  el.remoteTerminalView.classList.add('active');
  el.termDeviceName.textContent = `${device.name} — Terminal`;
  el.terminalContainer.innerHTML = '';

  try {
    const mux = await connectForView({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'shell',
      askPin: promptHostPin,
    });
    if (!mux) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: 'JetBrains Mono, Consolas, monospace',
      theme: { background: '#05070d', foreground: '#f8fafc' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el.terminalContainer);
    fit.fit();

    const isWin = mux.host?.platform === 'win32';
    el.selectShellType.innerHTML = isWin
      ? '<option value="powershell.exe">PowerShell</option><option value="cmd.exe">Command Prompt</option><option value="bash">Bash / WSL</option>'
      : '<option value="">Default Shell</option><option value="/bin/bash">Bash</option><option value="/bin/sh">POSIX sh</option><option value="/bin/zsh">Zsh</option>';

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
          ? '\r\n[Terminal access was turned off on the host]'
          : `\r\n[Process exited with code ${m.code ?? 0}]`);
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
        showToast(`Terminal closed (${reason || 'disconnected'})`, 'info');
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

async function startFilesSession(device) {
  showToast(`Connecting to file system on ${device.name}…`, 'info');
  el.remoteFilesView.classList.add('active');
  el.filesDeviceName.textContent = `${device.name} — Files`;

  try {
    const mux = await connectForView({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'files',
      askPin: promptHostPin,
    });
    if (!mux) return;

    state.activeSession = { mux, device, type: 'files' };
    mux.on('close', (reason) => {
      if (state.activeSession?.mux === mux) {
        showToast(`File session closed (${reason || 'disconnected'})`, 'info');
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
  el.fileTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Loading directory…</td></tr>';

  try {
    const res = await state.activeSession.mux.request(CH.FILES, { t: 'list', path: dirPath });
    currentRemotePath = res.path || dirPath;
    el.filePathInput.value = currentRemotePath;
    el.fileTableBody.innerHTML = '';

    if (!res.items || !res.items.length) {
      el.fileTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: var(--text-muted);">Empty folder</td></tr>';
      return;
    }

    const sorted = [...res.items].sort((a, b) => (b.isDir ? 1 : 0) - (a.isDir ? 1 : 0) || a.name.localeCompare(b.name));

    for (const item of sorted) {
      const tr = document.createElement('tr');
      const icon = item.isDir ? '📁' : '📄';
      const sizeStr = item.isDir ? '—' : formatBytes(item.size);
      const dateStr = item.mtime ? new Date(item.mtime).toLocaleDateString() : '—';

      tr.innerHTML = `
        <td class="file-name-cell">
          <span>${icon}</span>
          <span>${escapeHtml(item.name)}</span>
        </td>
        <td>${item.isDir ? 'Folder' : 'File'}</td>
        <td style="font-family: var(--font-mono);">${sizeStr}</td>
        <td>${dateStr}</td>
        <td style="text-align: right; white-space: nowrap;">
          ${!item.isDir ? `<button class="btn btn-secondary" style="padding: 3px 8px; font-size: 11px;" data-file-action="download" data-path="${escapeHtml(item.path)}" data-name="${escapeHtml(item.name)}">⬇</button>` : ''}
          <button class="btn btn-secondary" style="padding: 3px 8px; font-size: 11px;" data-file-action="rename" data-path="${escapeHtml(item.path)}" data-name="${escapeHtml(item.name)}">✏️</button>
          <button class="btn btn-danger" style="padding: 3px 8px; font-size: 11px;" data-file-action="delete" data-path="${escapeHtml(item.path)}">✕</button>
        </td>
      `;

      tr.onclick = (e) => {
        if (e.target.closest('button')) return;
        if (item.isDir) {
          currentRemotePath = item.path;
          loadRemoteDirectory(item.path);
        }
      };

      tr.querySelectorAll('[data-file-action]').forEach((b) => {
        b.onclick = async (e) => {
          e.stopPropagation();
          const action = b.getAttribute('data-file-action');
          const p = b.getAttribute('data-path');
          const n = b.getAttribute('data-name');
          if (action === 'delete') {
            if (await askConfirm({ title: 'Delete this item?', message: p, ok: 'Delete', danger: true })) {
              try {
                await state.activeSession.mux.request(CH.FILES, { t: 'delete', path: p, trash: true });
                loadRemoteDirectory(currentRemotePath);
              } catch (err) {
                showToast(err.message, 'error');
              }
            }
          } else if (action === 'rename') {
            const nextName = await askText({ title: 'Rename', input: n, ok: 'Rename' });
            if (nextName && nextName !== n) {
              try {
                await state.activeSession.mux.request(CH.FILES, { t: 'rename', from: p, to: joinRemotePath(currentRemotePath, nextName) });
                loadRemoteDirectory(currentRemotePath);
              } catch (err) {
                showToast(err.message, 'error');
              }
            }
          } else if (action === 'download') {
            downloadRemoteFile(p, n);
          }
        };
      });

      el.fileTableBody.appendChild(tr);
    }
  } catch (err) {
    el.fileTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: #fca5a5;">Could not read directory</td></tr>';
    showToast('Failed to read directory: ' + err.message, 'error');
  }
}

async function downloadRemoteFile(remotePath, fileName) {
  const mux = state.activeSession?.mux;
  if (!mux) return;
  showToast(`Starting download: ${fileName}…`, 'info');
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
      showToast(`Downloaded ${fileName}!`, 'success');
    } else if (m.t === 'download:error') {
      cleanup();
      showToast(m.error || 'Download failed', 'error');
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
    showToast('Download failed: ' + err.message, 'error');
  }
}

async function uploadLocalFile(file) {
  const mux = state.activeSession?.mux;
  if (!file || !mux) return;
  showToast(`Uploading ${file.name}…`, 'info');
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
    showToast(`Uploaded ${file.name}!`, 'success');
  } catch (err) {
    showToast(`Upload failed (${file.name}): ${err.message}`, 'error');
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
    if (!list.length) {
      el.desktopTunnelsList.innerHTML = 'No active local tunnels.';
      return;
    }
    el.desktopTunnelsList.innerHTML = '';
    for (const t of list) {
      const row = document.createElement('div');
      row.className = 'row-item';
      row.innerHTML = `
        <div>
          <strong style="color:#fff;">127.0.0.1:${t.localPort}</strong>
          <span style="color:var(--text-muted);"> → ${escapeHtml(t.deviceName)} (${escapeHtml(t.target)})</span>
        </div>
        <button class="btn btn-danger" style="padding: 4px 10px; font-size: 11px;">Stop</button>
      `;
      row.querySelector('button').onclick = async () => {
        await window.desktop.stopTunnel(t.id);
        renderDesktopTunnels();
      };
      el.desktopTunnelsList.appendChild(row);
    }
  } catch {}
}

el.btnStartDesktopTunnel?.addEventListener('click', async () => {
  if (!window.desktop?.startTunnel) return;
  const deviceId = el.tunnelDeviceSelect.value;
  const dev = state.devices.find((d) => d.id === deviceId);
  if (!dev) return showToast('Select an online device first.', 'error');
  const target = el.tunnelTargetInput.value.trim() || '127.0.0.1:22';
  const localPort = Number(el.tunnelLocalPortInput.value) || 0;
  try {
    const res = await window.desktop.startTunnel({ deviceId, deviceName: dev.name, target, localPort });
    showToast(`Tunnel listening on 127.0.0.1:${res.localPort}`, 'success');
    renderDesktopTunnels();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// -------------------------------------------------------------
// Link Device, Share Device, & Rename Modals
// -------------------------------------------------------------
el.btnAddDeviceModal.addEventListener('click', () => {
  el.linkDeviceModal.classList.add('active');
  el.linkCodeWrapper.style.display = 'none';
});

el.btnCloseLinkModal.addEventListener('click', () => el.linkDeviceModal.classList.remove('active'));
el.btnCloseLinkModalBtn.addEventListener('click', () => el.linkDeviceModal.classList.remove('active'));

el.btnGenerateLinkCode.addEventListener('click', async () => {
  try {
    const res = await state.api.post('/api/devices/enroll-code', {});
    el.linkCodeDisplay.textContent = res.code;
    el.linkCodeExpiry.textContent = `Expires at ${new Date(res.expires).toLocaleTimeString()}`;
    el.linkCodeWrapper.style.display = 'block';
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnCopyLinkCode.addEventListener('click', async () => {
  const code = el.linkCodeDisplay.textContent;
  await navigator.clipboard?.writeText(code).catch(() => {});
  showToast('Link code copied!', 'success');
});

let sharingDevice = null;
async function loadDeviceShares(deviceId) {
  el.existingSharesList.innerHTML = 'Loading…';
  try {
    const { shares = [] } = await state.api.get(`/api/devices/${deviceId}/shares`);
    if (!shares.length) {
      el.existingSharesList.innerHTML = 'Not shared with anyone yet.';
      return;
    }
    el.existingSharesList.innerHTML = '';
    for (const s of shares) {
      const row = document.createElement('div');
      row.className = 'row-item';
      row.innerHTML = `
        <span>${escapeHtml(s.name || s.email)} <small style="color:var(--text-dim);">(${escapeHtml(s.email)})</small></span>
        <button class="btn btn-danger" style="padding: 3px 8px; font-size: 11px;">Revoke</button>
      `;
      row.querySelector('button').onclick = async () => {
        try {
          await state.api.del(`/api/devices/${deviceId}/shares/${s.id}`);
          showToast(`Removed share for ${s.email}`, 'success');
          loadDeviceShares(deviceId);
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
      el.existingSharesList.appendChild(row);
    }
  } catch (err) {
    el.existingSharesList.innerHTML = escapeHtml(err.message);
  }
}

function openShareModal(device) {
  sharingDevice = device;
  el.shareModalTitle.textContent = `Share "${device.name}"`;
  el.shareEmailInput.value = '';
  el.shareDeviceModal.classList.add('active');
  loadDeviceShares(device.id);
}

el.btnCloseShareModal.addEventListener('click', () => el.shareDeviceModal.classList.remove('active'));
el.btnCancelShare.addEventListener('click', () => el.shareDeviceModal.classList.remove('active'));

el.btnConfirmShare.addEventListener('click', async () => {
  const email = el.shareEmailInput.value.trim();
  if (!email || !sharingDevice) return;
  try {
    await state.api.post(`/api/devices/${sharingDevice.id}/shares`, { email });
    showToast(`Access shared with ${email}!`, 'success');
    el.shareEmailInput.value = '';
    loadDeviceShares(sharingDevice.id);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

let renamingDevice = null;
function openRenameModal(device) {
  renamingDevice = device;
  el.renameDeviceInput.value = device.name;
  el.renameDeviceModal.classList.add('active');
  setTimeout(() => el.renameDeviceInput.focus(), 50);
}
el.btnCloseRenameModal.addEventListener('click', () => el.renameDeviceModal.classList.remove('active'));
el.btnCancelRename.addEventListener('click', () => el.renameDeviceModal.classList.remove('active'));
el.btnConfirmRename.addEventListener('click', async () => {
  const name = el.renameDeviceInput.value.trim();
  if (!name || !renamingDevice) return;
  try {
    await state.api.patch(`/api/devices/${renamingDevice.id}`, { name });
    el.renameDeviceModal.classList.remove('active');
    showToast('Device renamed.', 'success');
    loadDevices();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function removeDevice(device) {
  const sure = await askConfirm({
    title: `Remove "${device.name}"?`, message: 'You will need a new link code to add it again.', ok: 'Remove', danger: true,
  });
  if (!sure) return;
  try {
    await state.api.del(`/api/devices/${device.id}`);
    showToast('Device removed.', 'success');
    loadDevices();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// -------------------------------------------------------------
// Admin View
// -------------------------------------------------------------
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
    el.adminStatsGrid.innerHTML = [
      ['Users', st.users ?? 0],
      ['Devices', st.devices ?? 0],
      ['Online Hosts', st.onlineDevices ?? 0],
      ['Connected Clients', st.connectedClients ?? 0],
      ['Active Sessions', st.activeSessions ?? 0],
    ].map(([label, val]) => `
      <div class="stat-card">
        <div class="stat-card-value">${val}</div>
        <div class="stat-card-label">${label}</div>
      </div>
    `).join('');

    el.adminServerName.value = settingsRes.serverName || 'OrbitDesk';
    el.adminRegistrationMode.value = settingsRes.registration || 'invite';

    const users = usersRes.users || [];
    el.adminUsersList.innerHTML = '';
    if (!users.length) {
      el.adminUsersList.textContent = 'No users found.';
    } else {
      for (const u of users) {
        const isSelf = u.id === state.user.id;
        const row = document.createElement('div');
        row.className = 'row-item';
        row.innerHTML = `
          <div>
            <strong style="color:#fff;">${escapeHtml(u.name || u.email)}</strong>
            <small style="color:var(--text-dim);"> (${escapeHtml(u.email)}) · ${u.devices || 0} devices</small>
            ${u.disabled ? '<span class="status-pill offline" style="margin-left:6px; color:#fca5a5;">Disabled</span>' : ''}
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            <span class="status-pill online">${u.role}</span>
            ${!isSelf ? `
              <button class="btn btn-secondary" style="padding:3px 8px; font-size:11px;" data-uact="role">${u.role === 'admin' ? 'Make User' : 'Make Admin'}</button>
              <button class="btn btn-secondary" style="padding:3px 8px; font-size:11px;" data-uact="toggle">${u.disabled ? 'Enable' : 'Disable'}</button>
              <button class="btn btn-danger" style="padding:3px 8px; font-size:11px;" data-uact="del">✕</button>
            ` : ''}
          </div>
        `;
        row.querySelectorAll('[data-uact]').forEach((btn) => {
          btn.onclick = async () => {
            const act = btn.getAttribute('data-uact');
            try {
              if (act === 'role') {
                await state.api.patch(`/api/admin/users/${u.id}`, { role: u.role === 'admin' ? 'user' : 'admin' });
              } else if (act === 'toggle') {
                await state.api.patch(`/api/admin/users/${u.id}`, { disabled: !u.disabled });
              } else if (act === 'del') {
                const sure = await askConfirm({
                  title: 'Delete this user?', message: `${u.email} and all their devices will be removed.`, ok: 'Delete', danger: true,
                });
                if (!sure) return;
                await state.api.del(`/api/admin/users/${u.id}`);
              }
              loadAdminData();
            } catch (err) {
              showToast(err.message, 'error');
            }
          };
        });
        el.adminUsersList.appendChild(row);
      }
    }

    const invites = invitesRes.invites || [];
    el.adminInvitesList.innerHTML = '';
    if (!invites.length) {
      el.adminInvitesList.textContent = 'No invite codes generated yet.';
    } else {
      for (const inv of invites) {
        const expired = inv.expires_at < Date.now();
        const status = inv.used_by_email ? `Used by ${inv.used_by_email}` : (expired ? 'Expired' : `Valid until ${new Date(inv.expires_at).toLocaleDateString()}`);
        const row = document.createElement('div');
        row.className = 'row-item';
        row.innerHTML = `
          <div>
            <span class="status-pill online">${inv.role}</span>
            <span style="margin-left:8px; color:#fff;">${escapeHtml(inv.note || 'Invite')}</span>
            <div style="font-size:11px; color:var(--text-dim); margin-top:2px;">${escapeHtml(status)}</div>
          </div>
          <button class="btn btn-danger" style="padding:3px 8px; font-size:11px;">Revoke</button>
        `;
        row.querySelector('button').onclick = async () => {
          try {
            await state.api.del(`/api/admin/invites/${inv.id}`);
            loadAdminData();
          } catch (err) {
            showToast(err.message, 'error');
          }
        };
        el.adminInvitesList.appendChild(row);
      }
    }

    const events = auditsRes.events || [];
    el.adminAuditLogs.textContent = events.map((a) =>
      `[${new Date(a.ts).toLocaleString()}] ${String(a.event || 'event').toUpperCase()} — ${a.email || a.user_id || 'system'}${a.device_name ? ` on ${a.device_name}` : ''} (${a.ip || 'local'})`
    ).join('\n') || 'No audit records.';
  } catch (err) {
    showToast('Admin load failed: ' + err.message, 'error');
  }
}

el.btnSaveAdminSettings.addEventListener('click', async () => {
  try {
    await state.api.put('/api/admin/settings', {
      serverName: el.adminServerName.value.trim(),
      registration: el.adminRegistrationMode.value,
    });
    showToast('Server settings saved!', 'success');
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
    el.newInviteResult.style.display = 'flex';
    el.inviteNoteInput.value = '';
    showToast(`Created invite code: ${inv.code}`, 'success');
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnCopyNewInvite.addEventListener('click', async () => {
  const code = el.newInviteCodeText.textContent;
  await navigator.clipboard?.writeText(code).catch(() => {});
  showToast('Invite code copied!', 'success');
});

// -------------------------------------------------------------
// Settings View (Profile, 2FA, Password, Sessions, Activity)
// -------------------------------------------------------------
function renderTotpSection() {
  if (state.user?.totpEnabled) {
    el.totpSection.innerHTML = `
      <div style="margin-bottom: 14px;"><span class="status-pill online">✓ Two-Factor Authentication Active</span></div>
      <div class="form-group">
        <label>Current Password (to disable 2FA)</label>
        <input type="password" id="disableTotpPw" class="form-input">
      </div>
      <div class="form-group">
        <label>Current 6-Digit Code</label>
        <input type="text" id="disableTotpCode" class="form-input" maxlength="6" placeholder="123456">
      </div>
      <button class="btn btn-danger" id="btnDisableTotp">Disable 2FA</button>
    `;
    document.getElementById('btnDisableTotp').onclick = async () => {
      try {
        await state.api.post('/api/me/totp/disable', {
          password: document.getElementById('disableTotpPw').value,
          code: document.getElementById('disableTotpCode').value.trim(),
        });
        state.user.totpEnabled = false;
        showToast('Two-Factor Authentication disabled.', 'success');
        renderTotpSection();
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
    return;
  }

  el.totpSection.innerHTML = '<button class="btn btn-primary" id="btnSetupTotp">Set Up 2FA</button>';
  document.getElementById('btnSetupTotp').onclick = async () => {
    try {
      const res = await state.api.post('/api/me/totp/setup', {});
      el.totpSection.innerHTML = `
        <p style="font-size:13px; color:var(--text-muted); margin-bottom:10px;">Scan this QR code with Google Authenticator, Bitwarden, or 1Password (or enter secret: <code style="color:#38bdf8;">${escapeHtml(res.secret)}</code>):</p>
        <img src="${res.qr}" style="width:160px; height:160px; border-radius:8px; margin-bottom:12px; border:2px solid #fff;">
        <div class="form-group">
          <label>Enter 6-digit verification code to confirm</label>
          <input type="text" id="verifyTotpInput" class="form-input" placeholder="123456" maxlength="6" style="width:200px;">
        </div>
        <button class="btn btn-primary" id="btnConfirmTotp" style="margin-top:6px;">Verify &amp; Enable</button>
      `;
      document.getElementById('btnConfirmTotp').onclick = async () => {
        const code = document.getElementById('verifyTotpInput').value.trim();
        try {
          await state.api.post('/api/me/totp/enable', { code });
          state.user.totpEnabled = true;
          showToast('Two-Factor Authentication enabled!', 'success');
          renderTotpSection();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };
    } catch (err) {
      showToast(err.message, 'error');
    }
  };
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

    el.mySessionsList.innerHTML = '';
    if (!sessions.length) {
      el.mySessionsList.textContent = 'No active sessions.';
    } else {
      for (const s of sessions) {
        const row = document.createElement('div');
        row.className = 'row-item';
        row.innerHTML = `
          <div>
            <strong style="color:#fff;">${escapeHtml(s.client || 'Browser')}</strong>
            ${s.current ? '<span class="status-pill online" style="margin-left:6px;">Current</span>' : ''}
            <div style="font-size:11px; color:var(--text-dim);">IP ${escapeHtml(s.ip || 'unknown')} · Last seen ${new Date(s.last_seen).toLocaleString()}</div>
          </div>
          ${!s.current ? '<button class="btn btn-danger" style="padding:3px 8px; font-size:11px;">Revoke</button>' : ''}
        `;
        const btn = row.querySelector('button');
        if (btn) {
          btn.onclick = async () => {
            await state.api.del(`/api/me/sessions/${s.id}`);
            loadSettingsData();
          };
        }
        el.mySessionsList.appendChild(row);
      }
    }

    el.myAuditList.textContent = events.map((a) =>
      `[${new Date(a.ts).toLocaleString()}] ${String(a.event || 'event').toUpperCase()}${a.device_name ? ` (${a.device_name})` : ''} · ${a.ip || 'local'}`
    ).join('\n') || 'No recent activity.';
  } catch (err) {
    showToast(err.message, 'error');
  }
}

el.btnSaveProfileName.addEventListener('click', async () => {
  const name = el.inputProfileName.value.trim();
  if (!name) return showToast('Name cannot be empty.', 'error');
  try {
    await state.api.patch('/api/me', { name });
    if (state.user) state.user.name = name;
    el.userAvatar.textContent = name[0].toUpperCase();
    showToast('Profile name updated.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnRevokeOtherSessions.addEventListener('click', async () => {
  try {
    const r = await state.api.post('/api/me/sessions/revoke-others', {});
    showToast(`Signed out ${r.revoked || 0} other session(s).`, 'success');
    loadSettingsData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnChangePassword.addEventListener('click', async () => {
  const current = el.inputOldPassword.value;
  const next = el.inputNewPassword.value;
  if (!current || !next) return showToast('Please fill in password fields', 'error');
  try {
    await state.api.post('/api/me/password', { current, next });
    showToast('Password changed successfully! Other sessions signed out.', 'success');
    el.inputOldPassword.value = '';
    el.inputNewPassword.value = '';
    loadSettingsData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Utilities
function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', init);
else init();
