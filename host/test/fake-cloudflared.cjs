// Stands in for cloudflared: behaves as the file given as its first argument says.
const fs = require('node:fs');
const [file, ...args] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
s.runs = [...(s.runs || []), args.join(' ')];
fs.writeFileSync(file, JSON.stringify(s));
const log = (line) => process.stderr.write(line);
if (s.fail || s.runs.length <= s.failFirst) {
  log(`2026-12-26T08:00:00Z ERR ${s.fail || 'offline'}\n`);
  process.exit(1);
}
const url = `https://test-number-${s.runs.length}.trycloudflare.com`;
log('2026-12-26T08:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...\n');
log(`2026-12-26T08:00:01Z INF |  ${url.slice(0, 20)}`); // arrives in two pieces
setTimeout(() => log(`${url.slice(20)}  |\n`), 20);
if (!s.onlyHttp2 || args.includes('http2')) setTimeout(() => log('2026-12-26T08:00:02Z INF Registered tunnel connection connIndex=0\n'), 60);
if (s.dieAfter && s.runs.length === 1) setTimeout(() => process.exit(1), s.dieAfter);
setInterval(() => {}, 1000);
