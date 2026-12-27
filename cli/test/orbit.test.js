import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { cliBin, startRig } from './rig.js';
import { fingerprint } from '../../packages/protocol/src/index.js';
import { findServer, serverAddress, parseTunnelTarget } from '../src/session.js';

let rig;
let env;
let remoteDir;
let localWork;

const runCli = (args, home = env) => new Promise((resolve, reject) => {
  execFile(process.execPath, [cliBin, ...args], { env: home, encoding: 'utf8', timeout: 15000 }, (err, stdout, stderr) => {
    if (err) return reject(Object.assign(err, { stdout, stderr }));
    resolve({ stdout, stderr });
  });
});

before(async () => {
  rig = await startRig([{ name: 'CLI-Host' }]);
  ({ env } = rig.home(true));
  remoteDir = rig.folder('remote');
  localWork = rig.folder('local');
});
after(() => rig?.stop());

test('orbit --help, whoami, and devices', async () => {
  const help = await runCli(['--help']);
  assert.match(help.stdout, /orbit shell <computer>/);
  assert.doesNotMatch(help.stdout, /\x1b/, 'no colours when the output is not a terminal');
  assert.equal((await runCli([])).stdout, help.stdout, 'without a terminal, orbit alone explains itself');

  const who = await runCli(['whoami', '--json']);
  const whoJson = JSON.parse(who.stdout);
  assert.equal(whoJson.user.email, 'cli@example.com');

  const devs = await runCli(['devices', '--json']);
  const devsJson = JSON.parse(devs.stdout);
  assert.equal(devsJson.length, 1);
  assert.equal(devsJson[0].name, 'CLI-Host');
  assert.equal(devsJson[0].online, true);
});

test('a computer is found by its name the way SSH writes it', async () => {
  for (const name of ['cli-host', 'orbit-cli-host', 'CLI Host']) {
    const ls = await runCli(['files', name, 'ls', localWork, '--json']);
    assert.ok(Array.isArray(JSON.parse(ls.stdout).items), name);
  }
});

test('orbit files mkdir, put, ls, get, and rm', async () => {
  const targetSub = path.join(remoteDir, 'cli-sub');
  await runCli(['files', 'CLI-Host', 'mkdir', targetSub]);

  const srcFile = path.join(localWork, 'upload.txt');
  fs.writeFileSync(srcFile, 'hello from orbit cli');
  const remoteFile = path.join(targetSub, 'upload.txt');
  await runCli(['files', 'CLI-Host', 'put', srcFile, remoteFile]);

  const lsOut = await runCli(['files', 'CLI-Host', 'ls', targetSub, '--json']);
  const lsJson = JSON.parse(lsOut.stdout);
  assert.equal(lsJson.items.length, 1);
  assert.equal(lsJson.items[0].name, 'upload.txt');

  const dlFile = path.join(localWork, 'downloaded.txt');
  await runCli(['files', 'CLI-Host', 'get', remoteFile, dlFile]);
  assert.equal(fs.readFileSync(dlFile, 'utf8'), 'hello from orbit cli');

  await runCli(['files', 'CLI-Host', 'rm', remoteFile, '--permanent']);
  assert.equal(fs.existsSync(remoteFile), false);
});

test('full access is kept until signing out', async (t) => {
  const { FullAccess } = createRequire(import.meta.url)('../../host/lib/full-access.js');
  const full = new FullAccess({ load: () => [], save: () => {} });
  let boxes = 0;
  const pc = await startRig([{ name: 'Studio PC' }], '', (request) => full.letIn(request, async () => { boxes++; return { accept: true, viewOnly: false, full: { always: true } }; }));
  t.after(() => pc.stop());
  const { dir, env: mine } = pc.home(true);
  const file = path.join(dir, '.orbitdesk', 'full_access.json');
  const list = ['files', 'Studio PC', 'ls', remoteDir];
  await runCli(list, mine);
  await runCli(list, mine);
  assert.deepEqual([boxes, full.list()[0].device], [1, `orbit, ${process.platform}`]);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'only this user may read it');
  await runCli(['logout'], mine);
  assert.equal(fs.existsSync(file), false);
});

test('a script stops at a computer whose key nobody has compared', async () => {
  const { env: fresh } = rig.home(true, { firstTime: true });
  const { devices: [pc] } = await rig.api.get('/api/devices');
  const key = await fingerprint(pc.pubkey);
  const list = ['files', 'CLI-Host', 'ls', remoteDir];
  await assert.rejects(runCli(list, fresh), (err) => err.stderr.includes(key) && /--accept-new-key/.test(err.stderr));
  await assert.rejects(runCli(['ssh', 'CLI-Host', 'someone'], fresh), (err) => err.stderr.includes(key));
  await runCli([...list, '--accept-new-key'], fresh);
  await runCli(list, fresh); // it is known now
});

test('orbit tunnel --stdio pipes traffic end-to-end', async () => {
  const child = spawn(process.execPath, [cliBin, 'tunnel', 'CLI-Host', `127.0.0.1:${rig.echoPort}`, '--stdio'], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const echoed = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('tunnel stdio timeout')); }, 10000);
    child.stdout.on('data', (d) => {
      out += d.toString();
      if (out.includes('SSH-2.0-OrbitTest')) {
        clearTimeout(timer);
        resolve(out);
      }
    });
    child.on('error', reject);
    child.stdin.write('SSH-2.0-OrbitTest\n');
  });

  assert.match(echoed, /SSH-2\.0-OrbitTest/);
  child.kill();
});

test('the server on this computer is found with http and https mixed up', async (t) => {
  const answer = (body) => new Promise((resolve) => {
    const s = http.createServer((req, res) => res.end(body)).listen(0, '127.0.0.1', () => resolve(s.address().port));
    t.after(() => s.close());
  });
  const port = await answer('{"ok":true}');
  assert.equal(await findServer(`https://127.0.0.1:${port}`), `http://127.0.0.1:${port}`);
  assert.equal(await findServer(`http://localhost:${port}`), `http://localhost:${port}`);
  await assert.rejects(findServer(`https://127.0.0.1:${await answer('hello')}`), /not an OrbitDesk server/);
  await assert.rejects(findServer('http://127.0.0.1:1'), /No OrbitDesk server is running on this computer/);
  await assert.rejects(findServer('https://nothing.invalid'), /Nothing answers at https:\/\/nothing\.invalid/);
});

test('addresses and tunnel targets are read the way people write them', () => {
  for (const [typed, meant] of [
    ['remote.example.com', 'https://remote.example.com'], ['https://a.ts.net/app/', 'https://a.ts.net'], ['https://a.ts.net/app', 'https://a.ts.net'],
    ['localhost:7443', 'http://localhost:7443'], ['127.0.0.1:7443/', 'http://127.0.0.1:7443'], ['  ', ''],
  ]) assert.equal(serverAddress(typed), meant, typed);
  assert.deepEqual(parseTunnelTarget('3389'), { localPort: 0, remoteTarget: '127.0.0.1:3389' });
  assert.deepEqual(parseTunnelTarget('8080:3000'), { localPort: 8080, remoteTarget: '127.0.0.1:3000' });
  assert.deepEqual(parseTunnelTarget('8080:192.168.1.5:80'), { localPort: 8080, remoteTarget: '192.168.1.5:80' });
});
