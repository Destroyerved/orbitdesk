// A small shell for the demo PCs: line editing, history, tab completion and the
// everyday commands, working on the PC's in-memory disk.
const utf8 = new TextEncoder();
const text = new TextDecoder();
const CYAN = '\x1b[96m', GREEN = '\x1b[92m', BLUE = '\x1b[94m', DIM = '\x1b[90m', RED = '\x1b[91m', OFF = '\x1b[0m';

export class DemoShell {
  constructor({ machine, files, shell = '', write, onExit }) {
    this.machine = machine;
    this.files = files;
    this.win = files.windows;
    this.cmdExe = /cmd/i.test(shell);
    this.out = (s) => write(utf8.encode(s.replace(/\r?\n/g, '\r\n')));
    this.onExit = onExit;
    this.cwd = files.home;
    this.line = '';
    this.pos = 0;
    this.history = [];
    this.hist = 0;
    this.job = null;      // timer of a running command
    this.stopped = false;
    this.out(`${CYAN}OrbitDesk demo shell${OFF} on ${machine.name}. This PC is simulated.\nType ${GREEN}help${OFF} to see what works.\n\n`);
    this.prompt();
  }

  prompt() {
    const { user } = this.machine;
    const host = this.machine.info.hostname;
    const cwd = !this.win && this.cwd.startsWith(this.files.home) ? '~' + this.cwd.slice(this.files.home.length) : this.cwd;
    this.promptText = this.win
      ? `${this.cmdExe ? '' : 'PS '}${cwd}> `
      : `${GREEN}${user}@${host}${OFF}:${BLUE}${cwd}${OFF}$ `;
    this.out(this.promptText);
  }

  redraw() {
    const back = this.line.length - this.pos;
    this.out(`\r\x1b[K${this.promptText}${this.line}${back ? `\x1b[${back}D` : ''}`);
  }

  input(bytes) {
    if (this.stopped) return;
    // Escape sequences arrive whole; everything else is handled per character.
    for (const k of text.decode(bytes).match(/\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Z]|[\s\S]/gu) || []) this.key(k);
  }

  key(k) {
    if (k === '\x03') {
      if (this.job) { clearInterval(this.job); this.job = null; }
      this.out('^C\n');
      this.line = ''; this.pos = 0;
      return this.prompt();
    }
    if (this.job) return;
    if (k === '\r' || k === '\n') {
      const line = this.line.trim();
      this.line = ''; this.pos = 0;
      this.out('\n');
      if (line) { this.history.push(line); this.run(line); } else this.prompt();
      this.hist = this.history.length;
      return;
    }
    if (k === '\x7f' || k === '\b') {
      if (!this.pos) return;
      this.line = this.line.slice(0, this.pos - 1) + this.line.slice(this.pos);
      this.pos--;
    } else if (k === '\x1b[3~') this.line = this.line.slice(0, this.pos) + this.line.slice(this.pos + 1);
    else if (/^\x1b[[O]A$/.test(k)) this.recall(-1);
    else if (/^\x1b[[O]B$/.test(k)) this.recall(1);
    else if (/^\x1b[[O]D$/.test(k)) this.pos = Math.max(0, this.pos - 1);
    else if (/^\x1b[[O]C$/.test(k)) this.pos = Math.min(this.line.length, this.pos + 1);
    else if (/^\x1b[[O]H$/.test(k) || k === '\x01') this.pos = 0;
    else if (/^\x1b[[O]F$/.test(k) || k === '\x05') this.pos = this.line.length;
    else if (k === '\x15') { this.line = this.line.slice(this.pos); this.pos = 0; }
    else if (k === '\x0c') { this.out('\x1b[2J\x1b[H'); }
    else if (k === '\t') this.complete();
    else if (k >= ' ' && !k.startsWith('\x1b')) {
      this.line = this.line.slice(0, this.pos) + k + this.line.slice(this.pos);
      this.pos += k.length;
    } else return;
    this.redraw();
  }

  recall(step) {
    this.hist = Math.min(this.history.length, Math.max(0, this.hist + step));
    this.line = this.history[this.hist] || '';
    this.pos = this.line.length;
  }

  complete() {
    const head = this.line.slice(0, this.pos);
    const word = /[^\s"]*$/.exec(head)[0];
    const cut = Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1;
    let names;
    if (cut === 0 && word.length === head.trimStart().length) names = Object.keys(commands).filter((c) => !commands[c].hidden);
    else {
      try { names = this.files.list(this.files.resolve(word.slice(0, cut) || '.', this.cwd)).map((f) => f.name + (f.isDir ? this.files.sep : '')); } catch { return; }
    }
    const typed = word.slice(cut).toLowerCase();
    const hits = names.filter((n) => n.toLowerCase().startsWith(typed));
    if (!hits.length) return;
    let common = hits[0];
    for (const h of hits) while (!h.toLowerCase().startsWith(common.toLowerCase())) common = common.slice(0, -1);
    if (hits.length > 1 && common.length === typed.length) { this.out(`\n${hits.join('  ')}\n`); return; }
    this.line = head.slice(0, head.length - typed.length) + common + this.line.slice(this.pos);
    this.pos = head.length - typed.length + common.length;
  }

  run(line) {
    // `command > file` and `command >> file` work for everything that prints at once.
    const redirect = /^(.*?)\s*(>>?)\s*("[^"]+"|\S+)\s*$/.exec(line);
    const words = ((redirect ? redirect[1] : line).match(/"[^"]*"|\S+/g) || []).map((w) => w.replace(/^"|"$/g, ''));
    const name = (words.shift() || '').toLowerCase();
    const cmd = commands[name];
    if (!cmd) {
      this.out(`${RED}${name}: command not found.${OFF} Type help to see what works in this demo.\n`);
      return this.prompt();
    }
    try {
      const result = cmd.run.call(this, words, line);
      if (this.stopped || this.job) return;
      if (redirect && typeof result === 'string') {
        const target = this.files.resolve(redirect[3].replace(/"/g, ''), this.cwd);
        const before = redirect[2] === '>>' && this.files.node(target) ? this.files.readText(target) : '';
        // eslint-disable-next-line no-control-regex
        this.files.write(target, before + result.replace(/\x1b\[[0-9;]*m/g, ''));
      } else if (result) this.out(result);
    } catch (e) {
      this.out(`${RED}${name}: ${e.message}${OFF}\n`);
    }
    this.prompt();
  }

  exit(code = 0) {
    if (this.stopped) return;
    this.kill();
    this.onExit(code);
  }
  kill() { this.stopped = true; clearInterval(this.job); }
}

const list = {
  help: 'List files',
  run(args) {
    const dir = this.files.resolve(args.find((a) => !/^[-/][a-z]+$/i.test(a)) || '.', this.cwd);
    return this.files.list(dir).map((f) => {
      const when = new Date(f.mtime).toLocaleString([], { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
      return `${DIM}${when}${OFF}  ${(f.isDir ? '<DIR>' : String(f.size)).padStart(9)}  ${f.isDir ? BLUE : ''}${f.name}${OFF}\n`;
    }).join('') || `${DIM}(empty)${OFF}\n`;
  },
};
const show = {
  help: 'Show a file',
  run(args) {
    if (!args.length) throw new Error('which file?');
    const t = this.files.readText(this.files.resolve(args[0], this.cwd));
    return t.endsWith('\n') ? t : t + '\n';
  },
};
const alias = (cmd) => ({ ...cmd, hidden: true });
const commands = {
  help: {
    help: 'This list',
    run() {
      return Object.entries(commands).filter(([, c]) => !c.hidden)
        .map(([n, c]) => `  ${GREEN}${n.padEnd(10)}${OFF}${c.help}\n`).join('')
        + `\n${DIM}Tab completes names, ↑ brings back earlier commands, and "echo hi > file.txt" writes a file.${OFF}\n`;
    },
  },
  ls: list,
  dir: alias(list),
  cd: {
    help: 'Change folder',
    run(args) {
      const p = this.files.resolve(args[0] || '~', this.cwd);
      const n = this.files.node(p);
      if (!n) throw new Error(`no such folder: ${p}`);
      if (!n.dir) throw new Error('not a folder');
      this.cwd = p;
    },
  },
  pwd: { help: 'Show the current folder', run() { return this.cwd + '\n'; } },
  cat: show,
  type: alias(show),
  echo: { help: 'Print text', run: (args) => args.join(' ') + '\n' },
  mkdir: { help: 'Create a folder', run(args) { if (!args[0]) throw new Error('which name?'); this.files.mkdir(this.files.resolve(args[0], this.cwd)); } },
  rm: {
    help: 'Delete a file or folder',
    run(args) {
      const p = args.find((a) => !a.startsWith('-'));
      if (!p) throw new Error('which file?');
      this.files.remove(this.files.resolve(p, this.cwd));
    },
  },
  mv: {
    help: 'Rename or move',
    run(args) {
      if (args.length < 2) throw new Error('needs two names');
      this.files.rename(this.files.resolve(args[0], this.cwd), this.files.resolve(args[1], this.cwd));
    },
  },
  sysinfo: {
    help: 'About this PC',
    run() {
      const i = this.machine.info;
      const gb = (n) => (n / 1024 ** 3).toFixed(1) + ' GB';
      const rows = [
        ['Name', this.machine.name], ['Host', i.hostname], ['System', i.os], ['Processor', `${i.cpuModel} (${i.cores} threads)`],
        ['CPU use', `${i.cpu}%`], ['Memory', `${gb(i.memTotal - i.memFree)} of ${gb(i.memTotal)}`],
        ['Up for', `${Math.floor(i.uptime / 86400)} days ${Math.floor((i.uptime % 86400) / 3600)} h`],
      ];
      return rows.map(([k, v]) => `  ${CYAN}${k.padEnd(11)}${OFF}${v}\n`).join('');
    },
  },
  ping: {
    help: 'Watch a running command (Ctrl+C stops it)',
    run(args) {
      const host = args[0] || 'relay.orbitdesk.demo';
      let n = 0;
      this.out(`Pinging ${host} (simulated)\n`);
      this.job = setInterval(() => {
        this.out(`Reply ${++n} from ${host}: time=${(8 + Math.random() * 9).toFixed(1)} ms\n`);
        if (n === 10) { clearInterval(this.job); this.job = null; this.prompt(); }
      }, 600);
    },
  },
  whoami: { help: 'Show the user', run() { return `${this.machine.user}\n`; } },
  hostname: { help: 'Show the PC name', run() { return `${this.machine.info.hostname}\n`; } },
  date: { help: 'Show the time', run: () => new Date().toString() + '\n' },
  clear: { help: 'Clear the screen', run() { this.out('\x1b[2J\x1b[H'); } },
  cls: { hidden: true, run() { this.out('\x1b[2J\x1b[H'); } },
  exit: { help: 'Close the shell', run() { this.exit(0); } },
};
