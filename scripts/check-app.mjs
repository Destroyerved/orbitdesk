// Opens an installed OrbitDesk app, and checks that its window works and shows the right version.
//   node scripts/check-app.mjs host|client <program> [its arguments]
// It uses a data folder of its own. The host app also has to start its built-in server.
//
// Only for GitHub's machines: OrbitDesk Host changes what starts with the computer when it opens,
// which would get in the way of a copy that is installed on yours.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [kind, program, ...args] = process.argv.slice(2);
const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const DEBUG_PORT = 19222;
const SERVER_PORT = 17443;
const APPS = {
  host: { page: '/ui/settings.html', version: 'host.get().then((s) => s.version)' },
  client: { page: '/app/index.html', version: 'desktop.about().then((s) => s.version)' },
};
if (!process.env.CI) { console.error('This check is only for GitHub\'s machines. See the top of scripts/check-app.mjs.'); process.exit(1); }
if (!APPS[kind] || !program) { console.error('Use: node scripts/check-app.mjs host|client <program> [its arguments]'); process.exit(1); }

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'orbitdesk-check-'));
const app = spawn(program, [...args, `--user-data-dir=${data}`, `--remote-debugging-port=${DEBUG_PORT}`], { stdio: 'inherit' });
let ended = null;
app.on('error', (err) => { ended = err.message; });
app.on('exit', (code, signal) => { ended = `it closed by itself (${signal ?? code})`; });

/** Tries until it works, for up to a minute. */
async function until(what, attempt) {
  const end = Date.now() + 60000;
  let last;
  while (Date.now() < end) {
    if (ended) throw new Error(`${what}: ${ended}`);
    try { return await attempt(); } catch (err) { last = err; }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${what}: ${last.message}`);
}

/** Runs a line of code in the app's window. */
function inWindow(address, expression) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(address);
    const timer = setTimeout(() => { socket.close(); reject(new Error('the window did not answer')); }, 30000);
    socket.onerror = () => { clearTimeout(timer); reject(new Error('could not talk to the window')); };
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    socket.onmessage = ({ data: text }) => {
      const { id, result } = JSON.parse(text);
      if (id !== 1) return;
      clearTimeout(timer);
      socket.close();
      if (!result || result.exceptionDetails) reject(new Error(result?.exceptionDetails.exception?.description ?? 'the window gave an error'));
      else resolve(result.result.value);
    };
  });
}

let failed = null;
try {
  const window = await until('The window did not open', async () => {
    const pages = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
    const page = pages.find((p) => p.type === 'page' && new URL(p.url).pathname.endsWith(APPS[kind].page));
    if (!page) throw new Error('its page is not there');
    return page.webSocketDebuggerUrl;
  });
  const shown = await until('The window does not work', () => inWindow(window, APPS[kind].version));
  if (shown !== version) throw new Error(`The app says it is version ${shown}, not ${version}.`);
  console.log(`The window works, and says it is version ${shown}.`);

  if (kind === 'host') {
    await inWindow(window, `host.server('start', { port: ${SERVER_PORT} }).then(() => true)`);
    const res = await fetch(`http://127.0.0.1:${SERVER_PORT}/app/`);
    if (!res.ok || !(await res.text()).includes('OrbitDesk')) throw new Error(`The built-in server answered ${res.status} for the web app.`);
    console.log('The built-in server works, and has the web app.');
    await inWindow(window, `host.server('stop').then(() => true)`);
  }
} catch (err) { failed = err; }

if (failed) console.error(failed.message);
if (!ended) { // the next check uses the same ports
  const closed = new Promise((resolve) => app.once('exit', resolve));
  app.kill();
  await Promise.race([closed, new Promise((r) => setTimeout(r, 10000))]);
}
process.exit(failed ? 1 : 0);
