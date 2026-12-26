// The notice about a newer version, with a stand-in for GitHub's answer.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Updates } = require('../lib/updates');

function rig(settings = {}, options = {}) {
  const data = { checkUpdates: true, ...settings };
  const cfg = { data, get: (k) => data[k], set: (patch) => Object.assign(data, patch) };
  let tag = 'v1.4.0';
  const asked = [];
  const updates = new Updates({ cfg, version: '1.3.2', platform: 'win32', get: async (url) => { asked.push(url); return Response.json({ tag_name: tag }); }, ...options });
  const told = [];
  updates.on('new', (v) => told.push(v));
  return { updates, data, asked, told, release: (v) => { tag = v; data.lastUpdateCheck = null; } };
}

test('it says so once, and shows it until it is hidden', async () => {
  const { updates, told, release } = rig();
  await updates.look();
  await updates.look();
  assert.deepEqual(told, ['1.4.0'], 'one notification');
  assert.deepEqual(await updates.view(), {
    version: '1.4.0', current: '1.3.2', file: 'OrbitDesk-Host-Windows.exe',
    download: 'https://github.com/Destroyerved/orbitdesk/releases/latest/download/OrbitDesk-Host-Windows.exe',
    notes: 'https://github.com/Destroyerved/orbitdesk/releases/latest',
  });
  updates.hide();
  assert.equal(await updates.view(), null);
  await updates.look();
  assert.equal(await updates.view(), null, 'it stays hidden');
  release('v1.5.0');
  await updates.look();
  assert.equal((await updates.view()).version, '1.5.0', 'the next version is shown again');
  assert.deepEqual(told, ['1.4.0', '1.5.0']);
});

test('switched off, it asks nobody and takes the notice away', async () => {
  const { updates, data, asked } = rig();
  await updates.look();
  data.checkUpdates = false;
  data.lastUpdateCheck = null;
  await updates.look();
  assert.equal(asked.length, 1);
  assert.equal(await updates.view(), null);
});

test('each kind of installation gets its own file, and all of them are in the release', async () => {
  const names = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../scripts/release-files.mjs'), 'utf8');
  for (const [platform, appImage, file] of [['win32', false, 'OrbitDesk-Host-Windows.exe'], ['linux', false, 'OrbitDesk-Host-Linux.deb'], ['linux', true, 'OrbitDesk-Host-Linux.AppImage']]) {
    const { updates } = rig({}, { platform, appImage });
    assert.equal(updates.file, file);
    assert.ok(names.includes(`'${file}'`));
  }
});
