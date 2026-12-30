// The address without an account, run against a stand-in for cloudflared.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { QuickTunnel, ADDRESS } = require('../lib/quick-tunnel');

function rig(t, state = {}, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-quick-'));
  const file = path.join(dir, 'state.json');
  fs.writeFileSync(file, JSON.stringify(state));
  const tunnel = new QuickTunnel({
    dir: path.join(dir, 'own'), installed: () => [process.execPath, path.join(__dirname, 'fake-cloudflared.cjs'), file],
    probe: async () => 'open', pause: 20, every: 20, ...options,
  });
  t.after(async () => { tunnel.stop(); await new Promise((r) => setTimeout(r, 100)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return { tunnel, dir, read };
}

/** Cloudflare's release page and file, as `fetch` would return them. */
function releases(content, digest = createHash('sha256').update(content).digest('hex')) {
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (url.startsWith('https://api.github.com/')) return Response.json({ assets: [{ name: 'cloudflared-windows-amd64.exe', size: content.length, digest: digest && `sha256:${digest}`, browser_download_url: 'https://github.com/file.exe' }] });
    return new Response(content);
  };
  return { get, asked };
}

test('gives an address once the tunnel is connected', async (t) => {
  const { tunnel, read } = rig(t);
  const steps = [];
  const seen = [];
  tunnel.on('address', (url) => seen.push(url));
  const r = await tunnel.start(7443, (...s) => steps.push(s.slice(0, 2).join(' ')));
  assert.deepEqual(r, { url: 'https://test-number-1.trycloudflare.com', ready: true });
  assert.deepEqual(seen, [r.url]);
  assert.equal(steps.at(-1), 'web done');
  assert.match(read().runs[0], /^tunnel --config .*quick\.yml --no-autoupdate --url http:\/\/127\.0\.0\.1:7443$/);
});

test("an address in one of Cloudflare's error messages is not this PC's", () => {
  assert.equal(ADDRESS.exec('failed to request quick Tunnel: Post "https://api.trycloudflare.com/tunnel": timeout'), null);
  assert.equal(ADDRESS.exec('|  https://blue-sky-9.trycloudflare.com  |')[0], 'https://blue-sky-9.trycloudflare.com');
});

test('says why when Cloudflare refuses', async (t) => {
  const { tunnel } = rig(t, { fail: 'failed to request quick Tunnel: no such host' });
  await assert.rejects(tunnel.start(7443), /could not make an address\. failed to request quick Tunnel: no such host/);
  assert.equal(tunnel.url, '');
});

test('a tunnel that ends by itself comes back with a new address', async (t) => {
  const { tunnel } = rig(t, { dieAfter: 200 });
  const seen = [];
  const back = new Promise((resolve) => tunnel.on('address', (url) => { seen.push(url); if (seen.length === 3) resolve(); }));
  await tunnel.start(7443);
  await back;
  assert.deepEqual(seen, ['https://test-number-1.trycloudflare.com', '', 'https://test-number-2.trycloudflare.com']);
});

test('Stop ends it for good, also while it is starting', async (t) => {
  const { tunnel, read } = rig(t);
  const starting = tunnel.start(7443);
  setTimeout(() => tunnel.stop(), 30);
  await assert.rejects(starting, /^Error: Stopped\.$/);
  await tunnel.start(7443);
  const runs = read().runs.length;
  tunnel.stop();
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(tunnel.url, '');
  assert.equal(read().runs.length, runs, 'not started again');
});

test('keeps trying in the background until it works', async (t) => {
  let tries = 0;
  const { tunnel, read } = rig(t, { failFirst: 2 });
  tunnel.on('address', () => tries++);
  await tunnel.keep(7443);
  assert.equal(tries, 1);
  assert.equal(read().runs.length, 3);
  assert.match(tunnel.url, /^https:\/\/test-number-3\./);
});

/** Answers of the check in this order; the last one stays. */
const answers = (...list) => async () => (list.length > 1 ? list.shift() : list[0]);

test('an address nobody can open yet is not called ready, and is kept until it opens', async (t) => {
  let state = 'closed';
  const { tunnel, read } = rig(t, {}, { probe: async () => state });
  const opened = [];
  tunnel.on('open', (url) => opened.push(url));
  const r = await tunnel.start(7443);
  assert.equal(r.ready, false);
  assert.equal(tunnel.open, false);
  assert.deepEqual(opened, []);
  const open = new Promise((resolve) => tunnel.once('open', resolve));
  state = 'open';
  assert.equal(await open, r.url);
  assert.equal(tunnel.open, true);
  assert.equal(read().runs.length, 1, 'waiting never costs the address');
});

test('an address that stops opening is replaced, though the program still runs', async (t) => {
  const { tunnel } = rig(t, {}, { every: 2, probe: answers('open', 'closed', 'closed', 'closed', 'open') });
  const seen = [];
  const back = new Promise((resolve) => tunnel.on('address', (url) => { seen.push(url); if (seen.length === 3) resolve(); }));
  assert.equal((await tunnel.start(7443)).ready, true);
  await back;
  assert.deepEqual(seen, ['https://test-number-1.trycloudflare.com', '', 'https://test-number-2.trycloudflare.com']);
});

test('a PC without internet keeps its address, and so does one bad moment', async (t) => {
  const { tunnel, read } = rig(t, {}, { every: 1, probe: answers('open', 'unknown', 'unknown', 'unknown', 'unknown', 'closed', 'closed', 'open', 'closed', 'closed', 'open') });
  const { url } = await tunnel.start(7443);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(tunnel.url, url);
  assert.equal(tunnel.open, true);
  assert.equal(read().runs.length, 1);
});

test('a network that stops the usual connection gets the one over TCP', async (t) => {
  const { tunnel, read } = rig(t, { onlyHttp2: true }, { connectSeconds: 1.5 });
  const { url } = await tunnel.start(7443);
  assert.equal(url, 'https://test-number-2.trycloudflare.com');
  assert.doesNotMatch(read().runs[0], /--protocol/);
  assert.match(read().runs[1], /--protocol http2 --url/);
});

test('downloads the program once, checked against the published checksum and signature', async (t) => {
  const content = Buffer.from('the real cloudflared');
  const { get, asked } = releases(content);
  const checked = [];
  const { tunnel } = rig(t, {}, { installed: () => null, get, platform: 'win32', arch: 'x64', checkSigner: async (f) => { checked.push(fs.readFileSync(f, 'utf8')); return 'Cloudflare, Inc.'; } });
  const { signal } = new AbortController();
  assert.equal(await tunnel.program(() => {}, signal), tunnel.ownCopy);
  assert.deepEqual(fs.readFileSync(tunnel.ownCopy), content);
  assert.deepEqual(checked, ['the real cloudflared']);
  await tunnel.program(() => {}, signal);
  assert.equal(asked.length, 2, 'the second time it is already there');
});

for (const [what, make] of Object.entries({
  'a file with another checksum': () => ({ ...releases(Buffer.from('changed on the way'), 'a'.repeat(64)), expect: /not the file Cloudflare published/ }),
  'a file nobody signed': () => ({ ...releases(Buffer.from('x')), checkSigner: async () => '', expect: /not signed by Cloudflare/ }),
  'a release without a checksum': () => ({ ...releases(Buffer.from('x'), ''), expect: /doesn't list a checksum/ }),
})) {
  test(`${what} is refused and not kept`, async (t) => {
    const { expect, get, checkSigner = async () => 'Cloudflare, Inc.' } = make();
    const { tunnel } = rig(t, {}, { installed: () => null, get, checkSigner, platform: 'win32', arch: 'x64' });
    await assert.rejects(tunnel.start(7443), expect);
    assert.deepEqual(fs.existsSync(tunnel.dir) ? fs.readdirSync(tunnel.dir) : [], []);
  });
}
