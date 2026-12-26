// What the full-screen app looks like for a given state. No side effects, so it can be tested.
import { box, cut, logo, pad, tail, width, wrapText } from './terminal.js';
import { clean, formatBytes, VERSION } from './session.js';

/** @returns {{ name:string, args:string, text:string }[]} */
export const COMMANDS = {
  home: [
    { name: 'shell', args: '[computer]', text: 'Open a shell on it' },
    { name: 'files', args: '[computer]', text: 'Browse, download and upload files' },
    { name: 'ssh', args: '[computer] [user]', text: 'Start an SSH session through OrbitDesk' },
    { name: 'tunnel', args: '[computer] <port>', text: 'Bring one of its ports to this device' },
    { name: 'close', args: '[number]', text: 'Close a tunnel' },
    { name: 'refresh', args: '', text: 'Look again which computers are online' },
    { name: 'logout', args: '', text: 'Sign out on this device' },
    { name: 'update', args: '', text: 'Get the newest version of this command' },
    { name: 'help', args: '', text: 'How this works' },
    { name: 'quit', args: '', text: 'Leave OrbitDesk' },
  ],
  files: [
    { name: 'upload', args: '<file on this device>', text: 'Copy a file into this folder' },
    { name: 'folder', args: '<name>', text: 'Make a folder here' },
    { name: 'delete', args: '', text: 'Delete the selected item' },
    { name: 'go', args: '<path>', text: 'Open another folder' },
    { name: 'back', args: '', text: 'Return to your computers' },
  ],
};

export const matching = (s) => (/^\/\S*$/.test(s.input) ? COMMANDS[s.files ? 'files' : 'home'].filter((c) => c.name.startsWith(s.input.slice(1).toLowerCase())) : []);
/** What to look for in the list. An answer to a question, such as a password, is never that. */
const search = (s) => (s.ask || s.input.startsWith('/') ? '' : s.input.trim().toLowerCase());
export const visibleDevices = (s) => {
  const q = search(s);
  return s.devices.filter((d) => !q || d.name.toLowerCase().includes(q));
};
export const visibleFiles = (s) => {
  const q = search(s);
  return s.files.items.filter((f) => !q || (f.name !== '..' && f.name.toLowerCase().includes(q)));
};

function ago(ts) {
  if (!ts) return 'never online';
  const min = Math.round((Date.now() - ts) / 60e3);
  const n = min < 60 ? [min, 'minute'] : min < 48 * 60 ? [Math.round(min / 60), 'hour'] : [Math.round(min / 1440), 'day'];
  return n[0] < 1 ? 'last seen just now' : `last seen ${n[0]} ${n[1]}${n[0] === 1 ? '' : 's'} ago`;
}

/** The part of a list that fits, kept around the selected row. */
function windowed(items, index, room, st) {
  if (items.length <= room) return items;
  const start = Math.min(Math.max(0, index - Math.floor((room - 2) / 2)), items.length - (room - 2));
  const rest = items.length - start - (room - 2);
  return [start ? st.dim(`    ${start} more above`) : '', ...items.slice(start, start + room - 2), rest ? st.dim(`    ${rest} more below`) : ''];
}

const pointer = (on, st) => (on ? st.bold('  › ') : '    ');

function header(s, st, cols, rows) {
  const who = s.user ? `${clean(s.user.email)} · ${s.server.replace(/^https?:\/\//, '')}` : 'Your own computers, from this terminal.';
  const news = s.update ? `Version ${s.update} is out. Type /update to get it.` : '';
  if (rows < 24 || cols < 56) return [`  ${st.tape('OrbitDesk')} ${st.dim(cut(who, cols - 16))}`, ...(news ? [`  ${cut(news, cols - 4)}`] : []), ''];
  const text = ['', st.bold('OrbitDesk') + st.dim(` ${VERSION}`), 'Your own computers, from this terminal.', st.bold(cut(news, cols - 22)), ...(s.user ? [st.dim(cut(who, cols - 22))] : [])];
  return ['', ...logo(st).map((l, i) => `  ${l}  ${text[i] ?? ''}`), ''];
}

function computers(s, st, cols, room) {
  const list = visibleDevices(s);
  if (!s.devices.length) {
    return s.loaded ? ['  No computers yet.', ...wrapText('Install OrbitDesk Host on the computer you want to reach. In the web app, press Add a computer for the code it asks for.', cols - 4).map((l) => `  ${st.dim(l)}`)] : [st.dim('  Looking for your computers…')];
  }
  if (!list.length) return [st.dim(cut(`  No computer has "${s.input.trim()}" in its name.`, cols - 1))];
  const nameWidth = Math.min(28, cols - 20, Math.max(...list.map((d) => width(clean(d.name)))));
  return windowed(list.map((d, i) => {
    const name = cut(clean(d.name), nameWidth);
    // Tape on the chosen one only: labels right under each other run into one yellow block.
    const label = i === s.index ? pad(st.tape(name), nameWidth + 2) : ` ${pad(d.online ? st.bold(name) : name, nameWidth)} `;
    const detail = d.online ? [d.info?.os || d.platform, d.info?.hostname].filter(Boolean).map(clean).join(' · ') : ago(d.lastSeen);
    const left = `${pointer(i === s.index, st)}${label}  ${d.online ? `${st.good('●')} online ` : st.dim('○ offline')}  `;
    return left + st.dim(cut(detail, cols - width(left) - 2));
  }), s.index, room, st);
}

function menu(s, st, cols, room) {
  const size = Math.max(...s.menu.items.map((m) => width(m.label)));
  return [
    `  ${st.tape(cut(clean(s.menu.title), cols - 6))}`, '',
    ...windowed(s.menu.items.map((m, i) => `${pointer(i === s.menu.index, st)}${i === s.menu.index ? st.bold(pad(m.label, size)) : pad(m.label, size)}   ${st.dim(cut(m.text, cols - size - 10))}`), s.menu.index, room - 2, st),
  ];
}

function files(s, st, cols, room) {
  const f = s.files;
  const list = visibleFiles(s);
  const name = cut(clean(f.device.name), Math.min(28, Math.floor(cols / 3)));
  return [
    `  ${st.tape(name)}  ${cut(clean(f.path), cols - width(name) - 8)}`, '',
    ...(list.length ? windowed(list.map((it, i) => {
      const size = it.isDir ? '' : formatBytes(it.size);
      const name = cut(clean(it.name) + (it.isDir && it.name !== '..' ? '/' : ''), cols - 20);
      return `${pointer(i === f.index, st)}${pad(i === f.index ? st.bold(name) : name, Math.min(48, cols - 18))}  ${st.dim(size)}`;
    }), f.index, room - 2, st) : [st.dim('    Nothing here.')]),
  ];
}

const HELP = [
  'Type part of a computer\'s name to find it, choose with the arrow keys, and press Enter.',
  'Type / to see the commands. "/shell studio" opens a shell on Studio PC straight away.',
  'In a shell, press Ctrl+] to come back here. Tunnels stay open until you close them or quit.',
  'The same things work without this screen, for scripts: orbit help',
];

/** @returns {{ lines:string[], cursor:[number,number]|null }} */
export function view(s, st, { cols, rows }) {
  const w = Math.min(cols, 110);
  const top = header(s, st, w, rows);

  // Below the list: tunnels, what is going on, the box, and hints or matching commands.
  const below = [];
  if (s.tunnels.length && !s.files) {
    below.push('', st.bold('  Tunnels'), ...s.tunnels.map((t, i) => `    ${i + 1}  ${st.underline(`127.0.0.1:${t.port}`)} ${st.dim(cut(`goes to ${t.target} on ${clean(t.device.name)}`, w - 26))}`));
  }
  below.push('');
  if (s.busy) below.push(`  ${'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[s.tick % 10]} ${cut(s.busy, w - 24)} ${st.dim('Esc to stop')}`, '');
  else if (s.note) below.push(...wrapText(s.note.text, w - 6).map((l, i) => `  ${i ? ' ' : s.note.bad ? st.bad('!') : st.good('✓')} ${l}`), '');

  const secret = s.ask?.hidden;
  const typed = secret ? '•'.repeat([...s.input].length) : s.input;
  const shown = tail(typed, w - 8);
  const placeholder = s.ask ? s.ask.placeholder || '' : s.files ? 'Find a file, or / for commands' : 'Find a computer, or / for commands';
  const boxAt = below.length + 1;
  below.push(...box(st, w, s.ask ? s.ask.label : '', [`${st.bold('›')} ${shown || st.dim(cut(placeholder, w - 8))}`]));

  const found = s.ask ? [] : matching(s);
  if (found.length) {
    const size = Math.max(...found.map((c) => width(`/${c.name} ${c.args}`)));
    below.push(...found.map((c, i) => { const t = pad(`/${c.name} ${c.args}`, size); return `  ${i === s.pick ? st.bold(`› ${t}`) : `  ${t}`}   ${st.dim(cut(c.text, w - size - 9))}`; }));
  } else {
    const hint = s.ask ? s.ask.hint || 'Enter to continue · Esc to cancel'
      : s.files ? 'Enter opens a folder or downloads a file · ← goes up · Esc leaves'
        : s.menu ? '↑↓ choose · Enter open · Esc back'
          : '↑↓ choose · Enter open · / commands · Ctrl+C quit';
    below.push(...wrapText(hint, w - 4).map((l) => `  ${st.dim(l)}`));
  }

  const room = Math.max(3, rows - top.length - below.length - 1);
  const list = s.help ? HELP.flatMap((p) => [...wrapText(p, w - 6).map((l) => `  ${l}`), ''])
    : s.signingIn ? s.signingIn.map((l) => `  ${l}`)
      : s.menu ? menu(s, st, w, room) : s.files ? files(s, st, w, room) : computers(s, st, w, room);
  let lines = [...top, ...list.slice(0, Math.max(room, 1)), ...below];
  const drop = Math.max(0, lines.length - rows); // a very small window: the box matters most
  lines = lines.slice(drop);
  const row = top.length + Math.min(list.length, Math.max(room, 1)) + boxAt - drop;
  return { lines, cursor: s.busy ? null : [row, 4 + width(shown)] };
}
