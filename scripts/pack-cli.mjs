// Packs the `orbit` command into one file that npm can install anywhere Node runs:
//   npm install -g orbitdesk-cli-<version>.tgz
// The shared protocol code goes inside it, so nothing else is downloaded.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'cli', 'dist');
const work = path.join(out, 'package');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

const read = (...p) => JSON.parse(fs.readFileSync(path.join(root, ...p), 'utf8'));
const cli = read('cli', 'package.json');
const protocol = read('packages', 'protocol', 'package.json');
const main = read('package.json');

for (const dir of ['bin', 'src']) fs.cpSync(path.join(root, 'cli', dir), path.join(work, dir), { recursive: true });
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(work, 'LICENSE'));
fs.copyFileSync(path.join(root, 'cli', 'README.md'), path.join(work, 'README.md'));
const inside = path.join(work, 'node_modules', protocol.name);
fs.cpSync(path.join(root, 'packages', 'protocol', 'src'), path.join(inside, 'src'), { recursive: true });
fs.writeFileSync(path.join(inside, 'package.json'), JSON.stringify({ ...protocol, private: undefined }, null, 2));
fs.writeFileSync(path.join(work, 'package.json'), JSON.stringify({
  name: 'orbitdesk-cli', version: cli.version, description: cli.description, type: cli.type, bin: cli.bin, license: 'MIT',
  repository: main.repository, homepage: main.homepage, engines: main.engines,
  dependencies: cli.dependencies, bundleDependencies: Object.keys(cli.dependencies),
}, null, 2));

// Windows checkouts can have CRLF, and Linux can't start a script whose first line ends in one.
const start = path.join(work, 'bin', 'orbit.js');
fs.writeFileSync(start, fs.readFileSync(start, 'utf8').replace(/\r\n/g, '\n'));

const npm = process.env.npm_execpath ? [process.execPath, [process.env.npm_execpath]] : ['npm', []];
const [{ filename }] = JSON.parse(execFileSync(npm[0], [...npm[1], 'pack', '--json', '--pack-destination', out], { cwd: work, encoding: 'utf8', shell: npm[0] === 'npm' && process.platform === 'win32' }));
fs.rmSync(work, { recursive: true, force: true });
console.log(`cli/dist/${filename} (${Math.round(fs.statSync(path.join(out, filename)).size / 1024)} KB)`);
