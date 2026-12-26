// "Reach this PC from anywhere", run against a stand-in for Tailscale.
const { test: single, describe } = require('node:test');
const cases = [];
const test = (...a) => cases.push(a); // run side by side at the end: each has its own folder and state
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Anywhere, adminScript, SSHD_CONFIG, sshCommand, runAsAdmin } = require('../lib/anywhere');

function rig(t, state = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-any-'));
  t.after(() => { any.cancel(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const file = path.join(dir, 'state.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const person = {};
  const change = (patch) => fs.writeFileSync(`${file}.person`, JSON.stringify(Object.assign(person, patch)));
  change({});
  fs.writeFileSync(file, JSON.stringify({ calls: [], running: true, funnelAllowed: true, funnelWaits: true, serve: { TCP: {}, Web: {}, AllowFunnel: {} }, ...state }));
  const pc = { installed: true, ssh: true, admin: [], opened: [], adminCode: 0, ...state.pc };
  const any = new Anywhere({
    exe: () => (pc.installed ? [process.execPath, path.join(__dirname, 'fake-tailscale.cjs'), file] : null),
    openUrl: (url) => { pc.opened.push(url); pc.onOpen?.(url); },
    admin: async (script, accepted) => {
      pc.admin.push(script);
      if (pc.adminCode) return pc.adminCode;
      accepted();
      pc.installed = true;
      const code = await pc.windows; // how long its SSH server takes, and how that ends
      if (!code) pc.ssh = true;
      return code || 0;
    },
    fetchInstaller: async (_arch, dest, progress) => { fs.writeFileSync(dest, 'msi'); progress(100); },
    sshReady: async () => pc.ssh,
    probe: async () => true,
    pause: 20,
    platform: 'win32',
  });
  const steps = [];
  const setup = (o = {}) => any.setup({ webPort: 7443, ssh: true, user: 'ved', onStep: (...s) => steps.push(s), ...o });
  return { any, pc, setup, steps, read, change };
}

test('a bare PC: installs, signs in, allows Funnel and ends with both addresses', async (t) => {
  const r = rig(t, { running: false, funnelAllowed: false, pc: { installed: false, ssh: false } });
  r.pc.onOpen = (url) => setTimeout(() => r.change(url.includes('/f/') ? { funnelAllowed: true } : { signedIn: true }), 30);
  const out = await r.setup();
  assert.deepEqual(out, { url: 'https://studio.tail1234.ts.net', webPort: 443, ready: true, ssh: 'ssh ved@studio.tail1234.ts.net' });
  assert.deepEqual(r.pc.opened, ['https://login.tailscale.com/a/abc123', 'https://login.tailscale.com/f/funnel?node=n1']);
  assert.equal(r.pc.admin.length, 1, 'one Windows permission prompt for everything');
  assert.match(r.pc.admin[0], /msiexec/);
  assert.match(r.pc.admin[0], /OpenSSH\.Server/);
  assert.ok(r.read().calls.includes('set --unattended=true'));
  assert.deepEqual(r.steps.filter((s) => s[1] === 'done').map((s) => s[0]), ['install', 'signin', 'web', 'ssh']);
  const now = await r.any.overview(443);
  assert.deepEqual([now.web, now.ssh, now.keyExpiry], [true, true, '2027-06-22T10:00:00Z']);
});

test('pressing it again changes nothing and asks nothing', async (t) => {
  const r = rig(t);
  const first = await r.setup();
  const serve = r.read().serve;
  assert.deepEqual(await r.setup(), first);
  assert.deepEqual(r.read().serve, serve);
  assert.deepEqual([r.pc.admin.length, r.pc.opened.length], [0, 0]);
});

test('a Tailscale that prints the Funnel page and quits is asked again until allowed', async (t) => {
  const r = rig(t, { funnelAllowed: false, funnelWaits: false });
  r.pc.onOpen = () => setTimeout(() => r.change({ funnelAllowed: true }), 150);
  assert.equal((await r.setup()).webPort, 443);
  assert.equal(r.pc.opened.length, 1, 'the page opens once, not once per try');
});

test("addresses that serve something else are left alone", async (t) => {
  const host = 'studio.tail1234.ts.net';
  const other = { TCP: { 443: { HTTPS: true } }, Web: { [`${host}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } }, AllowFunnel: {} };
  const r = rig(t, { serve: other });
  assert.equal((await r.setup()).url, `https://${host}:8443`);
  assert.deepEqual(r.read().serve.Web[`${host}:443`], other.Web[`${host}:443`]);

  const taken = rig(t, { serve: { TCP: { 22: { TCPForward: '10.0.0.5:22' } }, Web: {}, AllowFunnel: {} } });
  await assert.rejects(taken.setup(), /already uses port 22/);
  assert.equal(taken.read().serve.TCP[22].TCPForward, '10.0.0.5:22');
});

test('refusals and failures say what to do', async (t) => {
  const no = rig(t, { pc: { installed: false, ssh: false, adminCode: 1223 } });
  await assert.rejects(no.setup(), /choose Yes/);
  const forged = rig(t, { pc: { installed: false, adminCode: 10 } });
  await assert.rejects(forged.setup(), /not signed by Tailscale/);
  const policy = rig(t, { policy: true });
  await assert.rejects(policy.setup(), /did not allow a public address/);
  assert.deepEqual(policy.pc.opened, [], 'help pages are not opened');
});

test('it can be stopped while waiting for the sign-in, and turned off afterwards', async (t) => {
  const r = rig(t, { running: false });
  r.pc.onOpen = () => setTimeout(() => r.any.cancel(), 30);
  await assert.rejects(r.setup(), /Stopped/);
  r.change({ running: true });
  await r.setup();
  await r.any.turnOff({ webPort: 443 });
  assert.deepEqual(r.read().serve, { TCP: {}, Web: {}, AllowFunnel: {} });
});

test("the web address doesn't wait for Windows' SSH server", async (t) => {
  const r = rig(t, { pc: { installed: false, ssh: false } });
  let arrive;
  r.pc.windows = new Promise((done) => { arrive = done; });
  const web = new Promise((onWeb) => { r.running = r.setup({ onWeb }); });
  assert.deepEqual(await web, { url: 'https://studio.tail1234.ts.net', webPort: 443 });
  assert.equal(r.pc.ssh, false, 'SSH is still being downloaded');
  assert.match(r.steps.findLast((s) => s[0] === 'ssh')[2], /downloading its SSH server/);
  arrive(0);
  assert.equal((await r.running).ssh, 'ssh ved@studio.tail1234.ts.net');
});

test("a failed SSH download is reported, and the web address stays", async (t) => {
  const r = rig(t, { pc: { installed: false, ssh: false, windows: Promise.resolve(12) } });
  const web = [];
  await assert.rejects(r.setup({ onWeb: (w) => web.push(w.url) }), /could not add its SSH server/);
  assert.deepEqual(web, ['https://studio.tail1234.ts.net']);
  assert.equal((await r.any.overview(443)).web, true);
});

test('Stop works while Windows is busy, and pressing the button again joins the same installation', async (t) => {
  const r = rig(t, { pc: { installed: false, ssh: false } });
  let arrive;
  r.pc.windows = new Promise((done) => { arrive = done; });
  await assert.rejects(r.setup({ onWeb: () => setTimeout(() => r.any.cancel(), 30) }), /Stopped/);
  const again = r.setup({ onWeb: () => arrive(0) });
  assert.equal((await again).ssh, 'ssh ved@studio.tail1234.ts.net');
  assert.equal(r.pc.admin.length, 1);
});

test('only SSH, for a PC that uses a server somewhere else', async (t) => {
  const r = rig(t);
  assert.deepEqual(await r.setup({ webPort: null }), { url: '', webPort: null, ssh: 'ssh ved@studio.tail1234.ts.net' });
  assert.ok(!r.read().calls.some((c) => c.startsWith('funnel')));
});

test('Windows names with spaces are quoted', () => {
  assert.equal(sshCommand('Ved Sharma', 'pc.ts.net'), 'ssh "Ved Sharma@pc.ts.net"');
});

test('the exit code of the administrator script comes back, after word that it was allowed to start', { skip: process.platform !== 'win32' }, async () => {
  // Started the same way, but without asking for administrator rights.
  let accepted = 0;
  assert.equal(await runAsAdmin('Start-Sleep -Milliseconds 300; exit 12', () => { accepted++; }, 'Open'), 12);
  assert.equal(accepted, 1);
  assert.equal(await runAsAdmin('exit 0', () => {}, 'NoSuchVerb'), 1223);
});

test('the administrator script parses, and repairs the config 1.1.0 broke', { skip: process.platform !== 'win32' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-ps-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'admin.ps1'), adminScript({ msi: "C:\\it's here\\t.msi", ssh: true }));
  // The end of Windows' default sshd_config, with the line 1.1.0 added below the Match block.
  const cfg = path.join(dir, 'sshd_config');
  fs.writeFileSync(cfg, '# defaults\r\nPort 22\r\nMatch Group administrators\r\n       AuthorizedKeysFile __PROGRAMDATA__/ssh/administrators_authorized_keys\r\n\r\nListenAddress 127.0.0.1\r\n');
  fs.writeFileSync(path.join(dir, 'check.ps1'), `$e = $null
[void][Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'admin.ps1'), [ref]$null, [ref]$e)
if ($e.Count) { $e | Out-String | Write-Output; exit 1 }
${SSHD_CONFIG}
Set-OrbitSshd (Join-Path $PSScriptRoot 'sshd_config')
Set-OrbitSshd (Join-Path $PSScriptRoot 'sshd_config')`);
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(dir, 'check.ps1')], { encoding: 'utf8' });
  const lines = fs.readFileSync(cfg, 'utf8').split(/\r?\n/);
  assert.equal(lines.filter((l) => l === 'ListenAddress 127.0.0.1').length, 1);
  assert.ok(lines.indexOf('ListenAddress 127.0.0.1') < lines.indexOf('Match Group administrators'));
  assert.ok(lines.includes('Port 22'));
});

describe('reach this PC from anywhere', { concurrency: 4, timeout: 90e3 }, () => { for (const c of cases) single(...c); });
