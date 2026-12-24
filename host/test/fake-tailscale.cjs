// Stands in for tailscale.exe in tests. It prints what the real one prints
// (cmd/tailscale/cli in tailscale/tailscale) and keeps its state in a JSON file.
// What the person does in the browser arrives in a second file that only the test writes.
const fs = require('node:fs');
const [, , file, ...args] = process.argv;
const read = (f) => { for (;;) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* being replaced */ } } };
const load = () => ({ ...read(file), ...read(`${file}.person`) });
const save = (s) => fs.writeFileSync(file, JSON.stringify(s));
const s = load();
s.calls.push(args.join(' '));
save(s);
const until = (ready, then) => { const t = setInterval(() => { const now = load(); if (ready(now)) { clearInterval(t); then(now); } }, 15); };
const HOST = 'studio.tail1234.ts.net';
const cmd = args[0];

if (cmd === 'status') {
  console.log(JSON.stringify({ BackendState: s.running ? 'Running' : 'NeedsLogin', Self: { DNSName: s.running ? `${HOST}.` : '', KeyExpiry: '2027-06-22T10:00:00Z' } }));
} else if (cmd === 'up') {
  if (!s.running) {
    process.stderr.write('\nTo authenticate, visit:\n\n\thttps://login.tailscale.com/a/abc123\n\n');
    until((n) => n.signedIn, (n) => { save({ ...n, running: true }); process.stderr.write('Success.\n'); });
  }
} else if (cmd === 'serve' && args[1] === 'status') {
  console.log(JSON.stringify(s.serve));
} else if (cmd === 'serve' || cmd === 'funnel') {
  const port = /--(?:https|tcp)=(\d+)/.exec(args.join(' '))[1];
  const target = args.at(-1);
  const apply = (n) => {
    if (target === 'off') { delete n.serve.TCP[port]; delete n.serve.AllowFunnel[`${HOST}:${port}`]; delete n.serve.Web[`${HOST}:${port}`]; }
    else if (cmd === 'serve') n.serve.TCP[port] = { TCPForward: target.replace('tcp://', '') };
    else {
      n.serve.TCP[port] = { HTTPS: true };
      n.serve.Web[`${HOST}:${port}`] = { Handlers: { '/': { Proxy: target } } };
      n.serve.AllowFunnel[`${HOST}:${port}`] = true;
    }
    save(n);
  };
  if (cmd === 'funnel' && target !== 'off' && s.policy) { console.error('Funnel not available; see https://tailscale.com/s/no-funnel.\n'); process.exit(1); }
  else if (cmd === 'funnel' && target !== 'off' && !s.funnelAllowed) {
    process.stdout.write('\nFunnel is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/funnel?node=n1\n\n');
    if (s.funnelWaits) until((n) => n.funnelAllowed, apply); // otherwise it quits with code 0, having changed nothing
  } else apply(s);
}
