import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceIcon = path.join(root, 'web', 'assets', 'icon.jpg');

if (!fs.existsSync(sourceIcon)) {
  throw new Error(`Missing canonical source icon: ${sourceIcon}`);
}

const targets = [
  'host/assets',
  'client-desktop/assets',
  'web/assets',
  'website/assets',
];

for (const rel of targets) {
  fs.mkdirSync(path.join(root, rel), { recursive: true });
}

const pyScript = `
import os, sys
from PIL import Image

root = sys.argv[1]
src_path = sys.argv[2]
targets = sys.argv[3:]

img = Image.open(src_path).convert('RGBA')
icon_512 = img.resize((512, 512), Image.Resampling.LANCZOS)
icon_192 = img.resize((192, 192), Image.Resampling.LANCZOS)
tray_32 = img.resize((32, 32), Image.Resampling.LANCZOS)

for rel in targets:
    out_dir = os.path.join(root, rel)
    os.makedirs(out_dir, exist_ok=True)
    jpg_dst = os.path.join(out_dir, 'icon.jpg')
    if os.path.abspath(src_path) != os.path.abspath(jpg_dst):
        img.convert('RGB').save(jpg_dst, format='JPEG', quality=95)
    icon_512.save(os.path.join(out_dir, 'icon.png'), format='PNG')
    tray_32.save(os.path.join(out_dir, 'tray.png'), format='PNG')

web_assets = os.path.join(root, 'web', 'assets')
icon_192.save(os.path.join(web_assets, 'icon-192.png'), format='PNG')
icon_512.save(os.path.join(web_assets, 'icon-512.png'), format='PNG')

ico_sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
for rel in ('host/assets', 'client-desktop/assets'):
    ico_dst = os.path.join(root, rel, 'icon.ico')
    img.save(ico_dst, format='ICO', sizes=ico_sizes)
`;

const pyBin = process.platform === 'win32' ? 'python' : 'python3';
execFileSync(pyBin, ['-c', pyScript, root, sourceIcon, ...targets], { stdio: 'inherit' });

console.log('OrbitDesk icons generated (PNG, ICO, PWA sizes) and placed successfully.');
