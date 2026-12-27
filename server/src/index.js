#!/usr/bin/env node
import express from 'express';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { securityHeaders } from './security.js';
import { api, db, userFromToken, signInHolds, deviceFromToken, accessibleDevice } from './api.js';
import { hub } from './hub.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);
app.use(securityHeaders);

app.get('/healthz', (req, res) => res.json({ ok: true, version: config.version }));
app.use('/api', api);

// Downloads (installers, APK, CLI) — always served as attachments.
app.use('/downloads', express.static(config.downloadsDir, {
  index: false, dotfiles: 'ignore',
  setHeaders: (res) => res.setHeader('Content-Disposition', 'attachment'),
}));

// The web / mobile (PWA) client.
app.use('/app', express.static(config.webDir, {
  setHeaders: (res, file) => {
    if (file.endsWith('sw.js')) res.setHeader('Service-Worker-Allowed', '/app/');
    if (/\.(html|js|webmanifest)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.get(/^\/app(\/.*)?$/, (req, res) => res.sendFile(path.join(config.webDir, 'index.html')));

// Public project website.
app.use('/', express.static(config.websiteDir, { extensions: ['html'] }));
app.use((req, res) => res.status(404).sendFile(path.join(config.websiteDir, '404.html'), (e) => e && res.end()));

hub.lookup = { userFromToken, signInHolds, deviceFromToken, accessibleDevice };
hub.trustProxy = app.get('trust proxy fn');

const server = config.tlsCert && config.tlsKey
  ? https.createServer({ cert: fs.readFileSync(config.tlsCert), key: fs.readFileSync(config.tlsKey) }, app)
  : http.createServer(app);
hub.attach(server);

server.listen(config.port, config.host, () => {
  const scheme = config.tlsCert ? 'https' : 'http';
  console.log(`\n  OrbitDesk server ${config.version}`);
  console.log(`  ▸ listening   ${scheme}://${config.host}:${config.port}`);
  console.log(`  ▸ public URL  ${config.publicUrl || '(not set — set ORBIT_PUBLIC_URL)'}`);
  console.log(`  ▸ data        ${config.dataDir}\n`);
  if (!config.tlsCert && !['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
    console.warn('  ⚠  Listening on a non-loopback address WITHOUT TLS. Put it behind HTTPS (Tailscale Funnel, Cloudflare Tunnel, Caddy).\n');
  }
  process.send?.({ t: 'listening', port: config.port });
});

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const force = setTimeout(() => { try { db.close(); } catch {} process.exit(0); }, 1500);
  force.unref();
  try { hub.ctl?.close(); } catch {}
  try { hub.relay?.close(); } catch {}
  server.close(() => {
    try { db.close(); } catch {}
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('message', (m) => {
  if (m === 'shutdown') shutdown();
  else if (m?.t === 'public-url') config.publicUrl = String(m.url || '').replace(/\/$/, '');
});
