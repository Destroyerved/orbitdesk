import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SecurePipe, Mux, CH, generateIdentity, importIdentityPrivate, fingerprint, toU8,
} from '../src/index.js';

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
  await assert.rejects(clientDone, /identity verification FAILED/);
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
  assert.equal(await closed, 'integrity check failed');
});

test('fingerprints are stable and formatted', async () => {
  const { publicKey } = await generateIdentity();
  const f = await fingerprint(publicKey);
  assert.match(f, /^([0-9A-F]{4}-){5}[0-9A-F]{4}$/);
  assert.equal(f, await fingerprint(publicKey));
});
