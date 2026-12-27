// HostSession — Full implementation for remote desktop, terminal, files and tunnels.
import { openRelay, SecurePipe, Mux, CH, CHUNK_SIZE, HIGH_WATER, fromUtf8 } from './protocol/index.js';
import * as pcSound from './sound.js';

let _req;
if (typeof globalThis.require === 'function') {
  _req = globalThis.require;
} else {
  const { createRequire } = await import('node:module');
  _req = createRequire(import.meta.url);
}

const fs = _req('node:fs');
const path = _req('node:path');
const net = _req('node:net');
const os = _req('node:os');
const cp = _req('node:child_process');

let pty = null;
try {
  pty = _req('@lydell/node-pty');
} catch {
  try { pty = _req('node-pty'); } catch {}
}

const TARGET_RE = /^([\w.-]+):(\d{1,5})$/;

// What each kind of connection is for. The box at the PC names the kind, so nothing else may come with it.
const PURPOSES = {
  desktop: ['view', 'control', 'clipboard', 'power', 'audio'],
  shell: ['terminal'],
  files: ['files'],
  tunnel: ['tunnels'],
};

const isLocal = (url) => /^\w+:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:|\/|$)/i.test(url);

const TURNED_OFF = {
  view: 'Seeing the screen is turned off on that computer.',
  clipboard: 'The clipboard is turned off on that computer.',
  power: 'Locking and restarting is turned off on that computer.',
  audio: 'Sound is turned off on that computer. OrbitDesk Host there has a tick for it, under Who gets in.',
  terminal: 'Shell access is turned off on that computer.',
  files: 'File access is turned off on that computer.',
  tunnels: 'Tunnels are turned off on that computer.',
};

const sameBytes = (a, b) => !!b && a.length === b.length && a.every((x, i) => x === b[i]);

export class HostSession {
  constructor(msg, ctx) {
    this.sid = msg.sid;
    this.ticket = msg.ticket;
    this.from = msg.from || {};
    this.purpose = Object.hasOwn(PURPOSES, msg.purpose) ? msg.purpose : 'desktop';
    this.ctx = ctx;
    this.ready = false;
    this.deciding = false; // the password is being checked, or the box is open
    this.control = false;  // false while ready: they may only watch
    this.closed = false;
    this.started = Date.now();
    this.pipe = null;
    this.mux = null;
    this.pc = null;
    this.stream = null;
    this.activeSourceId = null;
    this.currentDisplayRect = null;
    this._capturePromise = null;
    this.viewerHasVideo = false;
    this.sound = ctx.sound || pcSound;
    this.recording = null;            // while they listen: { stop }
    this.audioSender = null;          // sends the sound next to the video
    this._lastStill = null;
    this.terminals = new Map();       // sid -> ptyProcess / childProcess
    this.tunnels = new Map();         // sid -> net.Socket
    this.activeTransfers = new Map(); // sid -> readStream / { stream, error, close }
    this.frameInterval = null;
    this._earlyCandidates = [];       // ICE candidates received before the offer is applied
  }

  describe() {
    return {
      sid: this.sid,
      email: this.from.email || 'user',
      name: this.from.name || '',
      purpose: this.purpose,
      started: this.started,
      control: this.control,
      transport: this.mux ? this.mux.transport : 'relay',
      ip: this.from.ip || 'unknown',
    };
  }

  /** What this visitor may use: allowed on this PC, part of this kind of connection, and only the screen for someone who watches. */
  permissions() {
    return Object.fromEntries(Object.entries(this.ctx.config.permissions).map(([name, on]) => [
      name, !!on && PURPOSES[this.purpose].includes(name) && (name === 'view' || this.control),
    ]));
  }

  /** Why this visitor may not use something, or null when they may. */
  _refusal(name) {
    if (this.permissions()[name]) return null;
    if (!this.ctx.config.permissions[name]) return TURNED_OFF[name];
    return PURPOSES[this.purpose].includes(name) ? 'You can only watch on this connection.' : 'This connection was not opened for that.';
  }

  /** Writes something down in the server's log and in this PC's history. */
  _note(event, detail = null) {
    this.ctx.logSession?.(this.sid, event, detail);
    this.ctx.ipc.send('engine:history', {
      ts: Date.now(),
      event,
      email: this.from.email,
      ip: this.from.ip,
      purpose: this.purpose,
      detail,
    });
  }

  configChanged() {
    const perms = this.permissions();
    if (!perms.control) {
      this.ctx.ipc.send('engine:releaseInput');
    }
    if (!perms.view) {
      if (this.frameInterval) { clearInterval(this.frameInterval); this.frameInterval = null; }
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
      }
    } else if (this.ready && this.purpose === 'desktop' && !this.stream && !this.closed) {
      this._capturePromise = this._startScreenCapture();
    }

    // A permission that is switched off also ends what it already started.
    if (!perms.terminal) this._closeTerminals();
    if (!perms.files) this._closeTransfers();
    if (!perms.tunnels) this._closeTunnels();
    if (!perms.audio) this._endSound();

    if (this.mux && this.ready && !this.closed) {
      this.mux.sendJson(CH.CTRL, { t: 'permissions', permissions: perms });
    }
  }

  _closeTerminals() {
    for (const [sid, proc] of this.terminals) {
      try { proc.kill?.(); } catch {}
      if (this.mux && !this.closed) this.mux.sendJson(CH.TERM, { t: 'exit', sid, code: null, reason: 'disabled' });
    }
    this.terminals.clear();
  }

  _closeTunnels() {
    for (const [, sock] of this.tunnels) {
      try { sock.destroy(); } catch {}
    }
    this.tunnels.clear();
  }

  _closeTransfers() {
    for (const [sid, transfer] of this.activeTransfers) {
      try { transfer.close?.(); transfer.destroy?.(); } catch {}
      if (this.mux && !this.closed) {
        this.mux.sendJson(CH.FILES, { t: 'download:error', sid, error: 'File access was turned off on that computer.' });
      }
    }
    this.activeTransfers.clear();
  }

  close(reason = 'The session was closed.') {
    if (this.closed) return;
    this.closed = true;

    this.ctx.ipc.send('engine:releaseInput');
    if (this.deciding) this.ctx.ipc.send('engine:withdraw', this.sid); // nobody is waiting for the box any more

    if (this.frameInterval) {
      clearInterval(this.frameInterval);
      this.frameInterval = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    this._stopSound();

    if (this.pc) {
      try { this.pc.close(); } catch {}
      this.pc = null;
    }

    this._closeTerminals();
    this._closeTunnels();
    this._closeTransfers();

    if (this.mux) {
      try { this.mux.close(reason); } catch {}
      this.mux = null;
    }
    if (this.pipe) {
      try { this.pipe.close(reason); } catch {}
      this.pipe = null;
    }

    if (this.ready) this._note('ended', { reason });
  }

  async run() {
    const WS = this.ctx.WebSocket || globalThis.WebSocket;
    const ws = await openRelay(this.ctx.config.serverUrl, this.ticket, WS);
    this.pipe = new SecurePipe(ws, { role: 'host', sid: this.sid });

    await this.pipe.hostHandshake({ identityPrivate: this.ctx.identity });

    const mux = new Mux(this.pipe);
    this.mux = mux;
    mux.on('close', (reason) => this.close(reason));
    mux.on('transport', () => { if (this.ready && !this.closed) this.ctx.changed(); });

    this._setupControlChannel();
    this._setupInputChannel();
    this._setupTerminalChannel();
    this._setupFileChannel();
    this._setupTunnelChannel();

    return new Promise((resolve) => {
      this.pipe.on('close', resolve);
    });
  }

  _setupControlChannel() {
    this.mux.on('json:' + CH.CTRL, async (req) => {
      if (!req || !req.t) return;

      if (req.t === 'auth') {
        if (this.ready) return this.mux.reply(CH.CTRL, req, { status: 'ready' });
        if (this.deciding) return this.mux.replyError(CH.CTRL, req, 'That computer is still deciding about this connection.');
        this.deciding = true;
        try {
          if (this.ctx.config.paused) {
            this._note('rejected', { reason: 'Paused' });
            return this.mux.replyError(CH.CTRL, req, 'OrbitDesk is paused on that computer. Someone there has to resume it.');
          }

          let authorized = false;
          let passwordOk = false;
          let full;

          if (this.ctx.config.unattended) {
            if (!req.pin) {
              return this.mux.reply(CH.CTRL, req, { status: 'need-pin', reason: '' });
            }
            const pinResult = await this.ctx.ipc.invoke('engine:checkPin', req.pin);
            if (this.closed) return;
            if (pinResult === 'ok') {
              passwordOk = true;
              authorized = !this.ctx.config.allowToo;
              this.control = authorized;
            } else if (pinResult === 'locked') {
              this._note('rejected', { reason: 'Too many wrong passwords' });
              return this.mux.replyError(CH.CTRL, req, 'Too many wrong passwords. That computer lets nobody in for ten minutes.');
            } else {
              this._note('wrong_password');
              return this.mux.reply(CH.CTRL, req, { status: 'need-pin', reason: 'That password is not right. Try again.' });
            }
          }

          if (!authorized) {
            this.mux.sendJson(CH.CTRL, { t: 'waiting' });
            const approval = await this.ctx.ipc.invoke('engine:approve', {
              sid: this.sid,
              email: this.from.email,
              name: this.from.name,
              purpose: this.purpose,
              ip: this.from.ip,
              passwordOk,
              client: req.client,
              pass: req.pass, // from an earlier "Full access"
            });
            if (this.closed) return; // they left before anyone answered

            if (!approval || !approval.accept) {
              const reason = approval?.reason || 'The other computer refused the connection.';
              this._note('rejected', { reason });
              return this.mux.reply(CH.CTRL, req, { status: 'denied', reason });
            }

            authorized = true;
            this.control = !approval.viewOnly;
            this.fullId = approval.fullId; // when that full access ends, so does this connection
            full = approval.full;
            if (full) this._note('full_access', { until: full.until });
          }

          this.ready = true;
          this.ctx.changed();
          this._note('connected', { purpose: this.purpose, control: this.control });

          const sources = this._refusal('view') ? [] : await this.ctx.ipc.invoke('engine:sources');
          if (this.closed) return;
          if (Array.isArray(sources) && sources.length > 0) {
            this.activeSourceId = sources[0].id;
            this.currentDisplayRect = sources[0].rect;
          }

          this.mux.reply(CH.CTRL, req, {
            status: 'ready',
            deviceName: this.ctx.config.deviceName,
            platform: process.platform,
            permissions: this.permissions(),
            control: this.control,
            sources: sources || [],
            sound: this.purpose === 'desktop' && this.sound.canRecord,
            pass: full?.pass,
          });

          if (this.permissions().view) {
            this._capturePromise = this._startScreenCapture();
          }
        } catch (e) {
          this.mux?.replyError(CH.CTRL, req, e.message);
        } finally {
          this.deciding = false;
        }
        return;
      }

      if (!this.ready) {
        if (req.rid !== undefined) this.mux.replyError(CH.CTRL, req, 'Not let in yet.');
        return;
      }

      if (req.t === 'webrtc:offer') {
        try {
          const answer = await this._handleWebRtcOffer(req.sdp);
          this.mux.sendJson(CH.CTRL, { t: 'webrtc:answer', sdp: answer });
        } catch (err) {
          console.warn('[webrtc] offer handling error:', err.message);
        }
        return;
      }

      if (req.t === 'webrtc:candidate') {
        try {
          if (!req.candidate) return;
          // They arrive while the screen capture is still starting; keep them for later.
          if (this.pc?.remoteDescription) await this.pc.addIceCandidate(new RTCIceCandidate(req.candidate));
          else if (this._earlyCandidates.length < 100) this._earlyCandidates.push(req.candidate);
        } catch {}
        return;
      }

      // Whether the viewer sees the video. Until it says so, it gets stills as well.
      if (req.t === 'screen:video') {
        this.viewerHasVideo = !!req.on;
        this._lastStill = null; // it needs one now, even if nothing moves
        return;
      }

      if (req.t === 'sound') {
        if (!req.on) return this._stopSound();
        const no = this._refusal('audio') || this._whyNoSound(req);
        if (no) return this.mux.replyError(CH.CTRL, req, no);
        try {
          await this._startSound();
          this.mux?.reply(CH.CTRL, req, {});
        } catch (err) {
          console.warn('[sound]', err.message);
          this._stopSound();
          this.mux?.replyError(CH.CTRL, req, "That computer's sound can't be recorded right now.");
        }
        return;
      }

      if (req.t === 'screen:sources') {
        const no = this._refusal('view');
        if (no) return this.mux.replyError(CH.CTRL, req, no);
        const sources = await this.ctx.ipc.invoke('engine:sources');
        this.mux.reply(CH.CTRL, req, { sources });
        return;
      }

      if (req.t === 'screen:switch') {
        const no = this._refusal('view');
        if (no) return this.mux.replyError(CH.CTRL, req, no);
        const sources = await this.ctx.ipc.invoke('engine:sources');
        const found = sources.find((s) => s.id === req.sourceId || s.displayId === req.sourceId);
        if (found) {
          this.activeSourceId = found.id;
          this.currentDisplayRect = found.rect;
          this._capturePromise = this._startScreenCapture();
          this.mux.reply(CH.CTRL, req, { ok: true, activeSource: found });
        } else {
          this.mux.replyError(CH.CTRL, req, 'That display is no longer connected.');
        }
        return;
      }

      if (req.t === 'clipboard:read') {
        const no = this._refusal('clipboard');
        if (no) return this.mux.replyError(CH.CTRL, req, no);
        const text = await this.ctx.ipc.invoke('engine:clipboard', 'read');
        this.mux.reply(CH.CTRL, req, { text });
        return;
      }

      if (req.t === 'clipboard:write') {
        const no = this._refusal('clipboard');
        if (no) return this.mux.replyError(CH.CTRL, req, no);
        await this.ctx.ipc.invoke('engine:clipboard', 'write', req.text);
        this.mux.reply(CH.CTRL, req, { ok: true });
        return;
      }

      if (req.t === 'sysinfo') {
        const no = this._refusal('view');
        if (no) return this.mux.replyError(CH.CTRL, req, no);
        const info = await this.ctx.ipc.invoke('engine:sysinfo', true);
        this.mux.reply(CH.CTRL, req, { info });
        return;
      }

      if (req.t === 'power') {
        const no = this._refusal('power');
        if (no) return this.mux.replyError(CH.CTRL, req, no);
        try {
          await this.ctx.ipc.invoke('engine:power', req.action);
          this.mux.reply(CH.CTRL, req, { ok: true });
        } catch (err) {
          this.mux.replyError(CH.CTRL, req, err.message);
        }
        return;
      }
    });
  }

  _setupInputChannel() {
    this.mux.on('json:' + CH.INPUT, (ev) => {
      if (!this.ready || !this.permissions().control) return;
      if (Array.isArray(ev) && Array.isArray(ev[0])) {
        for (const item of ev) this.ctx.ipc.send('engine:input', item, this.currentDisplayRect);
      } else if (Array.isArray(ev)) {
        this.ctx.ipc.send('engine:input', ev, this.currentDisplayRect);
      }
    });
  }

  _setupTerminalChannel() {
    this.mux.on('json:' + CH.TERM, (req) => {
      if (!req || !req.t) return;
      if (!this.ready) {
        if (req.rid !== undefined) this.mux.replyError(CH.TERM, req, 'Not let in yet.');
        return;
      }

      const no = this._refusal('terminal');
      if (no) {
        if (req.rid !== undefined) this.mux.replyError(CH.TERM, req, no);
        return;
      }

      if (req.t === 'open') {
        const streamId = req.sid ?? req.id ?? this.mux.nextStreamId();
        const cols = Math.min(500, Math.max(2, Number(req.cols) || 80));
        const rows = Math.min(200, Math.max(2, Number(req.rows) || 24));
        const defaultShell = process.platform === 'win32'
          ? (fs.existsSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe') ? 'powershell.exe' : 'cmd.exe')
          : (process.env.SHELL || (fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh'));
        const shell = req.shell ? String(req.shell) : defaultShell;
        const cwd = os.homedir() || (process.platform === 'win32' ? 'C:\\' : '/');

        const startFallback = () => {
          const proc = cp.spawn(shell, [], { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
          proc._isChildFallback = true;
          proc.resize = () => {};
          proc.write = (d) => { if (!proc.killed && proc.stdin.writable) proc.stdin.write(d); };
          let spawned = false;
          proc.once('spawn', () => {
            spawned = true;
            if (this.closed || this._refusal('terminal')) return proc.kill(); // it ended while the shell was starting
            this.terminals.set(streamId, proc);
            this.mux.reply(CH.TERM, req, { ok: true, sid: streamId });
          });
          proc.once('error', (err) => {
            if (!spawned) {
              this.mux.replyError(CH.TERM, req, err.message);
            } else {
              if (this.terminals.delete(streamId) && !this.closed) {
                this.mux.sendJson(CH.TERM, { t: 'exit', sid: streamId, code: 1 });
              }
            }
          });
          proc.stdout.on('data', (d) => {
            if (!this.closed) this.mux.sendBin(CH.TERM, streamId, d);
          });
          proc.stderr.on('data', (d) => {
            if (!this.closed) this.mux.sendBin(CH.TERM, streamId, d);
          });
          proc.on('close', (code) => {
            if (this.terminals.delete(streamId) && spawned && !this.closed) {
              this.mux.sendJson(CH.TERM, { t: 'exit', sid: streamId, code });
            }
          });
        };

        if (pty) {
          try {
            const proc = pty.spawn(shell, [], {
              name: 'xterm-256color',
              cols,
              rows,
              cwd,
              env: process.env,
            });
            proc.onData((data) => {
              if (this.closed) return;
              this.mux.sendBin(CH.TERM, streamId, Buffer.from(data, 'utf8'));
            });
            proc.onExit(({ exitCode }) => {
              if (this.terminals.delete(streamId) && !this.closed) {
                this.mux.sendJson(CH.TERM, { t: 'exit', sid: streamId, code: exitCode });
              }
            });
            this.terminals.set(streamId, proc);
            this.mux.reply(CH.TERM, req, { ok: true, sid: streamId });
            return;
          } catch (err) {
            if (err && /posix_spawnp|ENOENT|spawn/i.test(err.message) && !fs.existsSync(shell) && path.isAbsolute(shell)) {
              return this.mux.replyError(CH.TERM, req, err.message);
            }
            // Fall back to pipe-based child_process if pty helper fails in headless/Node environments
          }
        }
        startFallback();
        return;
      }

      if (req.t === 'resize') {
        const proc = this.terminals.get(req.sid ?? req.id);
        if (proc && proc.resize) {
          const cols = Math.min(500, Math.max(2, Number(req.cols) || 80));
          const rows = Math.min(200, Math.max(2, Number(req.rows) || 24));
          try { proc.resize(cols, rows); } catch {}
        }
        return;
      }

      if (req.t === 'close') {
        const sid = req.sid ?? req.id;
        const proc = this.terminals.get(sid);
        if (proc) {
          try { proc.kill?.(); } catch {}
          this.terminals.delete(sid);
        }
        return;
      }
    });

    this.mux.on('bin:' + CH.TERM, (streamId, data) => {
      if (!this.ready) return;
      const proc = this.terminals.get(streamId);
      if (!proc) return;
      try {
        if (proc._isChildFallback) proc.write(Buffer.from(data));
        else proc.write(fromUtf8(data));
      } catch {}
    });
  }

  _setupFileChannel() {
    this.mux.on('json:' + CH.FILES, async (req) => {
      if (!req || !req.t) return;
      if (!this.ready) {
        if (req.rid !== undefined) this.mux.replyError(CH.FILES, req, 'Not let in yet.');
        return;
      }

      const no = this._refusal('files');
      if (no) {
        if (req.rid !== undefined) this.mux.replyError(CH.FILES, req, no);
        return;
      }

      try {
        if (req.t === 'drives') {
          const drives = [];
          if (process.platform === 'win32') {
            for (let i = 65; i <= 90; i++) {
              const letter = String.fromCharCode(i) + ':\\';
              try {
                if (fs.existsSync(letter)) drives.push(letter);
              } catch {}
            }
          } else {
            drives.push('/');
          }
          return this.mux.reply(CH.FILES, req, {
            drives,
            sep: path.sep,
            home: os.homedir(),
            platform: process.platform,
          });
        }

        if (req.t === 'list') {
          const targetDir = req.path || (process.platform === 'win32' ? 'C:\\' : '/');
          const entries = await fs.promises.readdir(targetDir, { withFileTypes: true });
          const items = [];
          for (const e of entries) {
            try {
              const fullPath = path.join(targetDir, e.name);
              const stat = await fs.promises.stat(fullPath);
              items.push({
                name: e.name,
                path: fullPath,
                isDir: stat.isDirectory(),
                size: stat.size,
                mtime: stat.mtimeMs,
              });
            } catch {}
          }
          return this.mux.reply(CH.FILES, req, { path: targetDir, items });
        }

        if (req.t === 'mkdir') {
          await fs.promises.mkdir(req.path, { recursive: true });
          return this.mux.reply(CH.FILES, req, { ok: true });
        }

        if (req.t === 'rename') {
          await fs.promises.rename(req.from, req.to);
          return this.mux.reply(CH.FILES, req, { ok: true });
        }

        if (req.t === 'delete') {
          if (req.trash) {
            await this.ctx.ipc.invoke('engine:trash', req.path);
          } else {
            const stat = await fs.promises.stat(req.path);
            if (stat.isDirectory()) {
              await fs.promises.rm(req.path, { recursive: true, force: true });
            } else {
              await fs.promises.unlink(req.path);
            }
          }
          return this.mux.reply(CH.FILES, req, { ok: true });
        }

        if (req.t === 'download:start') {
          const streamId = req.sid ?? req.id ?? this.mux.nextStreamId();
          const stat = await fs.promises.stat(req.path);
          if (!stat.isFile()) {
            return this.mux.replyError(CH.FILES, req, 'That is a folder, not a file.');
          }
          this.mux.reply(CH.FILES, req, { ok: true, sid: streamId, size: stat.size });

          const readStream = fs.createReadStream(req.path, { highWaterMark: CHUNK_SIZE });
          this.activeTransfers.set(streamId, readStream);
          readStream.on('data', async (chunk) => {
            if (this.closed) return readStream.destroy();
            this.mux.sendBin(CH.FILES, streamId, chunk);
            if (this.mux.bufferedAmount > HIGH_WATER) {
              readStream.pause();
              await this.mux.drain();
              if (!this.closed && !readStream.destroyed) readStream.resume();
            }
          });
          readStream.on('error', (err) => {
            this.activeTransfers.delete(streamId);
            if (!this.closed) {
              this.mux.sendJson(CH.FILES, { t: 'download:error', sid: streamId, error: err.message });
            }
          });
          readStream.on('end', () => {
            this.activeTransfers.delete(streamId);
            if (!this.closed) {
              this.mux.sendJson(CH.FILES, { t: 'download:end', sid: streamId });
            }
          });
          readStream.on('close', () => {
            this.activeTransfers.delete(streamId);
          });
          return;
        }

        if (req.t === 'upload:start') {
          const streamId = req.sid ?? req.id ?? this.mux.nextStreamId();
          const writeStream = fs.createWriteStream(req.path);
          const transfer = {
            stream: writeStream,
            error: null,
            close: () => writeStream.destroy(),
          };
          writeStream.on('error', (err) => { transfer.error = err; });
          await new Promise((resolve, reject) => {
            writeStream.once('open', resolve);
            writeStream.once('error', reject);
          });
          if (this.closed || this._refusal('files')) return writeStream.destroy(); // it ended while the file was opening
          this.activeTransfers.set(streamId, transfer);
          return this.mux.reply(CH.FILES, req, { ok: true, sid: streamId });
        }

        if (req.t === 'upload:end') {
          const streamId = req.sid ?? req.id;
          const transfer = this.activeTransfers.get(streamId);
          this.activeTransfers.delete(streamId);
          if (!transfer) return this.mux.replyError(CH.FILES, req, 'This upload has already ended. Start it again.');
          if (transfer.error) return this.mux.replyError(CH.FILES, req, transfer.error.message);
          await new Promise((resolve, reject) => {
            if (transfer.stream.writableFinished) return resolve();
            transfer.stream.once('finish', resolve);
            transfer.stream.once('error', reject);
            transfer.stream.end();
          });
          return this.mux.reply(CH.FILES, req, { ok: true });
        }
      } catch (err) {
        this.mux?.replyError(CH.FILES, req, err.message);
      }
    });

    this.mux.on('bin:' + CH.FILES, (streamId, chunk) => {
      if (!this.ready) return;
      const transfer = this.activeTransfers.get(streamId);
      if (transfer?.stream && !transfer.error && transfer.stream.writable) {
        transfer.stream.write(chunk);
      }
    });
  }

  _setupTunnelChannel() {
    const failOpen = (req, streamId, error) => {
      this.mux.sendJson(CH.TUNNEL, { t: 'error', id: streamId, sid: streamId, error });
      if (req.rid !== undefined) this.mux.replyError(CH.TUNNEL, req, error);
    };

    this.mux.on('json:' + CH.TUNNEL, (req) => {
      if (!req || !req.t) return;
      const streamId = req.id ?? req.sid ?? this.mux.nextStreamId();

      if (!this.ready) {
        if (req.t === 'open') failOpen(req, streamId, 'Not let in yet.');
        else if (req.rid !== undefined) this.mux.replyError(CH.TUNNEL, req, 'Not let in yet.');
        return;
      }

      const no = this._refusal('tunnels');
      if (no) {
        if (req.t === 'open') failOpen(req, streamId, no);
        else if (req.rid !== undefined) this.mux.replyError(CH.TUNNEL, req, no);
        return;
      }

      if (req.t === 'open') {
        const target = String(req.target || '127.0.0.1:22').trim();
        const match = TARGET_RE.exec(target);
        const port = match ? Number(match[2]) : 0;
        if (!match || port < 1 || port > 65535) {
          return failOpen(req, streamId, `"${target}" is not an address and a port, like 127.0.0.1:22.`);
        }

        const allowedTargets = this.ctx.config.tunnelTargets || [];
        const isAllowed = allowedTargets.includes('*') || allowedTargets.some((t) => t.toLowerCase() === target.toLowerCase());
        if (!isAllowed) {
          return failOpen(req, streamId, `That computer does not allow tunnels to ${target}. Its settings list the ports a tunnel may reach.`);
        }

        const socket = net.createConnection({ host: match[1], port });
        this.tunnels.set(streamId, socket);
        let replied = false;
        let hadError = false;

        socket.on('connect', () => {
          if (this.closed) return socket.destroy();
          this.mux.sendJson(CH.TUNNEL, { t: 'opened', id: streamId, sid: streamId });
          if (req.rid !== undefined && !replied) {
            replied = true;
            this.mux.reply(CH.TUNNEL, req, { ok: true, id: streamId, sid: streamId });
          }
        });

        socket.on('data', async (chunk) => {
          if (this.closed) return socket.destroy();
          this.mux.sendBin(CH.TUNNEL, streamId, chunk);
          if (this.mux.bufferedAmount > HIGH_WATER) {
            socket.pause();
            await this.mux.drain();
            if (!this.closed && !socket.destroyed) socket.resume();
          }
        });

        socket.on('error', (err) => {
          hadError = true;
          this.tunnels.delete(streamId);
          if (!this.closed) {
            this.mux.sendJson(CH.TUNNEL, { t: 'error', id: streamId, sid: streamId, error: err.message });
            if (req.rid !== undefined && !replied) {
              replied = true;
              this.mux.replyError(CH.TUNNEL, req, err.message);
            }
          }
        });

        socket.on('close', () => {
          this.tunnels.delete(streamId);
          if (!this.closed && !hadError) {
            this.mux.sendJson(CH.TUNNEL, { t: 'close', id: streamId, sid: streamId });
          }
        });
        return;
      }

      if (req.t === 'close') {
        const sid = req.id ?? req.sid;
        const socket = this.tunnels.get(sid);
        if (socket) {
          socket.destroy();
          this.tunnels.delete(sid);
        }
        return;
      }
    });

    this.mux.on('bin:' + CH.TUNNEL, (streamId, chunk) => {
      if (!this.ready) return;
      const socket = this.tunnels.get(streamId);
      if (socket && !socket.destroyed) {
        socket.write(chunk);
      }
    });
  }

  async _startScreenCapture() {
    if (!this.ctx.config.permissions.view) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
    try {
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
      }

      const sources = await this.ctx.ipc.invoke('engine:sources');
      const targetSource = sources.find((s) => s.id === this.activeSourceId) || sources[0];
      if (!targetSource) return;

      this.currentDisplayRect = targetSource.rect;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: targetSource.id,
            maxWidth: 2560,
            maxHeight: 1440,
            maxFrameRate: 60,
          },
        },
      });

      this.stream = stream;

      if (this.pc) {
        const videoTrack = stream.getVideoTracks()[0];
        const senders = this.pc.getSenders();
        const videoSender = senders.find((s) => s.track && s.track.kind === 'video');
        if (videoSender) {
          videoSender.replaceTrack(videoTrack);
        } else {
          this.pc.addTrack(videoTrack, stream);
        }
      }

      this._setupCanvasFrameFallback(stream);
    } catch (e) {
      console.warn('[screen] capture initialization failed:', e.message);
    }
  }

  _whyNoSound(req) {
    if (!this.sound.canRecord) return 'Only Windows PCs can send their sound so far.';
    // It would record what it plays there itself, over and over.
    if (req.here && isLocal(this.ctx.config.serverUrl)) return 'You are on that computer now, so its sound would only echo. Try it from another device.';
    return null;
  }

  async _startSound() {
    this._stopSound();
    const mine = this.recording = {}; // a stop, or a newer start, puts something else here
    const { track, stop } = await this.sound.record(() => {
      if (this.recording === mine) setTimeout(() => { if (this.recording === mine) this._startSound().catch(() => this._endSound()); }, 500);
    });
    if (this.recording !== mine) return stop();
    const packets = new pcSound.Packets((rate, bytes) => {
      if (this.recording !== mine || this._sendsVideo() || this.mux.bufferedAmount > 256 * 1024) return; // too slow for it: rather a gap than a delay
      this.mux.sendBin(CH.SOUND, rate, bytes);
    });
    const stopListening = this.sound.listen(track, (channels, rate) => packets.add(channels, rate));
    mine.track = track;
    mine.stop = () => { stopListening(); stop(); };
    this.audioSender?.replaceTrack(track).catch(() => {});
  }

  _stopSound() {
    const was = this.recording;
    this.recording = null;
    was?.stop?.();
    if (was) this.audioSender?.replaceTrack(null).catch(() => {});
  }

  /** Ends the sound from this side, and says so. */
  _endSound() {
    if (!this.recording) return;
    this._stopSound();
    this.mux?.sendJson(CH.CTRL, { t: 'sound:off' });
  }

  /** The visitor sees the video. Otherwise they get stills, and the sound in packets. */
  _sendsVideo() {
    return this.viewerHasVideo && this.pc?.connectionState === 'connected' && !!this.mux?.useDc;
  }

  _setupCanvasFrameFallback(stream) {
    if (this.frameInterval) clearInterval(this.frameInterval);
    this._lastStill = null;

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.play().catch(() => {});

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    let frameCount = 0;
    let encoding = false;
    this.frameInterval = setInterval(() => {
      if (this.closed || !this.ctx.config.permissions.view) return;
      if (this._sendsVideo()) return;
      // With sound, fewer stills may wait in line, because the sound waits behind them.
      if (encoding || (this.mux && this.mux.bufferedAmount > (this.recording ? 128 : 512) * 1024)) return;
      if (video.videoWidth === 0 || video.videoHeight === 0) return;

      encoding = true;
      const fit = Math.min(1, 1920 / video.videoWidth, 1080 / video.videoHeight);
      canvas.width = Math.round(video.videoWidth * fit);
      canvas.height = Math.round(video.videoHeight * fit);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(async (blob) => {
        try {
          if (!blob || this.closed || !this.mux) return;
          const still = new Uint8Array(await blob.arrayBuffer());
          if (sameBytes(still, this._lastStill)) return; // nothing moved: saves a phone's data
          this._lastStill = still;
          frameCount++;
          this.mux.sendBin(CH.SCREEN, frameCount, still);
        } finally {
          encoding = false;
        }
      }, 'image/jpeg', 0.65);
    }, 100);
  }

  async _handleWebRtcOffer(offerSdp) {
    if (this._capturePromise) {
      await this._capturePromise.catch(() => {});
    }
    const iceServers = await this.ctx.iceServers();
    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;

    pc.onicecandidate = (event) => {
      if (event.candidate && this.mux && !this.closed) {
        this.mux.sendJson(CH.CTRL, { t: 'webrtc:candidate', candidate: event.candidate });
      }
    };

    pc.ondatachannel = (event) => {
      this.mux.attachDataChannel(event.channel);
    };

    if (this.stream) {
      this.stream.getTracks().forEach((track) => pc.addTrack(track, this.stream));
    }

    await pc.setRemoteDescription(new RTCSessionDescription(offerSdp));
    for (const c of this._earlyCandidates.splice(0)) {
      pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
    const audio = pc.getTransceivers().find((t) => t.receiver.track.kind === 'audio');
    if (audio) { // empty until they switch the sound on
      audio.direction = 'sendonly';
      this.audioSender = audio.sender;
      if (this.recording?.track) await audio.sender.replaceTrack(this.recording.track);
    }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    return answer;
  }
}
