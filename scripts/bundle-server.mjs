import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.argv[2] ? path.resolve(root, process.argv[2]) : path.join(root, 'host', 'build', 'server');

console.log(`Bundling server into ${outDir}…`);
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
    fs.copyFileSync(src, dest);
  }
}

copyRecursive(path.join(root, 'server', 'src'), path.join(outDir, 'src'));
copyRecursive(path.join(root, 'server', 'package.json'), path.join(outDir, 'package.json'));
copyRecursive(path.join(root, 'packages', 'protocol'), path.join(outDir, 'packages', 'protocol'));
copyRecursive(path.join(root, 'web'), path.join(outDir, 'public', 'app'));

console.log('✓ Server bundled successfully.');
