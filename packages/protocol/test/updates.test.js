import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNewer, newerVersion } from '../src/index.js';

const HOUR = 3600e3;

/** GitHub's answer, what was asked, and a memory that lasts for the test. */
function rig(tag, last = null) {
  const asked = [];
  const memory = { last, load: () => memory.last, save: (v) => { memory.last = v; } };
  const get = async (url) => {
    asked.push(url);
    if (tag instanceof Error) throw tag;
    return typeof tag === 'number' ? new Response('', { status: tag }) : Response.json({ tag_name: tag });
  };
  return { asked, memory, get };
}

test('versions are compared as numbers', () => {
  for (const [a, b] of [['1.3.3', '1.3.2'], ['1.10.0', '1.9.9'], ['2.0.0', '1.99.99'], ['v1.4.0', '1.3.2']]) {
    assert.equal(isNewer(a, b), true, `${a} is newer than ${b}`);
    assert.equal(isNewer(b, a), false, `${b} is not newer than ${a}`);
  }
  for (const odd of ['1.3.2', '1.4', '1.4.0-beta', 'latest', '', undefined, null]) assert.equal(isNewer(odd, '1.3.2'), false, String(odd));
});

test('GitHub is asked once a day', async () => {
  const { asked, memory, get } = rig('v1.4.0');
  assert.equal(await newerVersion('1.3.2', memory, { get }), '1.4.0');
  assert.equal(await newerVersion('1.3.2', memory, { get }), '1.4.0');
  assert.deepEqual(asked, ['https://api.github.com/repos/Destroyerved/orbitdesk/releases/latest']);
  memory.last.at -= 25 * HOUR;
  await newerVersion('1.3.2', memory, { get });
  assert.equal(asked.length, 2, 'the next day');
  memory.last.at += 48 * HOUR; // the clock was wrong and has been set back
  await newerVersion('1.3.2', memory, { get });
  assert.equal(asked.length, 3);
});

test('after updating nothing is shown, without asking again', async () => {
  const { asked, memory, get } = rig('v1.4.0', { at: Date.now() - HOUR, version: '1.4.0' });
  assert.equal(await newerVersion('1.4.0', memory, { get }), null);
  assert.equal(asked.length, 0);
});

test('without an answer it stays quiet, unless the person asked', async () => {
  for (const problem of [new Error('offline'), 403, 'nonsense', '1.4.0"><script>']) {
    const { memory, get } = rig(problem);
    assert.equal(await newerVersion('1.3.2', memory, { get }), null);
    assert.equal(memory.last, null, 'so it tries again next time');
    await assert.rejects(newerVersion('1.3.2', memory, { get, now: true }), /Couldn't ask GitHub/);
  }
  const { memory, get } = rig(new Error('offline'), { at: Date.now() - 30 * HOUR, version: '1.4.0' });
  assert.equal(await newerVersion('1.3.2', memory, { get }), '1.4.0', 'yesterday\'s answer still counts');
});
