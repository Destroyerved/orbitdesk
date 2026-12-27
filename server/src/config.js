import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const repoRoot = path.resolve(serverRoot, '..');

const env = process.env;
const firstExisting = (...dirs) => {
  const list = dirs.filter(Boolean);
  return list.find((d) => fs.existsSync(d)) || list[list.length - 1];
};

export const config = {
  version: '1.6.0',
  port: Number(env.ORBIT_PORT || 7443),
  host: env.ORBIT_HOST || '127.0.0.1',
  publicUrl: (env.ORBIT_PUBLIC_URL || '').replace(/\/$/, ''),
  dataDir: path.resolve(env.ORBIT_DATA || path.join(serverRoot, 'data')),
  // Only trust X-Forwarded-For from these proxies (Tailscale Funnel / cloudflared / nginx on this box).
  trustProxy: env.ORBIT_TRUST_PROXY || 'loopback',
  tlsCert: env.ORBIT_TLS_CERT || '',
  tlsKey: env.ORBIT_TLS_KEY || '',
  webDir: firstExisting(env.ORBIT_WEB_DIR, path.join(serverRoot, 'public', 'app'), path.join(repoRoot, 'web')),
  websiteDir: firstExisting(env.ORBIT_WEBSITE_DIR, path.join(serverRoot, 'public', 'site'), path.join(repoRoot, 'website')),
  sessionTtlDays: Number(env.ORBIT_SESSION_DAYS || 30),
  relayIdleTimeoutMs: 1000 * 60 * 60 * 12,
  maxRelayMessage: 2 * 1024 * 1024,
};

config.downloadsDir = path.resolve(env.ORBIT_DOWNLOADS || path.join(config.dataDir, 'downloads'));
fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(config.downloadsDir, { recursive: true });
