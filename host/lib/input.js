// Drives the PowerShell/SendInput helper. Input arrives from remote sessions as
// display-relative normalized coordinates and physical key codes.
const { spawn } = require('node:child_process');
const path = require('node:path');
const codeToVk = require('./keymap');

class InputInjector {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.queue = [];
    this.down = new Set();
  }

  _script() {
    // electron-builder unpacks the script next to app.asar so PowerShell can read it.
    return path.join(__dirname, 'input-helper.ps1').replace('app.asar', 'app.asar.unpacked');
  }

  start() {
    if (this.proc || process.platform !== 'win32') return;
    this.proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this._script()], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.proc.stdout.on('data', (d) => {
      if (!this.ready && String(d).includes('READY')) {
        this.ready = true;
        for (const l of this.queue) this.proc.stdin.write(l);
        this.queue = [];
      }
    });
    this.proc.stderr.on('data', (d) => console.error('[input]', String(d).trim()));
    this.proc.on('exit', () => {
      this.proc = null; this.ready = false;
      setTimeout(() => this.start(), 1000); // self-heal
    });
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
        const k = codeToVk(String(ev[1]));
        if (!k) return;
        if (ev[0] === 'kd') this.down.add(ev[1]); else this.down.delete(ev[1]);
        return this._cmd(`K ${k.vk} ${ev[0] === 'kd' ? 1 : 0} ${k.ext ? 1 : 0}`);
      }
      case 't': {
        for (const ch of String(ev[1]).slice(0, 2000)) {
          if (ch === '\n') { this._cmd('K 13 1 0'); this._cmd('K 13 0 0'); }
          else this._cmd(`U ${ch.codePointAt(0)}`);
        }
        return;
      }
      case 'combo': {
        // e.g. ['combo', ['ControlLeft','ShiftLeft','Escape']]
        const keys = (ev[1] || []).map(codeToVk).filter(Boolean).slice(0, 5);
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
