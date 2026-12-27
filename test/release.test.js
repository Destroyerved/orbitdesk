// What a release needs: one version everywhere, and notes from the changelog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { check, setVersion } from '../scripts/set-version.mjs';
import { releaseNotes, section } from '../scripts/release-notes.mjs';

const root = path.resolve(import.meta.dirname, '..');
const FILES = ['package.json', 'package-lock.json', 'CHANGELOG.md', 'server/src/config.js',
  ...['packages/protocol', 'server', 'host', 'client-desktop', 'cli'].map((p) => `${p}/package.json`)];

test('every part has the same version', () => {
  assert.deepEqual(check(root).wrong, []);
});

test('set-version changes every place, and nothing else', (t) => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-version-'));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  for (const f of FILES) {
    fs.mkdirSync(path.dirname(path.join(copy, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(copy, f));
  }
  const file = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
  fs.writeFileSync(path.join(copy, 'CHANGELOG.md'), '# Changes\n\n## Next version\n\n- **New:** something.\n\n## 1.0.0, 1 May 2026\n\n- First.\n');

  const old = check(copy).version;
  assert.deepEqual(setVersion(copy, '98.7.65', new Date(2026, 11, 27)), { changelog: true });
  assert.deepEqual(check(copy), { version: '98.7.65', wrong: [] });
  assert.match(file(copy, 'CHANGELOG.md'), /^## 98\.7\.65, 27 December 2026$/m);
  assert.match(file(copy, 'CHANGELOG.md'), /^## 1\.0\.0, 1 May 2026$/m);

  setVersion(copy, old);
  for (const f of FILES.filter((x) => x !== 'CHANGELOG.md')) assert.equal(file(copy, f), file(root, f), f);

  fs.writeFileSync(path.join(copy, 'cli/package.json'), file(copy, 'cli/package.json').replace(`"version": "${old}"`, '"version": "0.0.1"'));
  assert.deepEqual(check(copy).wrong, ['cli/package.json says 0.0.1']);
  for (const odd of ['1.4', 'v1.4.0', '1.4.0-beta', '1.100.0', '01.4.0', '']) assert.throws(() => setVersion(copy, odd), /isn't a version/, odd);
});

test('the release notes are the section of that version, and what every release says', () => {
  const changelog = '# Changes\r\n\r\n## Next version\r\n\r\n- Later.\r\n\r\n## 1.4.10, 2 May 2026\r\n\r\n- Ten.\r\n\r\n## 1.4.1, 1 May 2026\r\n\r\n- One.\r\n\r\nMore.\r\n';
  assert.equal(section(changelog, '1.4.10'), '- Ten.');
  assert.equal(section(changelog, '1.4.1'), '- One.\n\nMore.');
  const notes = (version, tag) => releaseNotes({ version, tag, changelog, footer: '## Which file do I need?\n' });
  assert.equal(notes('1.4.1', 'v1.4.1'), '- One.\n\nMore.\n\n## Which file do I need?\n');
  assert.throws(() => notes('1.4.1', 'v1.4.2'), /tag is v1\.4\.2, but package\.json says 1\.4\.1/);
  assert.throws(() => notes('1.4.2'), /no section for 1\.4\.2/);
});
