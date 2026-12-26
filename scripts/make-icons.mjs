// Draws the OrbitDesk mark (an O standing on a desk) in every size the apps need.
// web/assets/icon.svg is the same drawing; keep the two in step.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const py = `
import os, sys
from PIL import Image, ImageDraw

root = sys.argv[1]
TAPE, INK = (255, 214, 10, 255), (23, 25, 27, 255)

def mark(size, bleed=False):
    k = max(4, 2048 // size)  # drawn large, then scaled down, for smooth edges
    s = size * k / 512
    img = Image.new('RGBA', (size * k, size * k), TAPE if bleed else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if not bleed:
        d.rounded_rectangle((0, 0, 512 * s - 1, 512 * s - 1), radius=76 * s, fill=TAPE)
    # On a phone the launcher crops the edges, so the drawing sits further in.
    z, o = (0.78, 512 * 0.11) if bleed else (1, 0)
    p = lambda v: (v * z + o) * s
    d.ellipse((p(114), p(74), p(398), p(358)), fill=INK)
    d.ellipse((p(174), p(134), p(338), p(298)), fill=TAPE)
    d.rounded_rectangle((p(82), p(346), p(430), p(406)), radius=8 * z * s, fill=INK)
    return img.resize((size, size), Image.Resampling.LANCZOS)

def save(img, *rel):
    path = os.path.join(root, *rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.save(path)

for app in ('host', 'client-desktop'):
    save(mark(512), app, 'assets', 'icon.png')
    save(mark(32), app, 'assets', 'tray.png')
    sizes = [16, 24, 32, 48, 64, 128, 256]
    big = mark(256)
    big.save(os.path.join(root, app, 'assets', 'icon.ico'), format='ICO',
             sizes=[(n, n) for n in sizes], append_images=[mark(n) for n in sizes[:-1]])
    for n in (16, 24, 32, 48, 64, 128, 256, 512):  # Linux wants one file per size
        save(mark(n), app, 'assets', 'icons', f'{n}x{n}.png')
save(mark(512), 'web', 'assets', 'icon.png')
save(mark(192), 'web', 'assets', 'icon-192.png')
save(mark(512), 'web', 'assets', 'icon-512.png')
save(mark(512, bleed=True), 'web', 'assets', 'icon-maskable.png')
save(mark(180, bleed=True), 'web', 'assets', 'apple-touch-icon.png')
`;

execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', py, root], { stdio: 'inherit' });
console.log('Icons written.');
