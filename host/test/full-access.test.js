// "Full access" in the box with Allow: for how long it holds, for whom, and what ends it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { FullAccess } = require('../lib/full-access');

const HOUR = 60 * 60e3;
const phone = { name: 'OrbitDesk for Android', platform: 'Linux armv8l' };

function rig(t, saved = []) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 27) });
  const r = { saved, over: [], boxes: 0, answer: { accept: true, viewOnly: false } };
  r.start = () => { r.full = new FullAccess({ load: () => JSON.parse(JSON.stringify(r.saved)), save: (l) => { r.saved = l; }, ended: (ids) => r.over.push(...ids) }); };
  r.enter = (pass, email = 'me@example.com') => r.full.letIn({ email, purpose: 'files', pass, client: phone }, async () => { r.boxes += 1; return r.answer; });
  r.start();
  return r;
}

test('for a time: no box until it is over, and what is open then ends', async (t) => {
  const r = rig(t);
  r.answer.full = { minutes: 90 };
  const first = await r.enter();
  assert.equal(first.full.until, Date.now() + 1.5 * HOUR);
  t.mock.timers.tick(1.5 * HOUR - 1);
  assert.deepEqual(await r.enter(first.full.pass), { accept: true, viewOnly: false, fullId: first.fullId });
  assert.deepEqual([r.boxes, r.over], [1, []]);
  t.mock.timers.tick(1);
  assert.deepEqual([r.over, r.full.list(), r.saved], [[first.fullId], [], []]);
  r.answer = { accept: false };
  assert.equal((await r.enter(first.full.pass)).accept, false);
  assert.equal(r.boxes, 2, 'the box is back');
});

test('always: it holds after years and restarts, until someone ends it', async (t) => {
  const r = rig(t);
  r.answer.full = { always: true };
  const { full: { pass, until }, fullId } = await r.enter();
  assert.equal(until, null);
  assert.ok(!JSON.stringify(r.saved).includes(pass), 'the PC does not save the secret itself');
  t.mock.timers.tick(3 * 365 * 24 * HOUR);
  r.start();
  assert.equal((await r.enter(pass)).fullId, fullId);
  r.full.endTimed('me@example.com');
  assert.equal(r.full.list()[0].device, 'OrbitDesk for Android, Linux armv8l');
  r.full.end(fullId);
  assert.deepEqual([r.over, r.saved, r.full.holds(pass, 'me@example.com')], [[fullId], [], null]);
});

test('a time that ran out while OrbitDesk was closed is over', async (t) => {
  const r = rig(t);
  r.answer.full = { minutes: 40 * 24 * 60 }; // longer than one timer can count
  const { full: { pass } } = await r.enter();
  t.mock.timers.tick(39 * 24 * HOUR);
  assert.ok(r.full.holds(pass, 'me@example.com'));
  const { saved } = r;
  t.mock.timers.tick(24 * HOUR);
  assert.equal(r.full.holds(pass, 'me@example.com'), null);
  r.saved = saved;
  r.start();
  assert.deepEqual([r.full.list(), r.saved], [[], []]);
});

test('the secret only counts for the person it was given to', async (t) => {
  const r = rig(t);
  r.answer.full = { always: true };
  const { full: { pass }, fullId } = await r.enter();
  r.answer = { accept: false };
  for (const [secret, email] of [[pass, 'other@example.com'], [fullId, 'me@example.com'], [`${pass}x`, 'me@example.com'], ['', 'me@example.com'], [undefined, 'me@example.com'], [{ pass }, 'me@example.com'], [[pass], 'me@example.com']]) {
    assert.equal((await r.enter(secret, email)).accept, false, JSON.stringify([secret, email]));
  }
  assert.equal(r.boxes, 8);
});

test('without a tick, a proper time or the right to do anything, nothing is given', async (t) => {
  const r = rig(t);
  for (const answer of [
    { accept: true }, { accept: true, full: false }, { accept: true, full: { minutes: 0 } }, { accept: true, full: { minutes: -5 } },
    { accept: true, full: { minutes: 'x' } }, { accept: true, full: { always: 'yes' } },
    { accept: true, viewOnly: true, full: { always: true } }, { accept: false, full: { always: true } },
  ]) {
    r.answer = answer;
    const got = await r.enter();
    assert.deepEqual([got.accept, got.full, got.fullId, r.full.list()], [answer.accept, undefined, undefined, []], JSON.stringify(answer));
  }
  r.answer = { accept: true, full: { minutes: 1e12 } };
  assert.equal((await r.enter()).full.until, Date.now() + 999 * 24 * HOUR, 'the longest time there is');
});

test('disconnecting someone ends what they had for a time, on all their devices', async (t) => {
  const r = rig(t);
  r.answer.full = { minutes: 60 };
  const a = await r.enter(); const b = await r.enter(); const other = await r.enter(undefined, 'other@example.com');
  r.full.endTimed('me@example.com');
  assert.deepEqual([r.over, r.full.list().map((g) => g.id)], [[a.fullId, b.fullId], [other.fullId]]);
  r.full.endTimed();
  assert.deepEqual(r.full.list(), []);
});

test('over real connections: one Allow, then files, shell and tunnels without it', { timeout: 30000 }, async (t) => {
  const { startRig } = await import('../../cli/test/rig.js');
  const { ControlSocket, connectToDevice } = await import('../../packages/protocol/src/index.js');
  const full = new FullAccess({ load: () => [], save: () => {} });
  let boxes = 0;
  let answer = { accept: true, viewOnly: false, full: { minutes: 5 } };
  const pcs = await startRig([{ name: 'Studio PC' }], 'open-sesame', (request) => full.letIn(request, async (info) => { boxes += 1; assert.ok(!('pass' in info)); return answer; }));
  const config = pcs.configs['Studio PC'];
  config.unattended = false;
  const ctl = new ControlSocket(pcs.base, pcs.api.token);
  t.after(async () => { ctl.close(); await pcs.stop(); });
  await ctl.ready();
  const { devices: [pc] } = await pcs.api.get('/api/devices');
  const saved = new Map();
  const passStore = { get: (id) => saved.get(id), set: (id, pass) => saved.set(id, pass) };
  const open = (purpose, o = {}) => connectToDevice({ server: pcs.base, deviceId: pc.id, control: ctl, purpose, keyStore: { get: () => pc.pubkey, set() {} }, passStore, ...o });

  (await open('files')).close();
  assert.equal(saved.size, 1);
  assert.deepEqual(pcs.history.filter((h) => h.event === 'full_access').map((h) => typeof h.detail.until), ['number']);
  assert.ok(!JSON.stringify(pcs.history).includes(saved.get(pc.id)), 'the secret is not in the history');

  answer = { accept: false, reason: 'No.' };
  for (const purpose of ['files', 'shell', 'tunnel', 'desktop']) {
    const mux = await open(purpose);
    assert.equal(mux.host.pass, undefined);
    assert.equal(mux.host.permissions.terminal, purpose === 'shell', 'each connection is still for one thing');
    mux.close();
  }
  assert.equal(boxes, 1);
  await assert.rejects(open('files', { passStore: undefined }), /No\./); // another device of the same person
  config.paused = true;
  await assert.rejects(open('files'), /paused/);
  config.paused = false;
  (await open('files')).close();
  full.end(full.list()[0].id);
  await assert.rejects(open('files'), /No\./);
  assert.equal(boxes, 3);

  // With "password and Allow" it replaces Allow, not the password.
  Object.assign(config, { unattended: true, allowToo: true });
  answer = { accept: true, viewOnly: false, full: { always: true } };
  (await open('files', { pin: 'open-sesame' })).close();
  await assert.rejects(open('files'), { code: 'NEED_PIN' });
  await assert.rejects(open('files', { pin: 'wrong' }), { code: 'NEED_PIN' });
  (await open('shell', { pin: 'open-sesame' })).close();
  assert.equal(boxes, 4);
});
