// What both the commands and the full-screen app need: settings, connecting, and moving files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ControlSocket, connectToDevice, HostKeyChangedError, HostKeyUnknownError, fingerprint, CH, CHUNK_SIZE, downloadLink, newerVersion } from '@orbitdesk/protocol';

export { serverAddress } from '@orbitdesk/protocol';
import { fileKeyStore } from '@orbitdesk/protocol/node';

const FOLDER = path.join(os.homedir(), '.orbitdesk');
const CONFIG = path.join(FOLDER, 'config.json');
const knownKeys = fileKeyStore(path.join(FOLDER, 'known_hosts.json'));
const FULL_ACCESS = path.join(FOLDER, 'full_access.json');

/** On signing out: the secrets of PCs that let this device in without asking. */
export const forgetFullAccess = () => fs.rmSync(FULL_ACCESS, { force: true });
export const DEFAULT_SERVER = 'http://127.0.0.1:7443';
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return { server: DEFAULT_SERVER, token: null }; }
}

export function saveConfig(cfg) {
  fs.mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), { mode: 0o600 });
}

const LAST_CHECK = path.join(FOLDER, 'update.json');
/** Installs the newest version over this one. */
export const UPDATE_COMMAND = `npm install -g ${downloadLink('orbitdesk-cli.tgz')}`;

/**
 * The newer version there is, or null. GitHub is asked once a day at most.
 * @param {boolean} [now]  the person wants to know, so ask in any case and say when that fails
 */
export async function checkForUpdate(now = false) {
  if (!now && process.env.ORBIT_NO_UPDATE_CHECK) return null;
  return newerVersion(VERSION, {
    load: () => JSON.parse(fs.readFileSync(LAST_CHECK, 'utf8')),
    save: (last) => { fs.mkdirSync(FOLDER, { recursive: true, mode: 0o700 }); fs.writeFileSync(LAST_CHECK, JSON.stringify(last)); },
  }, { now });
}

/**
 * Finds the server at an address, before anyone types a password for it. On this computer both
 * http and https are tried, because people mix them up and that traffic never leaves it.
 * @returns {Promise<string>} the address that works
 */
export async function findServer(address) {
  const local = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/i.test(address);
  const other = /^https:/i.test(address) ? address.replace(/^https/i, 'http') : address.replace(/^http/i, 'https');
  let answered = false;
  for (const server of local ? [address, other] : [address]) {
    try {
      const res = await fetch(`${server}/healthz`, { signal: AbortSignal.timeout(15000) });
      answered = true;
      if ((await res.json()).ok) return server;
    } catch { /* not this one */ }
  }
  if (answered) throw new Error(`${address} answers, but it is not an OrbitDesk server.`);
  throw new Error(local
    ? `No OrbitDesk server is running on this computer at ${address}. Is OrbitDesk Host open?`
    : `Nothing answers at ${address}. Check the address, and that the PC there is on.`);
}

/** Names come from other computers. Control characters in them could take over the terminal. */
export const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

/** Someone compares a computer's key before the first connection. `askKey` is missing when nobody can be asked. */
async function compareKey(device, key, askKey) {
  const shown = await fingerprint(key);
  if (!askKey) {
    throw new Error(`This is the first connection to ${clean(device.name)} from here. Its security code is\n  ${shown}\n`
      + 'Compare it with the one in OrbitDesk Host on that computer, under This PC. If it is the same, run the command again with --accept-new-key.');
  }
  if (!await askKey(shown)) throw new Error('Not connected.');
}

/**
 * Connects to a computer.
 * @param {{ server:string, token:string, device:{id:string,name:string}, purpose:string, askPin:(reason:string)=>Promise<string|null>, askKey?:(key:string)=>Promise<boolean>, pin?:string, acceptNewKey?:boolean, onState?:(s:string)=>void }} o
 */
export async function connect({ server, token, device, purpose, askPin, askKey, pin, acceptNewKey, onState }) {
  const control = new ControlSocket(server, token, { WS: globalThis.WebSocket });
  const open = (accept) => connectToDevice({
    server, control, deviceId: device.id, purpose, pin, acceptNewKey: accept, checkNewKey: true, askPin, onState,
    keyStore: knownKeys,
    passStore: fileKeyStore(FULL_ACCESS),
    WS: globalThis.WebSocket,
    client: { name: 'orbit', platform: process.platform, kind: 'cli' },
  });
  try {
    await control.ready();
    const mux = await open(acceptNewKey).catch(async (err) => {
      if (!(err instanceof HostKeyUnknownError)) throw err;
      await compareKey(device, err.presented, askKey);
      return open(err.presented);
    });
    const close = () => { try { mux.close(); } catch { /* already closed */ } control.close(); };
    return { control, mux, close };
  } catch (err) {
    control.close();
    if (err instanceof HostKeyChangedError) {
      throw new Error(`${clean(device.name)} has a different security code than last time.\n`
        + `  Before: ${await fingerprint(err.pinned)}\n  Now:    ${await fingerprint(err.presented)}\n`
        + 'If OrbitDesk was reinstalled there, run the command again with --accept-new-key. If not, someone may be posing as that computer.');
    }
    throw err;
  }
}

const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

/**
 * "Studio PC", studio-pc and orbit-studio-pc are the same computer: SSH host names
 * can't contain spaces, and ~/.ssh/config uses the orbit- prefix.
 */
export function findDevice(devices, name) {
  const wanted = slug(name);
  const matches = [
    devices.filter((d) => d.id === name || d.name.toLowerCase() === name.toLowerCase()),
    devices.filter((d) => slug(d.name) === wanted),
    devices.filter((d) => `orbit-${slug(d.name)}` === wanted),
  ].find((m) => m.length) || [];
  if (matches.length === 1) return matches[0];
  throw new Error(matches.length ? `Several computers are called "${name}". Use the id from: orbit devices --json` : `No computer is called "${name}". See their names with: orbit devices`);
}

/** 3389, 8080:3389 or 8080:192.168.1.5:3389, as in `ssh -L`. A port alone is on the computer itself. */
export function parseTunnelTarget(spec) {
  if (!spec) return { localPort: 0, remoteTarget: '127.0.0.1:22' };
  const parts = spec.split(':');
  const port = (s) => /^\d+$/.test(s);
  if (parts.length === 1 && port(parts[0])) return { localPort: 0, remoteTarget: `127.0.0.1:${parts[0]}` };
  if (parts.length === 2 && port(parts[0]) && port(parts[1])) return { localPort: Number(parts[0]), remoteTarget: `127.0.0.1:${parts[1]}` };
  if (parts.length >= 3) return { localPort: Number(parts[0]) || 0, remoteTarget: parts.slice(1).join(':') };
  return { localPort: 0, remoteTarget: spec };
}

export function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const i = Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${parseFloat((bytes / 1024 ** i).toFixed(1))} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`;
}

/** @param {(bytes:number)=>void} [onProgress] */
export async function download(mux, remotePath, localPath, onProgress = () => {}) {
  const sid = mux.nextStreamId();
  const out = fs.createWriteStream(localPath);
  let got = 0;
  let cleanup = () => {};
  try {
    await new Promise((resolve, reject) => {
      const onBin = (id, chunk) => { if (id === sid) { out.write(Buffer.from(chunk)); onProgress(got += chunk.length); } };
      const onJson = (m) => {
        if (m.sid !== sid) return;
        if (m.t === 'download:end') resolve();
        else if (m.t === 'download:error') reject(new Error(m.error || 'The download failed.'));
      };
      const onClose = () => reject(new Error('The connection closed during the download.'));
      cleanup = () => { mux.off(`bin:${CH.FILES}`, onBin); mux.off(`json:${CH.FILES}`, onJson); mux.off('close', onClose); };
      mux.on(`bin:${CH.FILES}`, onBin);
      mux.on(`json:${CH.FILES}`, onJson);
      mux.on('close', onClose);
      out.on('error', reject);
      mux.request(CH.FILES, { t: 'download:start', sid, path: remotePath }).catch(reject);
    });
    await new Promise((resolve, reject) => { out.on('error', reject); out.end(resolve); });
  } catch (err) {
    out.destroy();
    throw err;
  } finally { cleanup(); }
}

/** @param {(bytes:number)=>void} [onProgress] */
export async function upload(mux, localPath, remotePath, onProgress = () => {}) {
  const file = await fs.promises.open(localPath); // before anything is created on the other side
  const sid = mux.nextStreamId();
  await mux.request(CH.FILES, { t: 'upload:start', sid, path: remotePath });
  let sent = 0;
  for await (const chunk of file.createReadStream({ highWaterMark: CHUNK_SIZE })) {
    mux.sendBin(CH.FILES, sid, chunk);
    onProgress(sent += chunk.length);
    await mux.drain();
  }
  await mux.request(CH.FILES, { t: 'upload:end', sid });
}

/**
 * Starts the ssh program, which reaches the computer through `orbit tunnel --stdio`. That one can't ask
 * anything, so the key is compared here. The password goes along in the environment, because other
 * programs can read a command line.
 */
export async function startSsh({ server, device, user, pin, acceptNewKey, askKey }) {
  if (!acceptNewKey && !knownKeys.get(device.id)) {
    await compareKey(device, device.pubkey, askKey);
    knownKeys.set(device.id, device.pubkey);
  }
  const orbit = path.join(import.meta.dirname, '..', 'bin', 'orbit.js');
  const extra = [`--server=${server}`, ...(acceptNewKey ? ['--accept-new-key'] : [])];
  return spawn('ssh', [
    '-o', `ProxyCommand="${process.execPath}" "${orbit}" tunnel "${device.id}" 127.0.0.1:22 --stdio ${extra.map((x) => `"${x}"`).join(' ')}`, `${user}@orbit`,
  ], { stdio: 'inherit', env: { ...process.env, ...(pin && { ORBIT_PIN: pin }) } });
}
