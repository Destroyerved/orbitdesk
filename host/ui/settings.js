let currentConfig = {};
let currentState = { control: 'offline', sessions: [] };
let currentServer = {};
let linkMode = 'creds';

function showToast(msg, type = 'info') {
  const c = document.getElementById('toastContainer');
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  c.appendChild(t);
  setTimeout(() => t.remove(), 4000);
}

function switchTab(tabId) {
  document.querySelectorAll('.nav-item').forEach((i) => i.classList.toggle('active', i.getAttribute('data-tab') === tabId));
  document.querySelectorAll('.tab-content').forEach((c) => c.classList.toggle('active', c.id === tabId));
}

document.querySelectorAll('.nav-item').forEach((item) => {
  item.addEventListener('click', () => switchTab(item.getAttribute('data-tab')));
});

async function computeFingerprint(publicKeyB64) {
  if (!publicKeyB64) return '—';
  let s = publicKeyB64.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(hash.subarray(0, 12), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return hex.match(/.{4}/g).join('-');
}

function renderStatus() {
  const statusText = document.getElementById('hostStatusText');
  const badge = document.getElementById('hostStatusBadge');
  const s = currentConfig.paused ? 'paused' : (currentState.control || 'offline');
  statusText.textContent = s.toUpperCase();
  if (s === 'online') {
    badge.style.background = 'rgba(16, 185, 129, 0.15)';
    badge.style.color = '#34d399';
  } else if (s === 'paused') {
    badge.style.background = 'rgba(245, 158, 11, 0.2)';
    badge.style.color = '#fcd34d';
  } else {
    badge.style.background = 'rgba(239, 68, 68, 0.2)';
    badge.style.color = '#fca5a5';
  }
}

function renderActiveSessions() {
  const list = document.getElementById('activeSessionsList');
  const btnAll = document.getElementById('btnDisconnectAll');
  const sessions = currentState.sessions || [];
  if (!sessions.length) {
    btnAll.style.display = 'none';
    list.innerHTML = 'No active remote connections.';
    return;
  }
  btnAll.style.display = 'inline-flex';
  list.innerHTML = '';
  for (const s of sessions) {
    const row = document.createElement('div');
    row.className = 'session-row';
    const meta = document.createElement('div');
    const title = document.createElement('div');
    title.style.fontWeight = '600';
    title.textContent = `${s.email || 'user'} · ${s.purpose || 'desktop'} (${s.transport || 'relay'})`;
    const sub = document.createElement('div');
    sub.style.fontSize = '11px';
    sub.style.color = 'var(--text-muted)';
    sub.textContent = `${s.ip || 'unknown'} · ${s.control ? 'Full control' : 'View only'} · Started ${new Date(s.started).toLocaleTimeString()}`;
    meta.append(title, sub);

    const kickBtn = document.createElement('button');
    kickBtn.className = 'btn btn-danger';
    kickBtn.style.padding = '5px 10px';
    kickBtn.style.fontSize = '12px';
    kickBtn.textContent = 'Disconnect';
    kickBtn.addEventListener('click', () => window.host?.kick(s.sid));

    row.append(meta, kickBtn);
    list.appendChild(row);
  }
}

function renderServerState(srv) {
  currentServer = srv || {};
  const toggleBtn = document.getElementById('btnToggleServer');
  toggleBtn.textContent = currentServer.running ? 'Stop Server' : 'Start Server';
  toggleBtn.className = currentServer.running ? 'btn btn-danger' : 'btn btn-primary';
  if (currentServer.localUrl) document.getElementById('inputLocalUrl').value = currentServer.localUrl;

  const publicUrl = currentServer.publicUrl || currentServer.cfUrl || currentServer.localUrl || '';
  const box = document.getElementById('activePublicUrlBox');
  if (currentServer.running && publicUrl) {
    box.style.display = 'block';
    document.getElementById('publicUrlText').textContent = publicUrl;
  } else {
    box.style.display = 'none';
    document.getElementById('qrBox').style.display = 'none';
  }
}

async function applyConfig(cfg, hostname = '') {
  currentConfig = cfg || {};
  document.getElementById('inputDeviceName').value = currentConfig.deviceName || hostname || '';
  document.getElementById('inputServerUrl').value = currentConfig.serverUrl || '';

  if (currentConfig.ownerEmail || currentConfig.linked) {
    document.getElementById('ownerGroup').style.display = 'block';
    document.getElementById('inputOwnerEmail').value = currentConfig.ownerEmail || 'Linked';
    document.getElementById('btnUnlinkAccount').style.display = 'inline-flex';
    document.getElementById('unlinkedBanner').style.display = 'none';
    document.getElementById('allInOneSection').style.display = 'none';
  } else {
    document.getElementById('ownerGroup').style.display = 'none';
    document.getElementById('btnUnlinkAccount').style.display = 'none';
    document.getElementById('unlinkedBanner').style.display = 'flex';
    document.getElementById('allInOneSection').style.display = 'block';
  }

  if (currentConfig.publicKey) {
    document.getElementById('fingerprintGroup').style.display = 'block';
    document.getElementById('inputFingerprint').value = await computeFingerprint(currentConfig.publicKey);
  } else {
    document.getElementById('fingerprintGroup').style.display = 'none';
  }

  const pinBadge = document.getElementById('pinStatusBadge');
  const clearBtn = document.getElementById('btnClearPin');
  if (currentConfig.hasPin) {
    pinBadge.textContent = 'Password Configured';
    pinBadge.style.background = 'rgba(16, 185, 129, 0.15)';
    pinBadge.style.color = '#34d399';
    clearBtn.style.display = 'inline-flex';
  } else {
    pinBadge.textContent = 'No Password Set';
    pinBadge.style.background = 'rgba(100,116,139,0.2)';
    pinBadge.style.color = '#94a3b8';
    clearBtn.style.display = 'none';
  }

  document.getElementById('checkUnattended').checked = !!currentConfig.unattended;
  document.getElementById('inputApprovalTimeout').value = currentConfig.approvalTimeout || 30;
  document.getElementById('checkShowBorder').checked = !!currentConfig.showBorder;
  document.getElementById('checkNotify').checked = !!currentConfig.notifyOnSession;
  document.getElementById('checkAutoStart').checked = !!currentConfig.autoStart;
  document.getElementById('checkPaused').checked = !!currentConfig.paused;

  const perms = currentConfig.permissions || {};
  document.querySelectorAll('#permissionsGrid input').forEach((chk) => {
    const p = chk.getAttribute('data-perm');
    chk.checked = perms[p] !== false;
  });

  if (Array.isArray(currentConfig.tunnelTargets)) {
    document.getElementById('inputTunnelTargets').value = currentConfig.tunnelTargets.join(', ');
  }

  const es = currentConfig.embeddedServer || {};
  document.getElementById('inputServerPort').value = es.port || 7443;
  document.getElementById('selectExposure').value = es.exposure || 'none';
  document.getElementById('customUrlGroup').style.display = es.exposure === 'custom' ? 'block' : 'none';
  if (es.exposure === 'custom' && es.publicUrl) {
    document.getElementById('inputCustomUrl').value = es.publicUrl;
  }

  renderStatus();
}

async function loadData() {
  if (!window.host) return;
  const data = await window.host.get();
  currentState = data.state || { control: 'offline', sessions: [] };
  document.getElementById('versionText').textContent = 'v' + (data.version || '1.0.0');

  await applyConfig(data.config, data.hostname);
  renderServerState(data.server);
  renderActiveSessions();

  const logs = await window.host.serverLog().catch(() => []);
  if (Array.isArray(logs) && logs.length) {
    const el = document.getElementById('serverLogs');
    el.textContent = logs.join('\n');
    el.scrollTop = el.scrollHeight;
  }

  checkSsh();
  checkTailscale();
  loadHistory();
}

async function checkSsh() {
  if (!window.host) return;
  try {
    const status = await window.host.sshStatus();
    const badge = document.getElementById('sshStatusBadge');
    badge.textContent = status.toUpperCase();
    if (status === 'running') {
      badge.style.background = 'rgba(16, 185, 129, 0.15)';
      badge.style.color = '#34d399';
      document.getElementById('btnEnableSsh').style.display = 'none';
    } else {
      badge.style.background = 'rgba(239, 68, 68, 0.2)';
      badge.style.color = '#fca5a5';
      document.getElementById('btnEnableSsh').style.display = 'inline-flex';
    }
  } catch {}
}

async function checkTailscale() {
  if (!window.host) return;
  try {
    const ts = await window.host.tailscale();
    const hint = document.getElementById('tailscaleHint');
    if (ts?.installed && ts.running && ts.dnsName) {
      hint.textContent = `· Tailscale ready (${ts.dnsName})`;
    } else if (ts?.installed) {
      hint.textContent = '· Tailscale installed (not signed in)';
    } else {
      hint.textContent = '';
    }
  } catch {}
}

async function loadHistory() {
  if (!window.host) return;
  const history = await window.host.history();
  const container = document.getElementById('historyList');
  if (!history || !history.length) {
    container.textContent = 'No past connections.';
    return;
  }
  container.textContent = history.map((h) =>
    `[${new Date(h.ts).toLocaleTimeString()}] ${String(h.event || 'event').toUpperCase()} - ${h.email || 'remote'} (${h.purpose || 'session'}) from ${h.ip || 'LAN'}`
  ).join('\n');
}

// Link mode toggle
document.getElementById('modeCredsBtn').addEventListener('click', () => {
  linkMode = 'creds';
  document.getElementById('modeCredsBtn').classList.add('active');
  document.getElementById('modeCodeBtn').classList.remove('active');
  document.getElementById('linkCredsFields').style.display = 'block';
  document.getElementById('linkCodeFields').style.display = 'none';
});

document.getElementById('modeCodeBtn').addEventListener('click', () => {
  linkMode = 'code';
  document.getElementById('modeCodeBtn').classList.add('active');
  document.getElementById('modeCredsBtn').classList.remove('active');
  document.getElementById('linkCodeFields').style.display = 'block';
  document.getElementById('linkCredsFields').style.display = 'none';
});

document.getElementById('btnSaveProfile').addEventListener('click', async () => {
  try {
    const cfg = await window.host?.set({ deviceName: document.getElementById('inputDeviceName').value });
    if (cfg) await applyConfig(cfg);
    showToast('Machine profile saved.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('btnLinkAccount').addEventListener('click', async () => {
  try {
    const payload = {
      serverUrl: document.getElementById('inputServerUrl').value,
      deviceName: document.getElementById('inputDeviceName').value,
    };
    if (linkMode === 'code') {
      payload.code = document.getElementById('inputLinkCode').value.trim();
    } else {
      payload.email = document.getElementById('inputLinkEmail').value.trim();
      payload.password = document.getElementById('inputLinkPassword').value;
      payload.totp = document.getElementById('inputLinkTotp').value.trim();
    }
    const res = await window.host?.link(payload);
    if (res?.needTotp) {
      document.getElementById('totpGroup').style.display = 'block';
      showToast('Enter your 6-digit TOTP code and click Link again.', 'info');
      return;
    }
    showToast('Device linked to OrbitDesk account!', 'success');
    await loadData();
  } catch (err) {
    showToast('Linking failed: ' + err.message, 'error');
  }
});

document.getElementById('btnUnlinkAccount').addEventListener('click', async () => {
  if (!confirm('Unlink this PC? It will no longer be remotely accessible.')) return;
  try {
    await window.host?.unlink();
    showToast('Device unlinked.', 'success');
    await loadData();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('btnSetupAllInOne').addEventListener('click', async () => {
  const btn = document.getElementById('btnSetupAllInOne');
  btn.disabled = true;
  btn.textContent = 'Setting up…';
  try {
    await window.host?.setupAllInOne({
      name: document.getElementById('aioName').value.trim() || 'Owner',
      email: document.getElementById('aioEmail').value.trim(),
      password: document.getElementById('aioPassword').value,
      port: Number(document.getElementById('aioPort').value) || 7443,
      deviceName: document.getElementById('inputDeviceName').value,
    });
    showToast('Embedded server started and PC linked!', 'success');
    await loadData();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run All-in-One Local Setup';
  }
});

document.getElementById('btnSetPin').addEventListener('click', async () => {
  const pin = document.getElementById('inputPin').value;
  if (!pin) return showToast('Enter a password of at least 8 characters.', 'error');
  try {
    const cfg = await window.host?.setPin(pin);
    document.getElementById('inputPin').value = '';
    if (cfg) await applyConfig(cfg);
    showToast('Access password updated and unattended access enabled.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('btnClearPin').addEventListener('click', async () => {
  try {
    const cfg = await window.host?.setPin(null);
    if (cfg) await applyConfig(cfg);
    showToast('Access password cleared; unattended access disabled.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('checkUnattended').addEventListener('change', async (e) => {
  if (e.target.checked && !currentConfig.hasPin) {
    e.target.checked = false;
    showToast('Set an access password above before enabling unattended access.', 'error');
    return;
  }
  const cfg = await window.host?.set({ unattended: e.target.checked });
  if (cfg) await applyConfig(cfg);
});

document.getElementById('inputApprovalTimeout').addEventListener('change', async (e) => {
  const cfg = await window.host?.set({ approvalTimeout: Number(e.target.value) || 30 });
  if (cfg) await applyConfig(cfg);
  showToast('Approval timeout updated.', 'success');
});

document.querySelectorAll('#permissionsGrid input').forEach((chk) => {
  chk.addEventListener('change', async () => {
    const permissions = {};
    document.querySelectorAll('#permissionsGrid input').forEach((c) => {
      permissions[c.getAttribute('data-perm')] = c.checked;
    });
    await window.host?.set({ permissions });
  });
});

['checkShowBorder', 'checkNotify', 'checkAutoStart', 'checkPaused'].forEach((id) => {
  document.getElementById(id).addEventListener('change', async (e) => {
    const map = {
      checkShowBorder: 'showBorder',
      checkNotify: 'notifyOnSession',
      checkAutoStart: 'autoStart',
      checkPaused: 'paused',
    };
    const cfg = await window.host?.set({ [map[id]]: e.target.checked });
    if (cfg) await applyConfig(cfg);
  });
});

document.getElementById('btnSaveTunnels').addEventListener('click', async () => {
  const val = document.getElementById('inputTunnelTargets').value;
  const targets = val.split(',').map((s) => s.trim()).filter(Boolean);
  const cfg = await window.host?.set({ tunnelTargets: targets });
  if (cfg) await applyConfig(cfg);
  showToast('Tunnel whitelist saved.', 'success');
});

document.getElementById('btnEnableSsh').addEventListener('click', async () => {
  const btn = document.getElementById('btnEnableSsh');
  btn.disabled = true;
  btn.textContent = 'Configuring SSH…';
  try {
    await window.host?.sshEnable();
    await checkSsh();
    showToast('OpenSSH status refreshed.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Enable OpenSSH Server (Localhost Only)';
  }
});

document.getElementById('btnToggleServer').addEventListener('click', async () => {
  const isRunning = document.getElementById('btnToggleServer').textContent.includes('Stop');
  try {
    const res = await window.host?.server(isRunning ? 'stop' : 'start', {
      port: Number(document.getElementById('inputServerPort').value) || 7443,
    });
    if (res?.config) await applyConfig(res.config);
    if (res?.server) renderServerState(res.server);
    showToast(isRunning ? 'Embedded server stopped.' : 'Embedded server started.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('selectExposure').addEventListener('change', (e) => {
  document.getElementById('customUrlGroup').style.display = e.target.value === 'custom' ? 'block' : 'none';
});

document.getElementById('btnApplyExposure').addEventListener('click', async () => {
  const method = document.getElementById('selectExposure').value;
  const url = document.getElementById('inputCustomUrl').value.trim();
  const btn = document.getElementById('btnApplyExposure');
  btn.disabled = true;
  try {
    const res = await window.host?.server('expose', { method, url });
    if (res?.config) await applyConfig(res.config);
    if (res?.server) renderServerState(res.server);
    showToast('Exposure settings applied.', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('btnCopyPublicUrl').addEventListener('click', async () => {
  const url = document.getElementById('publicUrlText').textContent;
  if (!url) return;
  await navigator.clipboard?.writeText(url).catch(() => {});
  showToast('Public URL copied!', 'success');
});

document.getElementById('btnOpenWebApp').addEventListener('click', () => {
  const url = document.getElementById('publicUrlText').textContent;
  if (url) window.host?.open(url.replace(/\/$/, '') + '/app');
});

document.getElementById('btnShowQr').addEventListener('click', async () => {
  const qrBox = document.getElementById('qrBox');
  if (qrBox.style.display === 'block') {
    qrBox.style.display = 'none';
    return;
  }
  const url = document.getElementById('publicUrlText').textContent;
  if (!url) return;
  const dataUrl = await window.host?.qr(url.replace(/\/$/, '') + '/app');
  if (dataUrl) {
    document.getElementById('qrImage').src = dataUrl;
    qrBox.style.display = 'block';
  }
});

document.getElementById('btnDisconnectAll').addEventListener('click', () => {
  window.host?.kick('*');
});

window.host?.on('server-log-line', (line) => {
  const el = document.getElementById('serverLogs');
  el.textContent = (el.textContent === 'Server is stopped.' ? '' : el.textContent + '\n') + line;
  if (el.textContent.length > 8000) el.textContent = el.textContent.slice(-8000);
  el.scrollTop = el.scrollHeight;
});

window.host?.on('state', (s) => {
  currentState = s || currentState;
  renderStatus();
  renderActiveSessions();
  loadHistory();
});

window.host?.on('config', (cfg) => {
  applyConfig(cfg);
});

window.host?.on('server', (srv) => {
  renderServerState(srv);
});

window.host?.on('navigate', (page) => {
  if (page) switchTab('tab-' + page.replace(/^tab-/, ''));
});

window.addEventListener('DOMContentLoaded', loadData);
