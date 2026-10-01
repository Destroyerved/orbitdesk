import { OrbitApi, ControlSocket, connectToDevice, CH } from './lib/protocol/index.js';
import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';

// Application State
const state = {
  serverUrl: window.location.origin.includes('http') ? window.location.origin : 'http://127.0.0.1:7443',
  token: localStorage.getItem('orbit_token'),
  user: null,
  api: null,
  control: null,
  devices: [],
  activeSession: null,
  authMode: 'login', // 'login' | 'register'
};

// UI Elements
const el = {
  // Nav
  tabDevices: document.getElementById('tabDevices'),
  tabTunnels: document.getElementById('tabTunnels'),
  tabAdmin: document.getElementById('tabAdmin'),
  tabSettings: document.getElementById('tabSettings'),
  userBadge: document.getElementById('userBadge'),
  userAvatar: document.getElementById('userAvatar'),
  userEmailText: document.getElementById('userEmailText'),
  btnSignInModal: document.getElementById('btnSignInModal'),
  btnSignOut: document.getElementById('btnSignOut'),
  // Views
  devicesView: document.getElementById('devicesView'),
  tunnelsView: document.getElementById('tunnelsView'),
  adminView: document.getElementById('adminView'),
  settingsView: document.getElementById('settingsView'),
  devicesList: document.getElementById('devicesList'),
  // Modals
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
  // Pin modal
  pinModal: document.getElementById('pinModal'),
  pinInput: document.getElementById('pinInput'),
  pinModalReason: document.getElementById('pinModalReason'),
  btnCancelPin: document.getElementById('btnCancelPin'),
  btnSubmitPin: document.getElementById('btnSubmitPin'),
  // Link device modal
  linkDeviceModal: document.getElementById('linkDeviceModal'),
  btnAddDeviceModal: document.getElementById('btnAddDeviceModal'),
  btnGenerateLinkCode: document.getElementById('btnGenerateLinkCode'),
  linkCodeDisplay: document.getElementById('linkCodeDisplay'),
  btnCloseLinkModal: document.getElementById('btnCloseLinkModal'),
  btnCloseLinkModalBtn: document.getElementById('btnCloseLinkModalBtn'),
  // Share modal
  shareDeviceModal: document.getElementById('shareDeviceModal'),
  shareEmailInput: document.getElementById('shareEmailInput'),
  btnCancelShare: document.getElementById('btnCancelShare'),
  btnConfirmShare: document.getElementById('btnConfirmShare'),
  btnCloseShareModal: document.getElementById('btnCloseShareModal'),
  // Remote Desktop
  remoteDesktopView: document.getElementById('remoteDesktopView'),
  sessionDeviceName: document.getElementById('sessionDeviceName'),
  sessionTransportPill: document.getElementById('sessionTransportPill'),
  sessionStateText: document.getElementById('sessionStateText'),
  selectDisplaySource: document.getElementById('selectDisplaySource'),
  btnSyncClipboard: document.getElementById('btnSyncClipboard'),
  btnToggleFullscreen: document.getElementById('btnToggleFullscreen'),
  btnDisconnectDesktop: document.getElementById('btnDisconnectDesktop'),
  remoteVideo: document.getElementById('remoteVideo'),
  remoteCanvas: document.getElementById('remoteCanvas'),
  // Remote Terminal
  remoteTerminalView: document.getElementById('remoteTerminalView'),
  termDeviceName: document.getElementById('termDeviceName'),
  selectShellType: document.getElementById('selectShellType'),
  btnDisconnectTerminal: document.getElementById('btnDisconnectTerminal'),
  terminalContainer: document.getElementById('terminalContainer'),
  // Remote Files
  remoteFilesView: document.getElementById('remoteFilesView'),
  filesDeviceName: document.getElementById('filesDeviceName'),
  selectDrive: document.getElementById('selectDrive'),
  filePathInput: document.getElementById('filePathInput'),
  btnFileUp: document.getElementById('btnFileUp'),
  btnFileRefresh: document.getElementById('btnFileRefresh'),
  btnTriggerUpload: document.getElementById('btnTriggerUpload'),
  fileUploadInput: document.getElementById('fileUploadInput'),
  fileTableBody: document.getElementById('fileTableBody'),
  btnDisconnectFiles: document.getElementById('btnDisconnectFiles'),
  // Admin & Settings
  btnCreateInviteModal: document.getElementById('btnCreateInviteModal'),
  adminUsersList: document.getElementById('adminUsersList'),
  adminInvitesList: document.getElementById('adminInvitesList'),
  adminAuditLogs: document.getElementById('adminAuditLogs'),
  btnSetupTotp: document.getElementById('btnSetupTotp'),
  totpSection: document.getElementById('totpSection'),
  btnChangePassword: document.getElementById('btnChangePassword'),
  inputOldPassword: document.getElementById('inputOldPassword'),
  inputNewPassword: document.getElementById('inputNewPassword'),
  btnRefreshDevices: document.getElementById('btnRefreshDevices'),
  toastContainer: document.getElementById('toastContainer'),
};

// Toast notification helper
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

// Switch Top Nav View
function switchView(viewId) {
  document.querySelectorAll('.view-container').forEach((v) => v.classList.remove('active'));
  document.querySelectorAll('.header-nav .nav-link').forEach((l) => l.classList.remove('active'));
  const targetView = document.getElementById(viewId);
  if (targetView) targetView.classList.add('active');
  const targetTab = document.querySelector(`[data-view="${viewId}"]`);
  if (targetTab) targetTab.classList.add('active');

  if (viewId === 'adminView') loadAdminData();
}

document.querySelectorAll('.header-nav .nav-link').forEach((link) => {
  link.addEventListener('click', () => switchView(link.getAttribute('data-view')));
});

document.getElementById('navBrand').addEventListener('click', () => switchView('devicesView'));

// -------------------------------------------------------------
// Authentication & Initialization
// -------------------------------------------------------------
async function init() {
  el.authServerInput.value = state.serverUrl;
  state.api = new OrbitApi(state.serverUrl, state.token);

  try {
    const config = await state.api.get('/api/config');
    if (config.setupRequired) {
      state.authMode = 'register';
      setAuthModalMode('setup');
      showAuthModal();
      return;
    }
  } catch (err) {
    console.warn('Config fetch notice:', err.message);
  }

  if (state.token) {
    try {
      const user = await state.api.get('/api/me');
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
  localStorage.setItem('orbit_token', token);
  state.api = new OrbitApi(state.serverUrl, token);

  el.userEmailText.textContent = user.email;
  el.userAvatar.textContent = (user.name || user.email || 'U')[0].toUpperCase();
  el.userBadge.style.display = 'flex';
  el.btnSignOut.style.display = 'inline-flex';
  el.btnSignInModal.style.display = 'none';

  if (user.role === 'admin') el.tabAdmin.style.display = 'flex';
  else el.tabAdmin.style.display = 'none';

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
      renderDevices();
    }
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
    el.authModalTitle.textContent = 'Register with Invite Code';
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
el.btnSignOut.addEventListener('click', () => {
  localStorage.removeItem('orbit_token');
  state.token = null;
  state.user = null;
  if (state.control) state.control.close();
  window.location.reload();
});

el.btnToggleAuthMode.addEventListener('click', () => {
  setAuthModalMode(state.authMode === 'login' ? 'register' : 'login');
});

el.btnSubmitAuth.addEventListener('click', async () => {
  const server = el.authServerInput.value.trim().replace(/\/$/, '') || state.serverUrl;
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
});

// -------------------------------------------------------------
// Devices Dashboard
// -------------------------------------------------------------
async function loadDevices() {
  if (!state.api) return;
  try {
    const list = await state.api.get('/api/devices');
    state.devices = list;
    renderDevices();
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

    const osIcon = d.platform === 'win32' || String(info.os || '').toLowerCase().includes('win') ? '🪟' : (String(info.os || '').toLowerCase().includes('mac') ? '🍎' : '🐧');
    const cpuStr = info.cpu !== undefined ? `${info.cpu}%` : '—';
    const ramStr = info.memTotal && info.memFree ? `${Math.round((info.memTotal - info.memFree) / (1024 * 1024 * 1024))}G` : '—';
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

      <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; font-size: 11px;">
        <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" data-action="share" data-id="${d.id}">🔗 Share</button>
        ${d.role !== 'shared' ? `<button class="btn btn-danger" style="padding: 4px 8px; font-size: 11px;" data-action="delete" data-id="${d.id}">✕ Remove</button>` : ''}
      </div>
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

    const cleanup = () => {
      el.pinModal.classList.remove('active');
      el.btnSubmitPin.onclick = null;
      el.btnCancelPin.onclick = null;
    };

    el.btnSubmitPin.onclick = () => {
      const pin = el.pinInput.value;
      cleanup();
      resolve(pin);
    };

    el.btnCancelPin.onclick = () => {
      cleanup();
      resolve(null);
    };
  });
}

// -------------------------------------------------------------
// Remote Desktop Session
// -------------------------------------------------------------
async function startDesktopSession(device) {
  showToast(`Connecting to ${device.name}…`, 'info');
  el.remoteDesktopView.classList.add('active');
  el.sessionDeviceName.textContent = device.name;
  el.sessionStateText.textContent = 'Connecting…';

  try {
    const mux = await connectToDevice({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'desktop',
      askPin: promptHostPin,
      onState: (s) => (el.sessionStateText.textContent = s),
    });

    state.activeSession = { mux, device, type: 'desktop' };
    el.sessionStateText.textContent = 'Secure Pipe Active';

    mux.on('transport', (t) => {
      el.sessionTransportPill.textContent = t === 'p2p' ? 'Direct P2P' : 'Encrypted Relay';
    });

    // Populate display sources
    if (mux.host?.sources) {
      el.selectDisplaySource.innerHTML = '';
      for (const s of mux.host.sources) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name || `Display (${s.rect.width}x${s.rect.height})`;
        el.selectDisplaySource.appendChild(opt);
      }
      if (mux.host.sources.length > 1) el.selectDisplaySource.style.display = 'inline-block';
    }

    // Attempt WebRTC negotiation for 60fps video
    setupWebRtcViewer(mux);

    // Setup fallback frame reception over CH.SCREEN
    setupCanvasViewer(mux);

    // Setup input handling
    setupInputHandlers(mux);
  } catch (err) {
    showToast(err.message, 'error');
    closeDesktopSession();
  }
}

async function setupWebRtcViewer(mux) {
  try {
    const iceRes = await state.api.get('/api/ice').catch(() => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }));
    const pc = new RTCPeerConnection({ iceServers: iceRes.iceServers || [] });
    state.activeSession.pc = pc;

    // Create high-throughput data channel to trigger P2P upgrade in mux
    const dc = pc.createDataChannel('orbit-mux');
    mux.attachDataChannel(dc);

    pc.onicecandidate = (e) => {
      if (e.candidate) mux.sendJson(CH.CTRL, { t: 'webrtc:candidate', candidate: e.candidate });
    };

    pc.ontrack = (e) => {
      el.remoteVideo.srcObject = e.streams[0];
      el.remoteVideo.style.display = 'block';
      el.remoteCanvas.style.display = 'none';
      el.remoteVideo.play().catch(() => {});
    };

    mux.on('json:' + CH.CTRL, async (m) => {
      if (m.t === 'webrtc:answer') {
        await pc.setRemoteDescription(new RTCSessionDescription(m.sdp));
      } else if (m.t === 'webrtc:candidate' && m.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(m.candidate)).catch(() => {});
      }
    });

    // Create offer with video recvonly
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
  mux.on('bin:' + CH.SCREEN, (frameId, data) => {
    // Only display canvas if WebRTC video track isn't active
    if (el.remoteVideo.style.display === 'block' && el.remoteVideo.videoWidth > 0) return;

    el.remoteCanvas.style.display = 'block';
    el.remoteVideo.style.display = 'none';

    const blob = new Blob([data], { type: 'image/jpeg' });
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    img.onload = () => {
      el.remoteCanvas.width = img.width;
      el.remoteCanvas.height = img.height;
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(img.src);
    };
  });
}

function setupInputHandlers(mux) {
  const target = el.desktopStage;

  function sendEvent(ev) {
    if (!mux || mux.closed) return;
    mux.sendJson(CH.INPUT, [ev]);
  }

  function getCoords(e) {
    const activeEl = el.remoteVideo.style.display === 'block' ? el.remoteVideo : el.remoteCanvas;
    const r = activeEl.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    return { x, y };
  }

  target.onmousemove = (e) => {
    const { x, y } = getCoords(e);
    sendEvent({ type: 'mousemove', x, y });
  };

  target.onmousedown = (e) => {
    const { x, y } = getCoords(e);
    const btn = e.button === 2 ? 'right' : (e.button === 1 ? 'middle' : 'left');
    sendEvent({ type: 'mousedown', button: btn, x, y });
  };

  target.onmouseup = (e) => {
    const { x, y } = getCoords(e);
    const btn = e.button === 2 ? 'right' : (e.button === 1 ? 'middle' : 'left');
    sendEvent({ type: 'mouseup', button: btn, x, y });
  };

  target.oncontextmenu = (e) => e.preventDefault();

  target.onwheel = (e) => {
    e.preventDefault();
    const { x, y } = getCoords(e);
    sendEvent({ type: 'wheel', deltaX: e.deltaX, deltaY: e.deltaY, x, y });
  };

  // Keyboard
  window.addEventListener('keydown', (e) => {
    if (!state.activeSession || state.activeSession.type !== 'desktop') return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    e.preventDefault();
    sendEvent({ type: 'keydown', key: e.key, code: e.code });
  });

  window.addEventListener('keyup', (e) => {
    if (!state.activeSession || state.activeSession.type !== 'desktop') return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    e.preventDefault();
    sendEvent({ type: 'keyup', key: e.key, code: e.code });
  });

  // Virtual Keyboard Bar
  document.querySelectorAll('.vk-key').forEach((btn) => {
    btn.onclick = () => {
      const vk = btn.getAttribute('data-vk');
      if (vk === 'cad') {
        sendEvent({ type: 'shortcut', name: 'ctrl-alt-del' });
      } else if (vk === 'win') {
        sendEvent({ type: 'keydown', key: 'Meta', code: 'MetaLeft' });
        setTimeout(() => sendEvent({ type: 'keyup', key: 'Meta', code: 'MetaLeft' }), 50);
      } else if (vk === 'alttab') {
        sendEvent({ type: 'shortcut', name: 'alt-tab' });
      } else {
        const keyMap = {
          esc: { key: 'Escape', code: 'Escape' },
          tab: { key: 'Tab', code: 'Tab' },
          enter: { key: 'Enter', code: 'Enter' },
          backspace: { key: 'Backspace', code: 'Backspace' },
          up: { key: 'ArrowUp', code: 'ArrowUp' },
          down: { key: 'ArrowDown', code: 'ArrowDown' },
          left: { key: 'ArrowLeft', code: 'ArrowLeft' },
          right: { key: 'ArrowRight', code: 'ArrowRight' },
        };
        const k = keyMap[vk];
        if (k) {
          sendEvent({ type: 'keydown', ...k });
          setTimeout(() => sendEvent({ type: 'keyup', ...k }), 50);
        }
      }
    };
  });
}

function closeDesktopSession() {
  if (state.activeSession?.mux) state.activeSession.mux.close();
  if (state.activeSession?.pc) state.activeSession.pc.close();
  el.remoteVideo.srcObject = null;
  el.remoteDesktopView.classList.remove('active');
  state.activeSession = null;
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
    state.activeSession.mux.sendJson(CH.CTRL, { t: 'clipboard:write', text });
    showToast('Clipboard synchronized to remote PC', 'success');
  } catch {
    showToast('Clipboard access denied by browser', 'error');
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
    const mux = await connectToDevice({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'shell',
      askPin: promptHostPin,
    });

    state.activeSession = { mux, device, type: 'shell' };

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

    const shell = el.selectShellType.value;
    const streamId = 1;

    // Open PTY stream
    await mux.request(CH.TERM, { t: 'open', sid: streamId, cols: term.cols, rows: term.rows, shell });

    term.onData((data) => {
      mux.sendBin(CH.TERM, streamId, new TextEncoder().encode(data));
    });

    mux.on('bin:' + CH.TERM, (sid, chunk) => {
      term.write(new TextDecoder().decode(chunk));
    });

    window.onresize = () => {
      fit.fit();
      mux.sendJson(CH.TERM, { t: 'resize', sid: streamId, cols: term.cols, rows: term.rows });
    };
  } catch (err) {
    showToast(err.message, 'error');
    closeTerminalSession();
  }
}

function closeTerminalSession() {
  if (state.activeSession?.mux) state.activeSession.mux.close();
  el.remoteTerminalView.classList.remove('active');
  state.activeSession = null;
}

el.btnDisconnectTerminal.addEventListener('click', closeTerminalSession);

// -------------------------------------------------------------
// Remote File Manager Session
// -------------------------------------------------------------
let currentRemotePath = 'C:\\';

async function startFilesSession(device) {
  showToast(`Connecting to file system on ${device.name}…`, 'info');
  el.remoteFilesView.classList.add('active');
  el.filesDeviceName.textContent = `${device.name} — Files`;

  try {
    const mux = await connectToDevice({
      server: state.serverUrl,
      control: state.control,
      deviceId: device.id,
      purpose: 'files',
      askPin: promptHostPin,
    });

    state.activeSession = { mux, device, type: 'files' };

    // Query drives
    const driveRes = await mux.request(CH.FILES, { t: 'drives' }).catch(() => ({ drives: ['C:\\'] }));
    el.selectDrive.innerHTML = '';
    for (const d of driveRes.drives || ['C:\\']) {
      const opt = document.createElement('option');
      opt.value = d;
      opt.textContent = d;
      el.selectDrive.appendChild(opt);
    }

    currentRemotePath = driveRes.drives?.[0] || 'C:\\';
    loadRemoteDirectory(currentRemotePath);
  } catch (err) {
    showToast(err.message, 'error');
    closeFilesSession();
  }
}

async function loadRemoteDirectory(dirPath) {
  if (!state.activeSession?.mux) return;
  el.filePathInput.value = dirPath;
  el.fileTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Loading directory…</td></tr>';

  try {
    const res = await state.activeSession.mux.request(CH.FILES, { t: 'list', path: dirPath });
    el.fileTableBody.innerHTML = '';

    if (!res.items || !res.items.length) {
      el.fileTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: var(--text-muted);">Empty folder</td></tr>';
      return;
    }

    // Sort folders first, then files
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
        <td style="text-align: right;">
          ${!item.isDir ? `<button class="btn btn-secondary" style="padding: 3px 8px; font-size: 11px;" data-file-action="download" data-path="${escapeHtml(item.path)}" data-name="${escapeHtml(item.name)}">⬇</button>` : ''}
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
        b.onclick = (e) => {
          e.stopPropagation();
          const action = b.getAttribute('data-file-action');
          const p = b.getAttribute('data-path');
          if (action === 'delete') {
            if (confirm(`Delete ${p}?`)) {
              state.activeSession.mux.request(CH.FILES, { t: 'delete', path: p, trash: true }).then(() => loadRemoteDirectory(currentRemotePath));
            }
          } else if (action === 'download') {
            downloadRemoteFile(p, b.getAttribute('data-name'));
          }
        };
      });

      el.fileTableBody.appendChild(tr);
    }
  } catch (err) {
    showToast('Failed to read directory: ' + err.message, 'error');
  }
}

async function downloadRemoteFile(remotePath, fileName) {
  showToast(`Starting download: ${fileName}…`, 'info');
  const mux = state.activeSession.mux;
  const sid = mux.nextStreamId();
  const chunks = [];

  const onBin = (id, chunk) => {
    if (id === sid) chunks.push(chunk);
  };
  mux.on('bin:' + CH.FILES, onBin);

  const onJson = (m) => {
    if (m.t === 'download:end' && m.sid === sid) {
      mux.off('bin:' + CH.FILES, onBin);
      mux.off('json:' + CH.FILES, onJson);
      const blob = new Blob(chunks);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName;
      a.click();
      showToast(`Downloaded ${fileName}!`, 'success');
    }
  };
  mux.on('json:' + CH.FILES, onJson);

  await mux.request(CH.FILES, { t: 'download:start', sid, path: remotePath });
}

el.btnFileUp.addEventListener('click', () => {
  const parts = currentRemotePath.replace(/\\$/, '').split(/[\\/]/);
  if (parts.length > 1) {
    parts.pop();
    currentRemotePath = parts.join('\\') + '\\';
    loadRemoteDirectory(currentRemotePath);
  }
});

el.btnFileRefresh.addEventListener('click', () => loadRemoteDirectory(currentRemotePath));

el.selectDrive.addEventListener('change', (e) => {
  currentRemotePath = e.target.value;
  loadRemoteDirectory(currentRemotePath);
});

el.btnTriggerUpload.addEventListener('click', () => el.fileUploadInput.click());

el.fileUploadInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file || !state.activeSession?.mux) return;
  showToast(`Uploading ${file.name}…`, 'info');

  const mux = state.activeSession.mux;
  const sid = mux.nextStreamId();
  const destPath = currentRemotePath.replace(/[\\/]$/, '') + '\\' + file.name;

  await mux.request(CH.FILES, { t: 'upload:start', sid, path: destPath });

  const buffer = await file.arrayBuffer();
  const CHUNK = 64 * 1024;
  for (let i = 0; i < buffer.byteLength; i += CHUNK) {
    const slice = buffer.slice(i, i + CHUNK);
    mux.sendBin(CH.FILES, sid, new Uint8Array(slice));
    await mux.drain();
  }

  await mux.request(CH.FILES, { t: 'upload:end', sid });
  showToast(`Uploaded ${file.name} successfully!`, 'success');
  loadRemoteDirectory(currentRemotePath);
});

function closeFilesSession() {
  if (state.activeSession?.mux) state.activeSession.mux.close();
  el.remoteFilesView.classList.remove('active');
  state.activeSession = null;
}

el.btnDisconnectFiles.addEventListener('click', closeFilesSession);

// -------------------------------------------------------------
// Link Device & Share Device Modals
// -------------------------------------------------------------
el.btnAddDeviceModal.addEventListener('click', () => {
  el.linkDeviceModal.classList.add('active');
  el.linkCodeDisplay.style.display = 'none';
});

el.btnCloseLinkModal.addEventListener('click', () => el.linkDeviceModal.classList.remove('active'));
el.btnCloseLinkModalBtn.addEventListener('click', () => el.linkDeviceModal.classList.remove('active'));

el.btnGenerateLinkCode.addEventListener('click', async () => {
  try {
    const res = await state.api.post('/api/devices/link-code');
    el.linkCodeDisplay.textContent = res.code;
    el.linkCodeDisplay.style.display = 'block';
  } catch (err) {
    showToast(err.message, 'error');
  }
});

let sharingDeviceId = null;
function openShareModal(device) {
  sharingDeviceId = device.id;
  el.shareEmailInput.value = '';
  el.shareDeviceModal.classList.add('active');
}

el.btnCloseShareModal.addEventListener('click', () => el.shareDeviceModal.classList.remove('active'));
el.btnCancelShare.addEventListener('click', () => el.shareDeviceModal.classList.remove('active'));

el.btnConfirmShare.addEventListener('click', async () => {
  const email = el.shareEmailInput.value.trim();
  if (!email || !sharingDeviceId) return;
  try {
    await state.api.post(`/api/devices/${sharingDeviceId}/shares`, { email });
    showToast(`Access shared with ${email}!`, 'success');
    el.shareDeviceModal.classList.remove('active');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function removeDevice(device) {
  if (!confirm(`Are you sure you want to remove "${device.name}"?`)) return;
  try {
    await state.api.del(`/api/devices/${device.id}`);
    showToast(`Device removed.`, 'success');
    loadDevices();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// -------------------------------------------------------------
// Admin & Settings
// -------------------------------------------------------------
async function loadAdminData() {
  if (!state.api || state.user?.role !== 'admin') return;
  try {
    const [users, invites, audits] = await Promise.all([
      state.api.get('/api/admin/users').catch(() => []),
      state.api.get('/api/admin/invites').catch(() => []),
      state.api.get('/api/admin/audit').catch(() => []),
    ]);

    el.adminUsersList.innerHTML = users.map((u) => `
      <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.05);">
        <span>${escapeHtml(u.name || u.email)} <small style="color:var(--text-dim);">(${u.email})</small></span>
        <span class="status-pill online">${u.role}</span>
      </div>
    `).join('') || 'No users found.';

    el.adminInvitesList.innerHTML = invites.map((inv) => `
      <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.05); font-family:var(--font-mono);">
        <span>${escapeHtml(inv.code)}</span>
        <span style="color:var(--text-dim);">${inv.uses_left} uses</span>
      </div>
    `).join('') || 'No active invites.';

    el.adminAuditLogs.innerHTML = audits.map((a) => `
      [${new Date(a.ts).toLocaleTimeString()}] ${a.action.toUpperCase()} - user: ${a.user_id || 'system'} (${a.ip || 'local'})
    `).join('\n') || 'No audit records.';
  } catch (err) {
    console.warn('Admin load failed:', err.message);
  }
}

el.btnCreateInviteModal.addEventListener('click', async () => {
  try {
    const inv = await state.api.post('/api/admin/invites', { maxUses: 5 });
    showToast(`Created invite code: ${inv.code}`, 'success');
    loadAdminData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnSetupTotp.addEventListener('click', async () => {
  try {
    const res = await state.api.post('/api/me/totp/setup');
    el.totpSection.innerHTML = `
      <p style="font-size:13px; color:var(--text-muted); margin-bottom:10px;">Scan this QR code with Google Authenticator or 1Password:</p>
      <img src="${res.qr}" style="width:160px; height:160px; border-radius:8px; margin-bottom:12px; border:2px solid #fff;">
      <div class="form-group">
        <label>Enter 6-digit verification code to confirm</label>
        <input type="text" id="verifyTotpInput" class="form-input" placeholder="123456" maxlength="6" style="width:200px;">
      </div>
      <button class="btn btn-primary" id="btnConfirmTotp" style="margin-top:10px;">Verify & Enable</button>
    `;
    document.getElementById('btnConfirmTotp').onclick = async () => {
      const code = document.getElementById('verifyTotpInput').value;
      try {
        await state.api.post('/api/me/totp/confirm', { code });
        showToast('Two-Factor Authentication enabled!', 'success');
        el.totpSection.innerHTML = '<span class="status-pill online">✓ 2FA Active</span>';
      } catch (err) {
        showToast(err.message, 'error');
      }
    };
  } catch (err) {
    showToast(err.message, 'error');
  }
});

el.btnChangePassword.addEventListener('click', async () => {
  const current = el.inputOldPassword.value;
  const next = el.inputNewPassword.value;
  if (!current || !next) return showToast('Please fill in password fields', 'error');
  try {
    await state.api.post('/api/me/password', { currentPassword: current, newPassword: next });
    showToast('Password changed successfully!', 'success');
    el.inputOldPassword.value = '';
    el.inputNewPassword.value = '';
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Utilities
function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

window.addEventListener('DOMContentLoaded', init);
