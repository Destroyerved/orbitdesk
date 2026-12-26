// Moves the mouse and types. The work is done by a small helper program: PowerShell with
// SendInput on Windows, Python with XTEST on Linux. Input arrives from remote sessions as
// display-relative normalized coordinates and physical key codes.
const { spawn } = require('node:child_process');
const path = require('node:path');

const HELPERS = {
  win32: { file: 'input-helper.ps1', keys: require('./keymap'), command: (script) => ['powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script]] },
  linux: { file: 'input-helper.py', keys: require('./keymap-linux'), command: (script) => ['python3', ['-u', script]] },
};

class InputInjector {
  /** @param {{ env?: NodeJS.ProcessEnv, onProblem?: (text:string)=>void }} [o] */
  constructor({ env = process.env, onProblem = () => {} } = {}) {
    this.helper = HELPERS[process.platform];
    this.env = env;
    this.onProblem = onProblem;
    this.problem = ''; // why this computer can't be controlled, in words for its owner
    this.proc = null;
    this.ready = false;
    this.queue = [];
    this.down = new Set();
  }

  _script() {
    // electron-builder unpacks the script next to app.asar so the other program can read it.
    return path.join(__dirname, this.helper.file).replace('app.asar', 'app.asar.unpacked');
  }

  start() {
    if (this.proc || !this.helper || this.problem) return;
    const [program, args] = this.helper.command(this._script());
    this.proc = spawn(program, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: this.env });
    this.proc.on('error', (err) => {
      this.proc = null;
      this._fail(err.code === 'ENOENT' ? 'Install python3 to control this computer from another device.' : `The mouse and keyboard helper would not start: ${err.message}`);
    });
    this.proc.stdin.on('error', () => {}); // it ended; "exit" deals with that
    this.proc.stdout.on('data', (d) => {
      if (!this.ready && String(d).includes('READY')) {
        this.ready = true;
        for (const l of this.queue) this.proc.stdin.write(l);
        this.queue = [];
      }
    });
    this.proc.stderr.on('data', (d) => {
      const text = String(d).trim();
      console.error('[input]', text);
      if (text.startsWith('NO-X11 ')) this._fail(text.slice(7));
    });
    this.proc.on('exit', () => {
      this.proc = null; this.ready = false;
      setTimeout(() => this.start(), 1000); // self-heal
    });
  }

  /** Trying again won't help. */
  _fail(text) {
    this.problem = text;
    this.queue = [];
    this.onProblem(text);
  }

  _cmd(line) {
    if (!this.proc) this.start();
    if (!this.proc) return;
    if (this.ready) this.proc.stdin.write(line + '\n');
    else if (this.queue.length < 200) this.queue.push(line + '\n');
  }

  /**
   * @param {Array} ev  input event from a session: ['m',x,y] | ['d',b] | ['u',b] | ['w',dy,dx] | ['kd',code] | ['ku',code] | ['t',text]
   * @param {{x:number,y:number,width:number,height:number}} rect  physical rect of the display being viewed
   */
  handle(ev, rect) {
    if (!Array.isArray(ev) || !rect) return;
    switch (ev[0]) {
      case 'm': {
        const x = Math.round(rect.x + Math.min(Math.max(+ev[1], 0), 1) * (rect.width - 1));
        const y = Math.round(rect.y + Math.min(Math.max(+ev[2], 0), 1) * (rect.height - 1));
        return this._cmd(`M ${x} ${y}`);
      }
      case 'd': case 'u': {
        const b = Number(ev[1]) | 0;
        if (b < 0 || b > 4) return;
        if (ev[0] === 'd') this.down.add('b' + b); else this.down.delete('b' + b);
        return this._cmd(`B ${b} ${ev[0] === 'd' ? 1 : 0}`);
      }
      case 'w': {
        const clamp = (v) => Math.max(-2400, Math.min(2400, Math.round(+v || 0)));
        return this._cmd(`W ${clamp(ev[1])} ${clamp(ev[2])}`);
      }
      case 'kd': case 'ku': {
        const k = this.helper?.keys(String(ev[1]));
        if (!k) return;
        if (ev[0] === 'kd') this.down.add(ev[1]); else this.down.delete(ev[1]);
        return this._cmd(`K ${k.vk} ${ev[0] === 'kd' ? 1 : 0} ${k.ext ? 1 : 0}`);
      }
      case 't': {
        const enter = this.helper?.keys('Enter').vk;
        for (const ch of String(ev[1]).slice(0, 2000)) {
          if (ch === '\n') { this._cmd(`K ${enter} 1 0`); this._cmd(`K ${enter} 0 0`); }
          else this._cmd(`U ${ch.codePointAt(0)}`);
        }
        return;
      }
      case 'combo': {
        // e.g. ['combo', ['ControlLeft','ShiftLeft','Escape']]
        const keys = (Array.isArray(ev[1]) ? ev[1] : []).map((c) => this.helper?.keys(String(c))).filter(Boolean).slice(0, 5);
        keys.forEach((k) => this._cmd(`K ${k.vk} 1 ${k.ext ? 1 : 0}`));
        keys.reverse().forEach((k) => this._cmd(`K ${k.vk} 0 ${k.ext ? 1 : 0}`));
        return;
      }
    }
  }

  /** Called when a controlling session ends so no key stays "stuck" down. */
  releaseAll() {
    if (this.down.size) this._cmd('R');
    this.down.clear();
  }

  stop() {
    const p = this.proc;
    this.proc = null;
    if (p) { p.removeAllListeners('exit'); try { p.stdin.write('Q\n'); } catch {} setTimeout(() => p.kill(), 500); }
  }
}

module.exports = { InputInjector };
