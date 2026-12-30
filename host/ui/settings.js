// This PC: setting it up, and everything about it afterwards. The sidebar next to it is shell.js.
// `host` is what preload.js offers this page.
const $ = (id) => document.getElementById(id);

let config = {};
let live = { control: 'offline', sessions: [] };
let server = {};
let reach = null; // what Tailscale reports, see Anywhere.overview()
let onWindows = true;
let busy = false; // "reach it from anywhere" is being set up

/** Errors from the main process arrive as "Error invoking remote method 'x': Error: message". */
const plain = (err) => String(err?.message || err).replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '');

function toast(msg, type = 'info') {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  $('toastContainer').append(t);
  setTimeout(() => t.remove(), type === 'error' ? 7000 : 3500);
}
const attempt = (fn) => async (...a) => { try { await fn(...a); } catch (err) { toast(plain(err), 'error'); } };
const copy = (id, done) => attempt(async () => { await navigator.clipboard.writeText($(id).textContent); toast(done); });
const showError = (id, text) => { $(id).textContent = text; $(id).hidden = !text; };

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k.startsWith('on')) node[k] = v; else node.setAttribute(k, v);
  node.append(...children.filter(Boolean));
  return node;
}

function ask({ title, text = '', input = null, ok }) {
  $('dialogTitle').textContent = title;
  $('dialogText').textContent = text;
  $('dialogText').hidden = !text;
  $('dialogInput').hidden = input === null;
  $('dialogInput').value = input ?? '';
  $('dialogOk').textContent = ok;
  $('dialog').returnValue = '';
  $('dialog').showModal();
  if (input !== null) $('dialogInput').select();
  return new Promise((resolve) => {
    $('dialog').onclose = () => resolve($('dialog').returnValue !== 'ok' ? null : input === null ? true : $('dialogInput').value.trim());
  });
}
// Enter in the text box means OK, not the first button (Cancel).
$('dialogInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('dialog').close('ok'); } });

async function fingerprint(publicKey) {
  if (!publicKey) return '';
  const bytes = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash.subarray(0, 12), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase().match(/.{4}/g).join('-');
}

// ------------------------------------------------------------------ pages
let page = 'pc';
function showPage(name) {
  page = name;
  for (const p of ['pc', 'access', 'history', 'settings']) $(`page-${p}`).hidden = p !== name;
  showScreen();
  scrollTo(0, 0);
  if (name === 'history') renderHistory();
  if (name === 'pc') refreshReach();
}

/** Until this PC is set up there is only that to do, and the settings that count without it. */
function showScreen() {
  if (config.linked === undefined) return; // not known yet
  const on = config.linked;
  $('mainScreen').hidden = !on && page !== 'settings';
  $('setupScreen').hidden = on || page === 'settings';
  for (const el of document.querySelectorAll('[data-linked]')) el.hidden = !on;
  $('advanced').hidden = !on && !config.embeddedServer?.enabled;
}

// ------------------------------------------------------------------ this PC
function renderStatus() {
  $('hostProblem').textContent = live.problem || '';
  $('hostProblem').hidden = !live.problem;
  const online = live.control === 'online' && !config.paused;
  $('pcName').textContent = config.deviceName || '';
  $('pcName').classList.toggle('off', !online);
  $('btnPause').textContent = config.paused ? 'Resume' : 'Pause';
  $('hostStatusText').textContent = config.paused ? 'Paused. Nobody can connect until you resume.'
    : live.control === 'online' ? `Ready. ${{ password: 'Whoever connects needs the access password.', both: 'Whoever connects needs the access password, and someone here has to press Allow.', allow: 'Someone here has to press Allow when you connect.' }[entryWay()]}`
      : live.controlError ? `Not reachable. ${live.controlError}` : 'Connecting to the server…';
}

function renderSessions() {
  const sessions = live.sessions || [];
  $('sessionsPanel').hidden = !sessions.length;
  $('activeSessionsList').replaceChildren(...sessions.map((s) => h('div', {},
    h('span', {}, s.email || 'Someone', h('small', {}, [PURPOSE[s.purpose] || s.purpose, s.control || s.purpose !== 'desktop' ? '' : 'only watching', s.ip, `since ${new Date(s.started).toLocaleTimeString([], { timeStyle: 'short' })}`].filter(Boolean).join(' · '))),
    h('button', { class: 'btn btn-small btn-danger', onclick: () => host.kick(s.sid) }, 'Disconnect'))));

  const full = live.fullAccess || [];
  $('fullAccessPanel').hidden = !full.length;
  $('fullAccessList').replaceChildren(...full.map((f) => h('div', {},
    h('span', {}, f.email, h('small', {}, [f.device, untilWhen(f.until)].filter(Boolean).join(' · '))),
    h('button', { class: 'btn btn-small', onclick: () => host.endFullAccess(f.id) }, 'End'))));
}
const untilWhen = (until) => (until ? `until ${new Date(until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'always');
const PURPOSE = { desktop: 'Screen', shell: 'Terminal', files: 'Files', tunnel: 'Other program' };

/** The built-in server is on, so a web address for it makes sense. Otherwise only SSH does. */
const hasWeb = () => !!config.embeddedServer?.enabled;
const exposure = () => config.embeddedServer?.exposure || 'none';
const isPublic = () => exposure() !== 'none' && !!server.publicUrl;

async function renderReach() {
  const web = hasWeb() && isPublic() && server.opens;
  const quick = hasWeb() && exposure() === 'cloudflare';
  const on = web || quick || !!config.sshCommand;
  $('reachProgress').hidden = !busy;
  $('reachOn').hidden = busy ? !web : !on; // the web address is usable while SSH is still on its way
  $('reachOffered').hidden = busy || on;

  $('reachPitch').textContent = hasWeb()
    ? 'Gives this PC a web address you can open in any browser, wherever you are. Both ways are free, and nothing changes on your router.'
    : `The server at ${config.serverUrl} already lets you reach this PC in a browser. This adds SSH from outside, through Tailscale.`;
  $('reachWays').hidden = !hasWeb();

  $('reachWaiting').hidden = !quick || web;
  if (quick && !web) {
    const made = !!server.publicUrl;
    $('waitingTitle').textContent = made ? 'Your web address is on its way' : 'Getting a web address';
    $('waitingText').textContent = made
      ? 'Cloudflare needs a few minutes before a new address opens, and at busy times up to half an hour. OrbitDesk keeps checking and tells you when it works. You can close this window.'
      : 'OrbitDesk is asking Cloudflare for one. This needs an internet connection.';
    $('waitingUrl').hidden = !made;
    $('waitingUrl').querySelector('code').textContent = made ? `${server.publicUrl}/app` : '';
  }
  $('reachWeb').hidden = !web;
  if (web) {
    const url = `${server.publicUrl.replace(/\/$/, '')}/app`;
    if ($('webUrl').textContent !== url) { $('webUrl').textContent = url; $('qrImage').src = await host.qr(url); }
    $('ownerText').textContent = config.ownerEmail || 'your account';
  }
  for (const el of $('reachOn').children) if (!['reachWeb', 'reachWaiting'].includes(el.id)) el.hidden = busy;
  if (busy) return;
  $('reachSsh').hidden = !config.sshCommand;
  $('sshText').textContent = config.sshCommand || '';
  $('btnAddSsh').hidden = !!config.sshCommand || quick;
  $('reachQuick').hidden = !quick || !web;
  $('btnStay').hidden = !quick;

  const funnel = exposure() === 'funnel';
  const usesTailscale = funnel || !!config.sshCommand;
  const problem = !reach || !usesTailscale ? ''
    : !reach.installed ? 'Tailscale was removed from this PC, so these addresses no longer work.'
      : !reach.running ? 'Tailscale is not connected, so these addresses don’t work right now.'
        : funnel && !reach.web ? 'The web address was turned off in Tailscale.'
          : config.sshCommand && !reach.ssh ? 'SSH isn’t answering.' : '';
  showError('reachWarning', problem);
  $('btnRepair').hidden = !problem || quick;
  $('btnReachOff').hidden = !usesTailscale && !quick;
  $('reachExpiry').hidden = !!problem || !reach?.keyExpiry || !usesTailscale;
  if (reach?.keyExpiry) $('reachExpiry').querySelector('span').textContent = `Tailscale will want you to sign in again at this PC by ${new Date(reach.keyExpiry).toLocaleDateString([], { dateStyle: 'long' })}. To stop that, choose “Disable key expiry” for ${config.deviceName}.`;
}

async function refreshReach() {
  if (busy) return;
  try { reach = await host.anywhere('overview'); } catch { reach = null; }
  $('sshOnlyPanel').hidden = !!reach?.sshServer || !onWindows; // elsewhere it belongs to the system
  renderReach();
}

const STEPS = { program: 'Get the program from Cloudflare', install: 'Install Tailscale', signin: 'Sign in to Tailscale', web: 'Get a web address', ssh: 'Turn on SSH' };
function step({ step: name, status, text }) {
  const li = $('reachSteps').querySelector(`[data-step=${name}]`);
  if (!li) return;
  if (li.dataset.text !== (text || '')) { li.dataset.text = text || ''; li.dataset.since = Date.now(); }
  li.dataset.status = status;
  showStep(li);
}
/** A step that takes long says for how long, so it doesn't look stuck. */
function showStep(li) {
  const minutes = li.dataset.status === 'working' ? Math.floor((Date.now() - li.dataset.since) / 60e3) : 0;
  li.querySelector('small').textContent = `${li.dataset.text || ''}${minutes ? ` ${minutes} min so far.` : ''}`;
}
setInterval(() => { if (busy) document.querySelectorAll('#reachSteps li[data-status]').forEach(showStep); }, 5000);

/** @param {'quick'|'tailscale'} way */
async function setUpReach(way, ssh = false) {
  busy = true;
  showError('reachError', '');
  const names = way === 'quick' ? ['program', 'web'] : ['install', 'signin', hasWeb() && 'web', ssh && 'ssh'].filter(Boolean);
  $('reachSteps').replaceChildren(...names.map((s) => h('li', { 'data-step': s }, h('span', {}, STEPS[s]), h('small', {}))));
  renderReach();
  try {
    const r = await (way === 'quick' ? host.anywhere('quick') : host.anywhere('setup', { ssh }));
    server = r.server;
    applyConfig(r.config);
    if (r.url && !r.ready) toast('The address is new, so it can take up to ten minutes before it opens everywhere.');
  } catch (err) {
    if (plain(err) !== 'Stopped.') showError('reachError', plain(err));
  } finally {
    busy = false;
    renderReach();
    await refreshReach(); // asks Tailscale, which can take seconds
  }
}

host.on('anywhere', step);
const chosen = (name) => document.querySelector(`[name=${name}]:checked`).value;
$('btnReach').addEventListener('click', () => (hasWeb() ? setUpReach(chosen('reachWay'), $('reachWithSsh').checked) : setUpReach('tailscale', true)));
$('btnRepair').addEventListener('click', () => setUpReach('tailscale', !!config.sshCommand));
$('btnAddSsh').addEventListener('click', () => setUpReach('tailscale', true));
$('btnStay').addEventListener('click', () => setUpReach('tailscale', false));
for (const [name, option] of [['way', 'aioSshOption'], ['reachWay', 'reachSshOption']]) {
  const show = () => { $(option).hidden = chosen(name) !== 'tailscale'; };
  document.querySelectorAll(`[name=${name}]`).forEach((r) => r.addEventListener('change', show));
  show();
}
$('btnReachCancel').addEventListener('click', () => host.anywhere('cancel'));
$('btnReachOff').addEventListener('click', attempt(async () => {
  if (!await ask({ title: 'Turn off access from outside?', text: exposure() === 'cloudflare' ? 'The web address stops working. You can get a new one here at any time.' : 'The web address and SSH stop working until you set them up again. Tailscale stays installed.', ok: 'Turn off' })) return;
  const r = await host.anywhere('off');
  server = r.server;
  applyConfig(r.config);
  refreshReach();
}));
$('btnMachines').addEventListener('click', () => host.open('https://login.tailscale.com/admin/machines'));
$('btnCopyWeb').addEventListener('click', copy('webUrl', 'Address copied.'));
$('btnCopySsh').addEventListener('click', copy('sshText', 'Command copied.'));
$('btnOpenWeb').addEventListener('click', () => host.open($('webUrl').textContent));

$('btnRename').addEventListener('click', attempt(async () => {
  const name = await ask({ title: 'Rename this PC', input: config.deviceName, ok: 'Rename' });
  if (name) applyConfig(await host.set({ deviceName: name }));
}));
$('btnPause').addEventListener('click', attempt(async () => applyConfig(await host.set({ paused: !config.paused }))));
$('btnDisconnectAll').addEventListener('click', () => host.kick('*'));
$('btnUnlinkAccount').addEventListener('click', attempt(async () => {
  if (!await ask({ title: `Remove ${config.deviceName}?`, text: 'Nobody will be able to connect to this PC until you set it up again.', ok: 'Remove' })) return;
  await host.unlink();
  load();
}));

// ------------------------------------------------------------------ who gets in
$('pinForm').addEventListener('submit', attempt(async (e) => {
  e.preventDefault();
  if (!$('inputPin').value) return;
  applyConfig(await host.setPin($('inputPin').value));
  $('inputPin').value = '';
  toast('Access password saved.');
}));
$('btnClearPin').addEventListener('click', attempt(async () => applyConfig(await host.setPin(null))));
// Without an access password only Allow is left. "Both" is remembered then, and counts as soon as there is one.
const entryWay = () => (!config.unattended ? 'allow' : config.allowToo ? 'both' : 'password');
$('entryWays').addEventListener('change', attempt(async (e) => {
  const way = e.target.value;
  applyConfig(await host.set({ unattended: way !== 'allow', allowToo: way === 'both' }));
  if (way !== 'allow' && !config.hasPin) { $('inputPin').focus(); toast('Choose an access password for that, and press Save.', 'error'); }
}));
$('inputApprovalTimeout').addEventListener('change', attempt(async (e) => applyConfig(await host.set({ approvalTimeout: Number(e.target.value) || 30 }))));
const permissionBoxes = [...document.querySelectorAll('[data-perm]')];
for (const box of permissionBoxes) {
  box.addEventListener('change', attempt(async () => applyConfig(await host.set({ permissions: Object.fromEntries(permissionBoxes.map((b) => [b.dataset.perm, b.checked])) }))));
}
for (const box of document.querySelectorAll('[data-set]')) {
  box.addEventListener('change', attempt(async () => applyConfig(await host.set({ [box.dataset.set]: box.checked }))));
}
$('tunnelForm').addEventListener('submit', attempt(async (e) => {
  e.preventDefault();
  applyConfig(await host.set({ tunnelTargets: $('inputTunnelTargets').value.split(',').map((s) => s.trim()).filter(Boolean) }));
  toast('Saved.');
}));

// ------------------------------------------------------------------ server
function renderServer() {
  $('serverState').textContent = server.running ? 'Running' : 'Not running';
  $('btnToggleServer').textContent = server.running ? 'Stop' : 'Start';
  $('inputServerPort').disabled = !!server.running;
  $('exposeNote').textContent = `For people with their own domain. Point it at port ${config.embeddedServer?.port || 7443} of this PC with a reverse proxy, then enter the address here.${/^(funnel|cloudflare)$/.test(exposure()) ? ' It replaces the address on the This PC page.' : ''}`;
  $('btnCustomOff').hidden = exposure() !== 'custom';
}
$('btnToggleServer').addEventListener('click', attempt(async () => {
  if (server.running && !await ask({ title: 'Stop the server?', text: 'This PC and any other computers that use it go offline.', ok: 'Stop' })) return;
  const r = await host.server(server.running ? 'stop' : 'start', { port: Number($('inputServerPort').value) || 7443 });
  server = r.server;
  applyConfig(r.config);
}));
$('exposeForm').addEventListener('submit', attempt(async (e) => {
  e.preventDefault();
  const r = await host.server('expose', { method: 'custom', url: $('inputCustomUrl').value });
  server = r.server;
  applyConfig(r.config);
  toast('Saved.');
}));
$('btnCustomOff').addEventListener('click', attempt(async () => {
  const r = await host.server('expose', { method: 'none' });
  server = r.server;
  $('inputCustomUrl').value = '';
  applyConfig(r.config);
}));
$('btnSshOnly').addEventListener('click', attempt(async (e) => {
  e.target.disabled = true;
  try { await host.anywhere('ssh-only'); toast("Windows' SSH server is on."); } finally { e.target.disabled = false; refreshReach(); }
}));

function addLog(lines) {
  const box = $('serverLogs');
  box.textContent = `${box.textContent}${lines.join('\n')}\n`.slice(-20000);
  box.scrollTop = box.scrollHeight;
}

// ------------------------------------------------------------------ history
async function renderHistory() {
  const events = await host.history();
  const text = { connected: 'connected', ended: 'disconnected', rejected: 'was refused', wrong_password: 'gave a wrong access password', full_access: 'got full access' };
  $('historyList').replaceChildren(...(events.length ? events.flatMap((e) => [
    h('time', {}, new Date(e.ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })),
    h('span', {}, `${e.email || 'Someone'} ${text[e.event] || e.event}${e.purpose ? ` (${(PURPOSE[e.purpose] || e.purpose).toLowerCase()})` : ''}${e.ip ? `, from ${e.ip}` : ''}${e.event === 'full_access' ? `, ${untilWhen(e.detail?.until)}` : ''}`),
  ]) : [h('span', {}, 'Nobody has connected yet.')]));
}

// ------------------------------------------------------------------ setting it up
const FORMS = {
  welcome: ['What do you want to use OrbitDesk for?', 'welcome'], account: ['Set up this PC', 'accountForm'],
  new: ['Set up this PC', 'setupForm'], code: ['Add this PC to your account', 'linkForm'],
};
let account = null; // the one they use under Computers
let form = null; // chosen by hand; otherwise it depends on what is known
function showForm(name = form) {
  form = name;
  const first = !config.setupDone;
  const shown = name || (first ? 'welcome' : account ? 'account' : 'new');
  for (const [key, [title, id]] of Object.entries(FORMS)) {
    $(id).hidden = key !== shown;
    if (key === shown) $('setupTitle').textContent = title;
  }
  $('setupIntro').hidden = first || shown === 'code';
  $('btnBackToStart').hidden = !first;
  $('accountEmail').textContent = account?.email || '';
}
$('btnChooseReach').addEventListener('click', () => { showForm('new'); $('aioEmail').focus(); });
$('btnChooseConnect').addEventListener('click', attempt(async () => { await host.onlyConnect(); config.setupDone = true; showForm(null); }));
$('btnOtherAccount').addEventListener('click', () => showForm('new'));
$('btnShowLink').addEventListener('click', () => showForm('code'));
$('btnShowSetup').addEventListener('click', () => showForm(config.setupDone && account ? null : 'new'));
$('btnBackToStart').addEventListener('click', () => showForm(null));

$('accountForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('accountError', '');
  $('btnAddToAccount').disabled = true;
  try {
    await host.linkAccount({ deviceName: $('accountDevice').value.trim(), accessPassword: $('accountPin').value });
    $('accountPin').value = '';
    await load();
  } catch (err) {
    showError('accountError', plain(err));
  } finally {
    $('btnAddToAccount').disabled = false;
  }
});

$('aioShow').addEventListener('change', (e) => { for (const id of ['aioPassword', 'aioPin']) $(id).type = e.target.checked ? 'text' : 'password'; });

$('setupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('setupError', '');
  $('btnSetup').disabled = true;
  try {
    const email = $('aioEmail').value.trim();
    const r = await host.setupAllInOne({
      name: email.split('@')[0], email, password: $('aioPassword').value,
      deviceName: $('aioDevice').value.trim(), accessPassword: $('aioPin').value,
    });
    if (r.needTotp) throw new Error('This server already has an account with two-step sign-in. Choose “I already have an OrbitDesk account” and sign in there.');
    const way = chosen('way');
    await load();
    if (way !== 'none') setUpReach(way, $('aioSsh').checked);
    for (const id of ['aioPassword', 'aioPin']) $(id).value = '';
    if ($('aioShow').checked) $('aioShow').click();
  } catch (err) {
    showError('setupError', plain(err));
  } finally {
    $('btnSetup').disabled = false;
  }
});

$('linkForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('linkError', '');
  $('btnLink').disabled = true;
  try {
    const code = $('inputLinkCode').value.trim();
    const withPassword = $('linkWithPassword').open && $('inputLinkEmail').value;
    if (!code && !withPassword) throw new Error('Enter the code, or sign in with your email and password below.');
    const r = await host.link({
      serverUrl: $('inputServerUrl').value, deviceName: $('linkDevice').value.trim(),
      ...(withPassword ? { email: $('inputLinkEmail').value.trim(), password: $('inputLinkPassword').value, totp: $('inputLinkTotp').value.trim() } : { code }),
    });
    if (r.needTotp) { $('totpGroup').hidden = false; $('inputLinkTotp').focus(); return; }
    for (const id of ['inputLinkCode', 'inputLinkPassword', 'inputLinkTotp']) $(id).value = '';
    await load();
  } catch (err) {
    showError('linkError', plain(err));
  } finally {
    $('btnLink').disabled = false;
  }
});

// ------------------------------------------------------------------ a new version
let update = null;
function showUpdate(next) {
  update = next || null;
  $('updateNote').hidden = !update;
  if (!update) return;
  $('updateTitle').textContent = `OrbitDesk ${update.version} is out`;
  $('updateHow').textContent = `You have ${update.current}. ${update.file.endsWith('.exe')
    ? 'Open the downloaded file and OrbitDesk updates and starts again by itself. Everyone who is connected drops off for a moment, you too if you are doing this from another device.'
    : update.file.endsWith('.deb')
      ? 'Install the downloaded file like any other package, then quit OrbitDesk and open it again. Everyone who is connected drops off.'
      : 'Quit OrbitDesk, then open the downloaded file in place of the old one. Everyone who is connected drops off.'}`;
}
$('btnGetUpdate').onclick = () => { host.open(update.download); toast('The download opens in your browser.'); };
$('btnUpdateNotes').onclick = () => host.open(update.notes);
$('btnHideUpdate').onclick = attempt(() => host.hideUpdate());

// ------------------------------------------------------------------ data
async function applyConfig(next) {
  if (!next) return;
  config = next;
  if (config.linked) form = null;
  showForm();
  showScreen();
  renderStatus();
  renderReach();
  renderServer();
  $('ownerDetail').textContent = config.ownerEmail || '';
  $('serverDetail').textContent = config.serverUrl || '';
  $('pinStatus').textContent = !config.hasPin ? 'Not set, so someone has to be at this PC to let you in.'
    : config.unattended ? 'Set. You need it every time you connect.' : 'Set, but not asked for with the choice above.';
  $('btnClearPin').hidden = !config.hasPin;
  for (const way of document.querySelectorAll('[name=entry]')) way.checked = way.value === entryWay();
  $('approvalTimeoutField').hidden = $('fullAccessHint').hidden = !config.linked || entryWay() === 'password'; // nobody has to press Allow
  $('inputApprovalTimeout').value = config.approvalTimeout || 30;
  for (const box of permissionBoxes) box.checked = config.permissions?.[box.dataset.perm] !== false;
  for (const box of document.querySelectorAll('[data-set]')) box.checked = !!config[box.dataset.set];
  $('inputTunnelTargets').value = (config.tunnelTargets || []).join(', ');
  $('inputServerPort').value = config.embeddedServer?.port || 7443;
  if (config.embeddedServer?.exposure === 'custom') $('inputCustomUrl').value = config.embeddedServer.publicUrl;
  $('inputFingerprint').textContent = await fingerprint(config.publicKey);
}

async function load() {
  const data = await host.get();
  onWindows = data.platform === 'win32';
  $('soundCheck').hidden = !onWindows; // only Windows can record it
  if (!onWindows) for (const el of document.querySelectorAll('[data-linux]')) el.textContent = el.dataset.linux;
  live = data.state;
  server = data.server;
  account = data.account;
  showUpdate(data.update);
  for (const id of ['aioDevice', 'linkDevice', 'accountDevice']) if (!$(id).value) $(id).value = data.config.deviceName || data.hostname;
  await applyConfig(data.config);
  renderSessions();
  refreshReach();
}

host.on('state', (s) => { live = s; renderStatus(); renderSessions(); if (!$('page-history').hidden) renderHistory(); });
host.on('config', applyConfig);
host.on('server', (s) => { server = s; renderServer(); renderReach(); });
host.on('server-log-line', (line) => addLog([line]));
host.on('navigate', showPage);
host.on('update', showUpdate);
host.on('account', (a) => { account = a; showForm(); });

load();
host.serverLog().then((lines) => { if (lines.length) addLog(lines); }).catch(() => {});
