import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const downloadsDir = path.join(root, 'server', 'data', 'downloads');
fs.mkdirSync(downloadsDir, { recursive: true });

console.log(`Publishing release downloads to ${downloadsDir}…`);

const sources = [
  path.join(root, 'host', 'dist'),
  path.join(root, 'client-desktop', 'dist'),
];

let copied = 0;
for (const srcDir of sources) {
  if (!fs.existsSync(srcDir)) continue;
  for (const file of fs.readdirSync(srcDir)) {
    if (file.endsWith('.exe') || file.endsWith('.msi') || file.endsWith('.dmg') || file.endsWith('.deb') || file.endsWith('.AppImage') || file.endsWith('.apk')) {
      const src = path.join(srcDir, file);
      const dst = path.join(downloadsDir, file);
      fs.copyFileSync(src, dst);
      console.log(`  ▸ published ${file}`);
      copied++;
    }
  }
}

console.log(`✓ Published ${copied} downloads to ${downloadsDir}`);
