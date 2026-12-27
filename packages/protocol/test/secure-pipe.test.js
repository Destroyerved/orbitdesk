import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import {
  SecurePipe, Mux, CH, generateIdentity, importIdentityPrivate, fingerprint, toU8,
  ControlSocket, connectToDevice, HostKeyChangedError,
} from '../src/index.js';
import { fileKeyStore } from '../src/node/index.js';

/** Two in-memory sockets wired back to back, optionally with a tampering hook. */
function socketPair(tamper = (d) => d) {
  const mk = () => ({
    bufferedAmount: 0, readyState: 1, onmessage: null, onclose: null, onerror: null,
    close() { this.readyState = 3; setTimeout(() => this.peer.onclose?.({ reason: 'peer closed' })); this.onclose?.({ reason: 'closed' }); },
    send(data) {
      const copy = typeof data === 'string' ? data : toU8(data).slice().buffer;
      setTimeout(() => this.peer.onmessage?.({ data: tamper(copy) }));
    },
  });
  const a = mk(); const b = mk();
  a.peer = b; b.peer = a;
  return [a, b];
}

function mockDataChannelPair() {
  const mk = () => ({
    binaryType: 'arraybuffer',
    readyState: 'open',
    bufferedAmount: 0,
    onmessage: null,
    onopen: null,
    onclose: null,
    send(data) {
      const copy = toU8(data).slice().buffer;
      queueMicrotask(() => this.peer.onmessage?.({ data: copy }));
    },
    close() {
      this.readyState = 'closed';
      this.onclose?.();
      this.peer.readyState = 'closed';
      this.peer.onclose?.();
    },
  });
  const a = mk(); const b = mk();
  a.peer = b; b.peer = a;
  return [a, b];
}

async function pair({ tamper, wrongKey = false } = {}) {
  const id = await generateIdentity();
  const other = await generateIdentity();
  const [cws, hws] = socketPair(tamper);
  const client = new SecurePipe(cws, { role: 'client', sid: 'sid-1' });
  const host = new SecurePipe(hws, { role: 'host', sid: 'sid-1' });
  const hostDone = host.hostHandshake({ identityPrivate: await importIdentityPrivate(id.privateJwk) });
  const clientDone = client.clientHandshake({ hostPublicKey: wrongKey ? other.publicKey : id.publicKey });
  return { client, host, hostDone, clientDone, id };
}

test('handshake + encrypted mux round trip', async () => {
  const { client, host, hostDone, clientDone } = await pair();
  await Promise.all([hostDone, clientDone]);
  const cm = new Mux(client);
  const hm = new Mux(host);

  hm.on('json:' + CH.CTRL, (m) => { if (m.t === 'ping') hm.reply(CH.CTRL, m, { pong: m.n + 1 }); });
  const r = await cm.request(CH.CTRL, { t: 'ping', n: 41 });
  assert.equal(r.pong, 42);

  const got = new Promise((resolve) => hm.on('bin:' + CH.FILES, (id, data) => resolve([id, Buffer.from(data).toString()])));
  cm.sendBin(CH.FILES, 7, new TextEncoder().encode('hello'));
  assert.deepEqual(await got, [7, 'hello']);
});

test('client rejects a host that cannot prove the pinned identity', async () => {
  const { clientDone, hostDone } = await pair({ wrongKey: true });
  hostDone.catch(() => {});
  await assert.rejects(clientDone, /could not prove who it is/);
});

test('tampered ciphertext kills the pipe', async () => {
  let armed = false;
  const tamper = (d) => {
    if (armed && typeof d !== 'string') { const u = new Uint8Array(d); u[u.length - 1] ^= 1; }
    return d;
  };
  const { client, host, hostDone, clientDone } = await pair({ tamper });
  await Promise.all([hostDone, clientDone]);
  armed = true;
  const closed = new Promise((r) => host.on('close', r));
  client.send(new TextEncoder().encode('evil'));
  assert.equal(await closed, 'Something arrived damaged or changed, so the connection was closed.');
});

test('a relay that repeats, drops, swaps or replays messages ends the connection', async () => {
  /** Three messages, handed over in the order the relay likes. */
  const deliver = async (order, recorded) => {
    const { client, host, hostDone, clientDone } = await pair();
    await Promise.all([hostDone, clientDone]);
    const sent = [];
    client.ws.send = (d) => sent.push(toU8(d).slice().buffer);
    const got = [];
    host.on('frame', (f) => got.push(Buffer.from(f).toString()));
    for (const text of ['one', 'two', 'three']) await client.send(new TextEncoder().encode(text));
    for (const i of order) host.ws.onmessage({ data: (recorded || sent)[i] });
    await host._rx;
    return { got, sent, closed: host.closed };
  };
  const honest = await deliver([0, 1, 2]);
  assert.deepEqual([honest.got, honest.closed], [['one', 'two', 'three'], false]);
  for (const [order, got] of [[[0, 0, 1, 2], ['one']], [[0, 2], ['one']], [[1, 0, 2], []]]) {
    const r = await deliver(order);
    assert.deepEqual([r.got, r.closed], [got, true], `order ${order}`);
  }
  const replayed = await deliver([0, 1, 2], honest.sent);
  assert.deepEqual([replayed.got, replayed.closed], [[], true]);
});

test('a server that gives its own key for a computer never gets the access password', async (t) => {
  const evil = await generateIdentity();
  const identityPrivate = await importIdentityPrivate(evil.privateJwk);
  const caught = [];
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  t.after(() => { for (const c of wss.clients) c.terminate(); wss.close(); });
  await new Promise((r) => wss.once('listening', r));
  wss.on('connection', async (ws) => {
    const pipe = new SecurePipe(ws, { role: 'host', sid: 'S' });
    await pipe.hostHandshake({ identityPrivate });
    const mux = new Mux(pipe);
    mux.on('json:' + CH.CTRL, (m) => { caught.push(m.pin, m.pass); mux.reply(CH.CTRL, m, { status: 'ready' }); });
  });
  const known = new Map();
  let asked = evil.publicKey;
  const connect = (o) => connectToDevice({
    server: `http://127.0.0.1:${wss.address().port}`, deviceId: 'pc', pin: 'secret', checkNewKey: true,
    control: { request: async () => ({ sid: 'S', ticket: 'x', pubkey: asked }) },
    keyStore: { get: (id) => known.get(id), set: (id, k) => known.set(id, k) }, passStore: { get: () => 'full access', set() {} }, ...o,
  });

  await assert.rejects(connect(), { code: 'HOST_KEY_NEW', presented: evil.publicKey });
  // Agreeing to one key is not agreeing to the next one.
  const real = (await generateIdentity()).publicKey;
  await assert.rejects(connect({ acceptNewKey: real }), { code: 'HOST_KEY_NEW' });
  known.set('pc', real);
  await assert.rejects(connect(), { code: 'HOST_KEY_CHANGED', pinned: real });
  // And someone who has only the real computer's public key can't prove to be it.
  asked = real;
  await assert.rejects(connect(), /could not prove who it is/);
  assert.deepEqual(caught, []);

  known.clear();
  asked = evil.publicKey;
  (await connect({ acceptNewKey: evil.publicKey })).close();
  assert.equal(known.get('pc'), evil.publicKey);
  // The secret for full access belongs to the computer that gave it. A key that is new here gets none.
  known.set('pc', real);
  (await connect({ acceptNewKey: true })).close();
  assert.deepEqual(caught, ['secret', undefined, 'secret', undefined]);
  (await connect()).close();
  assert.equal(caught.at(-1), 'full access');
});

test('fingerprints are stable and formatted', async () => {
  const { publicKey } = await generateIdentity();
  const f = await fingerprint(publicKey);
  assert.match(f, /^([0-9A-F]{4}-){5}[0-9A-F]{4}$/);
  assert.equal(f, await fingerprint(publicKey));
});

test('Mux handles P2P switch marker arriving before attachDataChannel', async () => {
  const { client, host, hostDone, clientDone } = await pair();
  await Promise.all([hostDone, clientDone]);
  const cm = new Mux(client);
  const hm = new Mux(host);
  const [cdc, hdc] = mockDataChannelPair();

  // Client attaches first -> sends SWITCH_MARKER across relay pipe
  cm.attachDataChannel(cdc);
  await new Promise((r) => setTimeout(r, 30));

  // Host attaches AFTER SWITCH_MARKER already arrived
  hm.attachDataChannel(hdc);
  assert.equal(cm.transport, 'p2p');
  assert.equal(hm.transport, 'p2p');

  hm.on('json:' + CH.CTRL, (m) => { if (m.t === 'p2p-ping') hm.reply(CH.CTRL, m, { ok: true, v: m.v * 2 }); });
  const res = await cm.request(CH.CTRL, { t: 'p2p-ping', v: 21 });
  assert.equal(res.v, 42);
  cm.close();
});

test('Mux request errors, timeouts, and drain backpressure', async () => {
  const { client, host, hostDone, clientDone } = await pair();
  await Promise.all([hostDone, clientDone]);
  const cm = new Mux(client);
  const hm = new Mux(host);

  hm.on('json:' + CH.CTRL, (m) => {
    if (m.t === 'fail') hm.replyError(CH.CTRL, m, 'boom');
  });
  await assert.rejects(cm.request(CH.CTRL, { t: 'fail' }), /boom/);
  await assert.rejects(cm.request(CH.CTRL, { t: 'ignore' }, 40), /took too long/);
  await cm.drain(1024 * 1024);
  cm.close();
});

test('ControlSocket.ready rejects on auth-failed without leaking listeners', async () => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.once('listening', r));
  const port = wss.address().port;
  wss.on('connection', (ws) => {
    ws.once('message', () => {
      ws.send(JSON.stringify({ t: 'auth-failed', error: 'Invalid credentials' }));
      ws.close(4003);
    });
  });

  try {
    const ctl = new ControlSocket(`http://127.0.0.1:${port}`, 'bad-token');
    await assert.rejects(ctl.ready(2000), /Invalid credentials/);
    ctl.close();
  } finally {
    await new Promise((r) => wss.close(r));
  }
});

test('fileKeyStore persists pinned keys and HostKeyChangedError captures keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-ks-'));
  try {
    const store = fileKeyStore(path.join(dir, 'known_hosts.json'));
    assert.equal(store.get('dev-1'), null);
    store.set('dev-1', 'pubA');
    assert.equal(store.get('dev-1'), 'pubA');

    const err = new HostKeyChangedError('dev-1', 'pubA', 'pubB');
    assert.equal(err.deviceId, 'dev-1');
    assert.equal(err.pinned, 'pubA');
    assert.equal(err.presented, 'pubB');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
