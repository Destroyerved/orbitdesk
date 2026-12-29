// The desktop app's tunnels, against a real server and a real host session.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

test('full access that comes with a tunnel goes to the window, and back', async (t) => {
  const { startRig, EMAIL, PASSWORD } = await import('../../cli/test/rig.js');
  const { TunnelManager } = await import('../connect/tunnels.mjs');
  const asked = [];
  const rig = await startRig([{ name: 'Studio PC' }], '', async ({ pass }) => { asked.push(pass); return { accept: true, viewOnly: false, ...(pass ? {} : { full: { pass: 'a-secret', until: null } }) }; });
  const tunnels = new TunnelManager({ onEvent: () => {} });
  t.after(async () => { tunnels.destroyAll(); await rig.stop(); });
  const { token } = await rig.api.post('/api/auth/login', { email: EMAIL, password: PASSWORD });
  tunnels.configure({ serverUrl: rig.base, token });
  const { devices: [pc] } = await rig.api.get('/api/devices');
  const wanted = { deviceId: pc.id, target: `127.0.0.1:${rig.echoPort}`, knownKey: pc.pubkey };
  const { newPass } = await tunnels.start(wanted);
  assert.equal(newPass, 'a-secret');
  assert.equal((await tunnels.start({ ...wanted, pass: newPass })).newPass, undefined);
  assert.deepEqual(asked, [undefined, 'a-secret']);
  assert.ok(!JSON.stringify(tunnels.list()).includes('a-secret'));
});

test('a tunnel to a computer with an access password asks for it, then works', async (t) => {
  const { startRig, EMAIL, PASSWORD } = await import('../../cli/test/rig.js');
  const { TunnelManager } = await import('../connect/tunnels.mjs');
  const rig = await startRig([{ name: 'Studio PC' }], 'open-sesame');
  const events = [];
  const knownHostsFile = path.join(rig.folder('desktop'), 'known-hosts.json');
  const tunnels = new TunnelManager({ knownHostsFile, onEvent: (e) => events.push(e.type) });
  t.after(async () => { tunnels.destroyAll(); await rig.stop(); });

  const { token } = await rig.api.post('/api/auth/login', { email: EMAIL, password: PASSWORD });
  tunnels.configure({ serverUrl: rig.base, token });
  const { devices: [pc] } = await rig.api.get('/api/devices');
  const wanted = { deviceId: pc.id, deviceName: pc.name, target: `127.0.0.1:${rig.echoPort}` };

  await assert.rejects(tunnels.start(wanted), { code: 'HOST_KEY_NEW', presented: pc.pubkey });
  await assert.rejects(tunnels.start({ ...wanted, acceptNewKey: 'another-key' }), { code: 'HOST_KEY_NEW' });
  await assert.rejects(tunnels.start({ ...wanted, knownKey: 'another-key' }), { code: 'HOST_KEY_CHANGED' });
  wanted.knownKey = pc.pubkey; // compared in the window
  await assert.rejects(tunnels.start(wanted), { code: 'NEED_PIN' });
  await assert.rejects(tunnels.start({ ...wanted, pin: 'wrong' }), { code: 'NEED_PIN', message: 'Wrong access password. Try again.' });
  const open = await tunnels.start({ ...wanted, pin: 'open-sesame' });
  assert.deepEqual(tunnels.list().map((x) => x.localPort), [open.localPort]);

  const answer = await new Promise((resolve, reject) => {
    const sock = net.connect(open.localPort, '127.0.0.1', () => sock.write('hello'));
    sock.once('data', (d) => { resolve(String(d)); sock.destroy(); });
    sock.once('error', reject);
  });
  assert.equal(answer, 'hello');

  tunnels.stop(open.id);
  assert.deepEqual([tunnels.list(), events.at(-1)], [[], 'stopped']);

  fs.writeFileSync(knownHostsFile, JSON.stringify({ [pc.id]: 'another-key' }));
  await assert.rejects(tunnels.start({ ...wanted, pin: 'open-sesame' }), { code: 'HOST_KEY_CHANGED', pinned: 'another-key' });
  assert.ok((await tunnels.start({ ...wanted, pin: 'open-sesame', acceptNewKey: true })).localPort);
});
