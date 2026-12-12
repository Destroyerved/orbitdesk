import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const shouldInstall = args.includes('--install');
const posArgs = args.filter((a) => !a.startsWith('-'));
const outDir = posArgs[0] ? path.resolve(root, posArgs[0]) : path.join(root, 'host', 'build', 'server');

console.log(`Bundling server into ${outDir}…`);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const child of fs.readdirSync(src)) {
      if (child === 'node_modules' || child === 'data' || child === 'test') continue;
      copyRecursive(path.join(src, child), path.join(dest, child));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

copyRecursive(path.join(root, 'server', 'src'), path.join(outDir, 'src'));
copyRecursive(path.join(root, 'server', 'package.json'), path.join(outDir, 'package.json'));
copyRecursive(path.join(root, 'packages', 'protocol'), path.join(outDir, 'packages', 'protocol'));
copyRecursive(path.join(root, 'web'), path.join(outDir, 'public', 'app'));
copyRecursive(path.join(root, 'website'), path.join(outDir, 'public', 'site'));

if (shouldInstall) {
  console.log('Installing production server dependencies…');
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  execFileSync(npmCmd, ['install', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: outDir,
    stdio: 'inherit',
  });
} else {
  console.log('Note: pass --install to install production node_modules into the bundled server.');
}

console.log('✓ Server bundled successfully.');
