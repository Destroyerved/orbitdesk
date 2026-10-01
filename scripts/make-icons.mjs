import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const generatedIcon = 'C:/Users/vedan/.gemini/antigravity-ide/brain/5d12fedd-44d9-4357-a9ea-e4558a806f3c/orbitdesk_logo_1790882143948.jpg';

const targets = [
  'host/assets',
  'client-desktop/assets',
  'web/assets',
  'website/assets',
];

for (const rel of targets) {
  const dir = path.join(root, rel);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(generatedIcon)) {
    fs.copyFileSync(generatedIcon, path.join(dir, 'icon.png'));
    fs.copyFileSync(generatedIcon, path.join(dir, 'icon.jpg'));
    fs.copyFileSync(generatedIcon, path.join(dir, 'tray.png'));
  }
}

console.log('OrbitDesk icons generated and placed successfully.');
