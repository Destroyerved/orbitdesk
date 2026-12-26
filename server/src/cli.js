#!/usr/bin/env node
// Maintenance commands:  node src/cli.js invite [--admin] | reset-2fa <email> | set-registration <open|invite|closed>
import { q, setSetting } from './db.js';
import { sha256, shortCode } from './security.js';

const [cmd, ...args] = process.argv.slice(2);

if (cmd === 'invite') {
  const code = shortCode(8);
  const role = args.includes('--admin') ? 'admin' : 'user';
  q('INSERT INTO invites(code_hash,role,note,created_at,expires_at) VALUES(?,?,?,?,?)')
    .run(sha256(code), role, 'cli', Date.now(), Date.now() + 7 * 864e5);
  console.log(`Invite code (${role}, valid 7 days): ${code}`);
} else if (cmd === 'reset-2fa' && args[0]) {
  const r = q('UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE email=?').run(args[0]);
  console.log(r.changes ? `Two-step sign-in is off for ${args[0]}` : 'Nobody here has that email');
} else if (cmd === 'set-registration' && ['open', 'invite', 'closed'].includes(args[0])) {
  setSetting('registration', args[0]);
  console.log('Who can create an account:', args[0]);
} else {
  console.log('Usage: node src/cli.js invite [--admin] | reset-2fa <email> | set-registration <open|invite|closed>');
}
