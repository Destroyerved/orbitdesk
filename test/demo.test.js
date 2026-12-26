// Runs the built demo's pretend server and PCs against OrbitDesk's own client code.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-demo-'));
const load = (p) => import(pathToFileURL(path.join(out, 'app', p)));

let P, server, files, control;

before(async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/build-demo.mjs'), out]);
  fs.writeFileSync(path.join(out, 'package.json'), '{"type":"module"}');
  P = await load('lib/protocol/index.js');
  const { createDemoServer } = await load('demo/server.js');
  const { serveDemoSession } = await load('demo/host.js');
  const { machines } = await load('demo/machines.js');
  files = Object.fromEntries(machines.map((m) => [m.id, m.files]));
  server = await createDemoServer({
    machines: machines.map((m) => ({ ...m, desktops: () => [], serve: (s) => serveDemoSession({ ...m, desktops: () => [] }, { ...s, onPower() {} }) })),
  });
  globalThis.WebSocket = server.DemoSocket;
  control = new P.ControlSocket('http://demo.test', server.token, { WS: server.DemoSocket });
});
after(() => {
  control?.close();
  fs.rmSync(out, { recursive: true, force: true });
  setTimeout(() => process.exit(), 100).unref(); // the pretend server's timers never stop by themselves
});

const connect = (deviceId, extra = {}) => P.connectToDevice({ server: 'http://demo.test', control, deviceId, WS: server.DemoSocket, ...extra });

test('the built pages have no links or files that need a server', () => {
  for (const page of ['index.html', 'app/index.html']) {
    const html = fs.readFileSync(path.join(out, page), 'utf8');
    for (const [, url] of html.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https?:|#|data:)/.test(url)) continue;
      assert.ok(!url.startsWith('/'), `${page} links to ${url}`);
      assert.ok(fs.existsSync(path.join(out, path.dirname(page), url)), `${page} links to missing ${url}`);
    }
  }
});

test('every API call the web app makes is answered', async () => {
  const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  const calls = [...app.matchAll(/api\??\.(get|post|put|patch|del)\([`']\/api(\/[^`']+)[`']/g)];
  assert.ok(calls.length > 20);
  for (const [, verb, url] of calls) {
    const method = verb === 'del' ? 'DELETE' : verb.toUpperCase();
    const { status, data } = await server.handle(method, url.replace(/\$\{[^}]+\}/g, 'x'), {});
    assert.ok(status !== 500 && data.error !== 'Not found.', `${method} ${url} → ${status} ${data.error || ''}`);
  }
});

test('sessions do a real handshake, and the relay only sees ciphertext', async () => {
  const seen = [];
  class Tap extends server.DemoSocket { send(d) { seen.push(d); super.send(d); } }
  const mux = await connect('studio', { purpose: 'files', WS: Tap });
  await mux.request(P.CH.FILES, { t: 'mkdir', path: 'C:\\Users\\demo\\top-secret-name' });
  assert.ok(files.studio.node('C:\\users\\DEMO\\top-secret-name'));
  const wire = seen.map((d) => (typeof d === 'string' ? d : Buffer.from(d).toString('latin1'))).join('');
  assert.ok(seen.some((d) => typeof d !== 'string'));
  assert.ok(!wire.includes('top-secret-name'));
  mux.close();
});

test('the password-protected PC asks, refuses a wrong password and accepts the right one', async () => {
  const asked = [];
  const mux = await connect('office', { purpose: 'files', askPin: (reason) => { asked.push(reason); return asked.length === 1 ? 'nope' : 'orbit'; } });
  assert.equal(asked.length, 2);
  assert.equal(mux.host.status, 'ready');
  mux.close();
});

test('shell: commands, history, redirects and files shared with the file manager', async () => {
  const mux = await connect('atlas', { purpose: 'shell' });
  let screen = '';
  mux.on('bin:' + P.CH.TERM, (_sid, d) => { screen += Buffer.from(d).toString(); });
  await mux.request(P.CH.TERM, { t: 'open', sid: 1, cols: 80, rows: 24 });
  const until = async (re) => {
    for (let i = 0; i < 200 && !re.test(screen); i++) await new Promise((r) => setTimeout(r, 10));
    assert.match(screen, re);
    screen = '';
  };
  const type = (s) => mux.sendBin(P.CH.TERM, 1, Buffer.from(s));

  await until(/Type .*help/);
  type('echo hello world > Documents/hi.txt\r');
  type('cat Docu\t');
  type('hi\t\r');
  await until(/hello world\r\n/);
  assert.equal(files.atlas.readText('/home/demo/Documents/hi.txt'), 'hello world\n');
  type('cd /var/log\r');
  type('pwd\r');
  await until(/\r\n\/var\/log\r\n/);
  type('\x1b[A\r'); // the previous command again
  await until(/\r\n\/var\/log\r\n/);
  type('nonsense\r');
  await until(/nonsense: command not found/);
  type('ping\r');
  await until(/Reply 1/);
  type('\x03');
  await until(/\^C/);
  const exited = new Promise((r) => mux.on('json:' + P.CH.TERM, (m) => m.t === 'exit' && r(m.code)));
  type('exit\r');
  assert.equal(await exited, 0);
  mux.close();
});

test('uploads and downloads come back byte for byte', async () => {
  const mux = await connect('studio', { purpose: 'files' });
  const data = crypto.getRandomValues(new Uint8Array(60000));
  const target = 'C:\\Users\\demo\\Pictures\\photo.jpg';
  await mux.request(P.CH.FILES, { t: 'upload:start', sid: 7, path: target });
  mux.sendBin(P.CH.FILES, 7, data);
  await mux.request(P.CH.FILES, { t: 'upload:end', sid: 7 });
  const got = [];
  mux.on('bin:' + P.CH.FILES, (sid, d) => sid === 8 && got.push(Buffer.from(d)));
  const end = new Promise((r) => mux.on('json:' + P.CH.FILES, (m) => m.t === 'download:end' && r()));
  await mux.request(P.CH.FILES, { t: 'download:start', sid: 8, path: target });
  await end;
  assert.ok(Buffer.concat(got).equals(Buffer.from(data)));
  mux.close();
});

test("a shared PC's limits hold, and offline PCs can't be reached", async () => {
  const mux = await connect('maya', { purpose: 'shell' });
  assert.equal(mux.host.control, false);
  await assert.rejects(mux.request(P.CH.TERM, { t: 'open', sid: 1 }), /turned off on that computer/);
  mux.close();
  await assert.rejects(connect('attic'), /offline/);
});
