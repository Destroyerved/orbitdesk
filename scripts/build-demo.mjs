// Builds the live demo: a static site (landing page + web app) that needs no
// server. Usage: node scripts/build-demo.mjs [outDir]   (default: demo/dist)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(process.argv[2] || path.join(root, 'demo', 'dist'));
const app = path.join(out, 'app');

if (!fs.existsSync(path.join(root, 'web/vendor/xterm.mjs')) || !fs.existsSync(path.join(root, 'web/lib/protocol/index.js'))) {
  console.error('Run "npm run sync" first (or use "npm run build:demo").');
  process.exit(1);
}

/** Replace text that must exist, so a change in the pages can't silently break the demo. */
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (!s.includes(from)) throw new Error(`${path.relative(out, file)}: could not find ${JSON.stringify(from)}`);
    s = s.replaceAll(from, to);
  }
  fs.writeFileSync(file, s);
}

// The folder is emptied first, so only accept a new one or an earlier demo.
if (fs.existsSync(out) && fs.readdirSync(out).length && !fs.existsSync(path.join(out, 'app', 'demo', 'boot.js'))) {
  console.error(`${out} has other files in it. Pick an empty folder.`);
  process.exit(1);
}
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'website'), out, { recursive: true });
fs.cpSync(path.join(root, 'web'), app, { recursive: true });
fs.mkdirSync(path.join(app, 'demo'));
for (const f of fs.readdirSync(path.join(root, 'demo'))) {
  if (/\.(js|css)$/.test(f)) fs.copyFileSync(path.join(root, 'demo', f), path.join(app, 'demo', f));
}
for (const f of ['sw.js', 'manifest.webmanifest']) fs.rmSync(path.join(app, f)); // both assume a server at /app/

edit(path.join(app, 'index.html'), [
  ['<title>OrbitDesk — Self-Hosted Remote Access</title>', '<title>OrbitDesk — Live Demo</title>'],
  ['  <link rel="manifest" href="manifest.webmanifest">\n', ''],
  ['  <link rel="stylesheet" href="vendor/xterm.css">\n', '  <link rel="stylesheet" href="vendor/xterm.css">\n  <link rel="stylesheet" href="demo/demo.css">\n'],
  ['<body>\n', '<body>\n  <div id="demoBar"><strong>Live demo.</strong> These PCs are simulated in your browser, so click anything. <a href="../index.html">About OrbitDesk</a></div>\n'],
  ['<script type="module" src="app.js"></script>', '<script type="module" src="demo/boot.js"></script>'],
]);
// The site may be served from a sub-folder, so links have to be relative.
edit(path.join(out, 'index.html'), [
  ['<a href="/" class="logo-container">', '<a href="index.html" class="logo-container">'],
  ['<a href="/app" class="btn btn-primary">Launch Web App →</a>', '<a href="app/index.html" class="btn btn-primary">Try the live demo →</a>'],
  ['<a href="/app" class="btn btn-primary" style="padding: 14px 28px; font-size: 16px;">Open Web Dashboard</a>',
    '<a href="app/index.html" class="btn btn-primary" style="padding: 14px 28px; font-size: 16px;">Try the live demo</a>'],
  ['  <script src="site.js"></script>\n', ''], // lists downloads from the server's API
]);
for (const f of ['site.js', '404.html']) fs.rmSync(path.join(out, f));
fs.writeFileSync(path.join(out, '.nojekyll'), '');

console.log(`✓ Demo built in ${path.relative(process.cwd(), out) || '.'}`);
