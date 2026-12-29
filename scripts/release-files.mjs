// Collects what was built in release/, under names that stay the same in every version, so
// links to "the newest release" keep working. A server started from this folder offers them too.
// With --all it fails if a file is missing.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const FILES = {
  'OrbitDesk-Windows.exe': `host/dist/OrbitDesk-Setup-${version}.exe`,
  'OrbitDesk-Linux.deb': `host/dist/OrbitDesk-${version}-amd64.deb`,
  'OrbitDesk-Linux.AppImage': `host/dist/OrbitDesk-${version}-x86_64.AppImage`,
  'OrbitDesk-Android.apk': 'android/app/build/outputs/apk/release/app-release.apk',
  'orbitdesk-cli.tgz': `cli/dist/orbitdesk-cli-${version}.tgz`,
};
// Until 1.6.0 there were two apps, and those look for their update under these names. It's the same one app.
const OLD_NAMES = Object.fromEntries(['Host', 'Client'].flatMap((app) => ['Windows.exe', 'Linux.deb', 'Linux.AppImage']
  .map((file) => [`OrbitDesk-${app}-${file}`, FILES[`OrbitDesk-${file}`]])));

// The APK's own name doesn't tell which version it is.
const apk = path.join(root, FILES['OrbitDesk-Android.apk']);
const about = path.join(path.dirname(apk), 'output-metadata.json');
const apkVersion = fs.existsSync(about) && JSON.parse(fs.readFileSync(about, 'utf8')).elements[0].versionName;
if (fs.existsSync(apk) && apkVersion !== version) {
  console.error(`The APK is version ${apkVersion || 'unknown'}, not ${version}. Run "npm run build:android" first.`);
  process.exit(1);
}

const release = path.join(root, 'release');
const downloads = path.join(root, 'server', 'data', 'downloads');
for (const dir of [release, downloads]) fs.mkdirSync(dir, { recursive: true });

const sums = [];
const all = { ...FILES, ...OLD_NAMES };
for (const [name, from] of Object.entries(all)) {
  const source = path.join(root, from);
  for (const dir of [release, downloads]) fs.rmSync(path.join(dir, name), { force: true }); // never an older version under the same name
  if (!fs.existsSync(source)) { console.log(`  not built  ${name}  (${from})`); continue; }
  for (const dir of name in FILES ? [release, downloads] : [release]) fs.copyFileSync(source, path.join(dir, name));
  const hash = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');
  sums.push(`${hash}  ${name}`);
  console.log(`  ${(fs.statSync(source).size / 1048576).toFixed(1).padStart(6)} MB  ${name}`);
}
fs.writeFileSync(path.join(release, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
console.log(`Version ${version} is in release/`);
if (process.argv.includes('--all') && sums.length < Object.keys(all).length) {
  console.error('Not every file was built.');
  process.exit(1);
}
