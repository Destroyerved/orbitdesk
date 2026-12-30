// What a person is told when their OrbitDesk address doesn't answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { OrbitApi } from '../src/client.js';

const instead = (t, fetch) => { const real = globalThis.fetch; globalThis.fetch = fetch; t.after(() => { globalThis.fetch = real; }); };

test('an old or new Cloudflare address says where the current one is', async (t) => {
  instead(t, async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(new OrbitApi('https://blue-sky.trycloudflare.com').get('/api/config'), /An address like this changes when OrbitDesk restarts on that PC.*under This PC\.$/);
  await assert.rejects(new OrbitApi('https://desk.example.com').get('/api/config'), /^Error: Cannot reach the OrbitDesk server at https:\/\/desk\.example\.com$/);
});

test("Cloudflare's own error page is not shown as the reason", async (t) => {
  instead(t, async () => new Response('<!DOCTYPE html><title>Error 1033</title>', { status: 530 }));
  await assert.rejects(new OrbitApi('https://blue-sky.trycloudflare.com').get('/api/config'), (err) => err.status === 530 && /^Cannot reach/.test(err.message) && !/</.test(err.message));
});

test("the server's own reasons still arrive", async (t) => {
  const server = http.createServer((_req, res) => { res.writeHead(503, { 'Content-Type': 'application/json' }).end('{"error":"Busy."}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  await assert.rejects(new OrbitApi(`http://127.0.0.1:${server.address().port}`).get('/api/config'), /^Error: Busy\.$/);
});
