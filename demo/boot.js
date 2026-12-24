// Entry point of the demo page: puts the pretend server in place of the network,
// signs the visitor in, then starts the unmodified web app.
import { createDemoServer } from './server.js';
import { serveDemoSession } from './host.js';
import { DemoDesktop } from './desktop.js';
import { machines } from './machines.js';

// Some embedded pages have no storage; the web app expects it.
try { localStorage.setItem('orbit_probe', '1'); localStorage.removeItem('orbit_probe'); } catch {
  const mem = new Map();
  Object.defineProperty(window, 'localStorage', { value: {
    getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k),
  } });
}

const DOWN_FOR = 8000;
let server;

function prepare(m) {
  if (!m.files) return m;
  let desktops = null;
  const live = new Set();
  const device = () => server.devices.get(m.id);
  const machine = {
    ...m,
    // Drawn only once someone looks at them.
    desktops: () => (desktops ??= Array.from({ length: m.displays }, (_, i) => new DemoDesktop({
      display: i, name: m.info.hostname, colors: i ? [...m.colors].reverse() : m.colors,
      files: m.files, notes: m.notes, info: () => device()?.info || m.info,
    }))),
  };
  const onPower = (action) => {
    if (action === 'lock') { for (const d of machine.desktops()) { d.state = 'locked'; d.dirty = true; } return; }
    const label = { restart: 'Restarting…', sleep: 'Going to sleep…', shutdown: 'Shutting down…' }[action];
    for (const d of machine.desktops()) { d.state = label; d.dirty = true; }
    setTimeout(() => {
      for (const s of [...live]) s.close(`${m.name} went offline`);
      server.setOnline(m.id, false);
      for (const d of desktops) d.stop();
      desktops = null;
      setTimeout(() => server.setOnline(m.id, true), DOWN_FOR);
    }, 1800);
  };
  machine.serve = (s) => {
    const session = serveDemoSession(machine, { ...s, onPower });
    live.add(session);
    s.pipe.on('close', () => live.delete(session));
  };
  return machine;
}

server = await createDemoServer({ machines: machines.map(prepare) });

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = String(input?.url || input);
  const m = /\/api(\/[^?#]*)/.exec(url);
  if (!m) return realFetch(input, init);
  const { status, data } = await server.handle(init.method || 'GET', m[1], init.body ? JSON.parse(init.body) : undefined);
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
};
window.WebSocket = server.DemoSocket;
if (navigator.serviceWorker) navigator.serviceWorker.register = async () => {}; // there is no server to cache

// The demo PCs get new identity keys on every visit, so last visit's pins don't apply.
localStorage.removeItem('orbit_known_hosts');
localStorage.removeItem('orbit_server');
let signedOut = false;
try { signedOut = !!sessionStorage.getItem('orbit_demo_seen') && !localStorage.getItem('orbit_token'); sessionStorage.setItem('orbit_demo_seen', '1'); } catch {}
if (!signedOut) localStorage.setItem('orbit_token', server.token);
else {
  document.getElementById('authEmailInput').value = 'you@orbitdesk.demo';
  document.getElementById('authPasswordInput').value = 'any password works';
}

await import('../app.js');
