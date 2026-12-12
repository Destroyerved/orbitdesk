// Copies shared code into the places that load it without a bundler:
//   packages/protocol/src  -> web/lib/protocol, host/engine/protocol
//   xterm (node_modules)   -> web/vendor
//   web/                   -> client-desktop/app, mobile/www
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = (...p) => path.join(root, ...p);

function copyDir(src, dst, filter = () => true) {
  if (!fs.existsSync(src)) return;
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (!filter(s, e)) continue;
    if (e.isDirectory()) copyDir(s, d, filter);
    else fs.copyFileSync(s, d);
  }
}

function copyFile(src, dst) {
  if (!fs.existsSync(src)) { console.warn('  (missing)', path.relative(root, src)); return; }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

const browserOnly = (s, e) => !(e.isDirectory() && e.name === 'node');
copyDir(r('packages/protocol/src'), r('web/lib/protocol'), browserOnly);
copyDir(r('packages/protocol/src'), r('host/engine/protocol'), browserOnly);

const nm = r('node_modules');
copyFile(path.join(nm, '@xterm/xterm/lib/xterm.mjs'), r('web/vendor/xterm.mjs'));
copyFile(path.join(nm, '@xterm/xterm/css/xterm.css'), r('web/vendor/xterm.css'));
copyFile(path.join(nm, '@xterm/addon-fit/lib/addon-fit.mjs'), r('web/vendor/addon-fit.mjs'));

if (fs.existsSync(r('web/index.html'))) {
  copyDir(r('web'), r('client-desktop/app'));
  if (fs.existsSync(r('mobile'))) {
    copyDir(r('web'), r('mobile/www'));
  }
}
console.log('orbitdesk: synced protocol + web assets');
