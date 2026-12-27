// Gives every part of OrbitDesk the same version, and the changelog's "Next version" section its number and date:
//   npm run set-version 1.4.0
// With --check it changes nothing, and fails if the parts don't all have the same version.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PARTS = ['packages/protocol', 'server', 'host', 'client-desktop', 'cli'];
const OURS = '@orbitdesk/protocol';

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');

/** Every place that repeats the version: the file, the text around the number, and the number. */
function places(root) {
  const found = [];
  const look = (file, pattern) => {
    const m = pattern.exec(read(root, file));
    if (!m) throw new Error(`There's no version in ${file} where there should be one.`);
    found.push({ file, pattern, version: m[2] });
  };
  for (const file of ['package.json', ...PARTS.map((p) => `${p}/package.json`)]) {
    look(file, /^( {2}"version": ")([^"]+)/m);
    if (read(root, file).includes(`"${OURS}":`)) look(file, new RegExp(`("${OURS}": ")([^"]+)`));
  }
  look('server/src/config.js', /(\bversion: ')([^']+)/);
  return found;
}

/** The entries of package-lock.json for this project's own parts. */
const lockEntries = (lock) => ['', ...PARTS].map((p) => [p, lock.packages[p]]);

/** @returns {{ version:string, wrong:string[] }} the version in package.json, and the places that have another one */
export function check(root) {
  const all = places(root);
  const { version } = all[0];
  const wrong = all.filter((p) => p.version !== version).map((p) => `${p.file} says ${p.version}`);
  const lock = JSON.parse(read(root, 'package-lock.json'));
  const locked = [lock.version, ...lockEntries(lock).flatMap(([, e]) => [e.version, e.dependencies?.[OURS]])];
  for (const v of new Set(locked)) if (v && v !== version) wrong.push(`package-lock.json says ${v}`);
  return { version, wrong };
}

export function setVersion(root, version, today = new Date()) {
  // The Android app's version code has two digits each for the second and third number.
  if (!/^(0|[1-9]\d*)(\.(0|[1-9]\d?)){2}$/.test(version)) throw new Error(`"${version}" isn't a version like 1.4.0.`);
  for (const { file, pattern } of places(root)) {
    fs.writeFileSync(path.join(root, file), read(root, file).replace(pattern, (_, before) => before + version));
  }

  const text = read(root, 'package-lock.json');
  const lock = JSON.parse(text);
  lock.version = version;
  for (const [, entry] of lockEntries(lock)) {
    entry.version = version;
    if (entry.dependencies?.[OURS]) entry.dependencies[OURS] = version;
  }
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  fs.writeFileSync(path.join(root, 'package-lock.json'), (JSON.stringify(lock, null, 2) + '\n').replaceAll('\n', newline));

  const date = `${today.getDate()} ${today.toLocaleString('en-GB', { month: 'long' })} ${today.getFullYear()}`;
  const before = read(root, 'CHANGELOG.md');
  const after = before.replace(/^## Next version(?=\r?$)/m, `## ${version}, ${date}`);
  if (after !== before) fs.writeFileSync(path.join(root, 'CHANGELOG.md'), after);
  return { changelog: after !== before };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(import.meta.dirname, '..');
  const [wanted] = process.argv.slice(2);
  try {
    if (wanted === '--check') {
      const { version, wrong } = check(root);
      if (wrong.length) throw new Error(`package.json says ${version}, but ${wrong.join(', ')}. Run "npm run set-version ${version}".`);
      console.log(`Every part is version ${version}.`);
    } else {
      if (!wanted) throw new Error('Say which version: npm run set-version 1.4.0');
      const { changelog } = setVersion(root, wanted);
      console.log(`Every part is version ${wanted} now.`);
      if (!changelog) console.log('CHANGELOG.md had no "Next version" section, so it is unchanged.');
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
