// HostSession — Full implementation for remote desktop, terminal, files and tunnels.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { openRelay, SecurePipe, Mux, CH, CHUNK_SIZE } from './protocol/index.js';

let pty = null;
try {
  pty = require('@lydell/node-pty');
} catch (e) {
  try { pty = require('node-pty'); } catch {}
}

export class HostSession {
  constructor(msg, ctx) {
    this.sid = msg.sid;
    this.ticket = msg.ticket;
    this.from = msg.from || {};
    this.purpose = msg.purpose || 'desktop';
    this.ctx = ctx;
    this.ready = false;
    this.control = false;
    this.closed = false;
    this.started = Date.now();
    this.pipe = null;
    this.mux = null;
    this.pc = null;
    this.stream = null;
    this.activeSourceId = null;
    this.currentDisplayRect = null;
    this.terminals = new Map();     // sid -> ptyProcess
    this.tunnels = new Map();       // sid -> net.Socket
    this.activeTransfers = new Map(); // id -> file handle / write stream
    this.frameInterval = null;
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

  configChanged() {
    // If permissions changed while session is active, notify peer
    if (this.mux && !this.closed) {
      this.mux.sendJson(CH.CTRL, {
        t: 'permissions',
        permissions: {
          ...this.ctx.config.permissions,
          control: this.control && this.ctx.config.permissions.control,
        },
      });
    }
  }

  close(reason = 'Session closed') {
    if (this.closed) return;
    this.closed = true;

    // Release any stuck keys / mouse buttons
    this.ctx.ipc.send('engine:releaseInput');

    if (this.frameInterval) {
      clearInterval(this.frameInterval);
      this.frameInterval = null;
    }

    // Stop media streams
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    // Close WebRTC peer connection
    if (this.pc) {
      try { this.pc.close(); } catch {}
      this.pc = null;
    }

    // Terminate terminals
    for (const [id, proc] of this.terminals) {
      try { proc.kill?.(); } catch {}
    }
    this.terminals.clear();

    // Terminate tunnels
    for (const [id, sock] of this.tunnels) {
      try { sock.destroy(); } catch {}
    }
    this.tunnels.clear();

    // Clean up active file transfers
    for (const [id, transfer] of this.activeTransfers) {
      try { transfer.close?.(); } catch {}
    }
    this.activeTransfers.clear();

    // Close Mux and SecurePipe
    if (this.mux) {
      try { this.mux.close(reason); } catch {}
      this.mux = null;
    }
    if (this.pipe) {
      try { this.pipe.close(reason); } catch {}
      this.pipe = null;
    }

    this.ctx.ipc.send('engine:history', {
      ts: Date.now(),
      event: 'ended',
      email: this.from.email,
      ip: this.from.ip,
      purpose: this.purpose,
      detail: { reason },
    });
  }

  async run() {
    if (this.ctx.config.paused) {
      this.ctx.ipc.send('engine:history', {
        ts: Date.now(),
        event: 'rejected',
        email: this.from.email,
        ip: this.from.ip,
        purpose: this.purpose,
        detail: { reason: 'Host is paused' },
      });
      throw new Error('Host is paused and refusing new connections.');
    }

    // 1. Connect to relay
    const ws = await openRelay(this.ctx.config.serverUrl, this.ticket, WebSocket);
    this.pipe = new SecurePipe(ws, { role: 'host', sid: this.sid });

    // 2. Perform end-to-end handshake
    await this.pipe.hostHandshake({ identityPrivate: this.ctx.identity });

    // 3. Attach Mux
    const mux = new Mux(this.pipe);
    this.mux = mux;

    mux.on('close', (reason) => this.close(reason));

    // 4. Setup Channel Handlers
    this._setupControlChannel();
    this._setupInputChannel();
    this._setupTerminalChannel();
    this._setupFileChannel();
    this._setupTunnelChannel();

    // Keep alive until closed
    return new Promise((resolve) => {
      this.pipe.on('close', resolve);
    });
  }

  _setupControlChannel() {
    this.mux.on('json:' + CH.CTRL, async (req) => {
      if (!req || !req.t) return;

      // Authentication / Connection Request
      if (req.t === 'auth') {
        try {
          if (this.ctx.config.paused) {
            return this.mux.replyError(CH.CTRL, req, 'Host is paused.');
          }

          let authorized = false;

          // Check unattended access if configured
          if (this.ctx.config.unattended) {
            if (!req.pin) {
              return this.mux.reply(CH.CTRL, req, { status: 'need-pin', reason: 'Access password required.' });
            }
            const pinResult = await this.ctx.ipc.invoke('engine:checkPin', req.pin);
            if (pinResult === 'ok') {
              authorized = true;
              this.control = true;
            } else if (pinResult === 'locked') {
              return this.mux.replyError(CH.CTRL, req, 'Host locked out due to too many failed password attempts.');
            } else {
              return this.mux.reply(CH.CTRL, req, { status: 'need-pin', reason: 'Incorrect access password.' });
            }
          }

          // If not unattended, prompt for on-screen approval
          if (!authorized) {
            this.mux.sendJson(CH.CTRL, { t: 'waiting' });
            const approval = await this.ctx.ipc.invoke('engine:approve', {
              email: this.from.email,
              name: this.from.name,
              purpose: this.purpose,
              ip: this.from.ip,
            });

            if (!approval || !approval.accept) {
              this.ctx.ipc.send('engine:history', {
                ts: Date.now(),
                event: 'rejected',
                email: this.from.email,
                ip: this.from.ip,
                purpose: this.purpose,
                detail: { reason: approval?.reason || 'Dismissed by host user' },
              });
              return this.mux.reply(CH.CTRL, req, { status: 'denied', reason: approval?.reason || 'Host rejected connection.' });
            }

            authorized = true;
            this.control = !approval.viewOnly;
          }

          this.ready = true;
          this.ctx.changed();

          this.ctx.ipc.send('engine:history', {
            ts: Date.now(),
            event: 'connected',
            email: this.from.email,
            ip: this.from.ip,
            purpose: this.purpose,
            control: this.control,
          });

          // Fetch display sources
          const sources = await this.ctx.ipc.invoke('engine:sources');
          if (sources.length > 0) {
            this.activeSourceId = sources[0].id;
            this.currentDisplayRect = sources[0].rect;
          }

          const effectivePerms = {
            ...this.ctx.config.permissions,
            control: this.control && this.ctx.config.permissions.control,
          };

          this.mux.reply(CH.CTRL, req, {
            status: 'ready',
            deviceName: this.ctx.config.deviceName,
            platform: process.platform,
            permissions: effectivePerms,
            control: this.control,
            sources,
          });

          // If purpose includes desktop, start capture stream
          if (this.purpose === 'desktop') {
            this._startScreenCapture();
          }
        } catch (e) {
          this.mux.replyError(CH.CTRL, req, e.message);
        }
        return;
      }

      // WebRTC Signaling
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
          if (this.pc && req.candidate) {
            await this.pc.addIceCandidate(new RTCIceCandidate(req.candidate));
          }
        } catch {}
        return;
      }

      // Display Management
      if (req.t === 'screen:sources') {
        const sources = await this.ctx.ipc.invoke('engine:sources');
        this.mux.reply(CH.CTRL, req, { sources });
        return;
      }

      if (req.t === 'screen:switch') {
        const sources = await this.ctx.ipc.invoke('engine:sources');
        const found = sources.find((s) => s.id === req.sourceId || s.displayId === req.sourceId);
        if (found) {
          this.activeSourceId = found.id;
          this.currentDisplayRect = found.rect;
          this._startScreenCapture();
          this.mux.reply(CH.CTRL, req, { ok: true, activeSource: found });
        } else {
          this.mux.replyError(CH.CTRL, req, 'Display source not found.');
        }
        return;
      }

      // Clipboard
      if (req.t === 'clipboard:read') {
        if (!this.ctx.config.permissions.clipboard) {
          return this.mux.replyError(CH.CTRL, req, 'Clipboard permission disabled.');
        }
        const text = await this.ctx.ipc.invoke('engine:clipboard', 'read');
        this.mux.reply(CH.CTRL, req, { text });
        return;
      }

      if (req.t === 'clipboard:write') {
        if (!this.ctx.config.permissions.clipboard) {
          return this.mux.replyError(CH.CTRL, req, 'Clipboard permission disabled.');
        }
        await this.ctx.ipc.invoke('engine:clipboard', 'write', req.text);
        this.mux.reply(CH.CTRL, req, { ok: true });
        return;
      }

      // System Info
      if (req.t === 'sysinfo') {
        const info = await this.ctx.ipc.invoke('engine:sysinfo', true);
        this.mux.reply(CH.CTRL, req, { info });
        return;
      }

      // Power Control
      if (req.t === 'power') {
        if (!this.ctx.config.permissions.power) {
          return this.mux.replyError(CH.CTRL, req, 'Power permission disabled.');
        }
        await this.ctx.ipc.invoke('engine:power', req.action);
        this.mux.reply(CH.CTRL, req, { ok: true });
        return;
      }
    });
  }

  _setupInputChannel() {
    this.mux.on('json:' + CH.INPUT, (ev) => {
      if (!this.ready || !this.control || !this.ctx.config.permissions.control) return;
      if (Array.isArray(ev)) {
        for (const item of ev) this.ctx.ipc.send('engine:input', item, this.currentDisplayRect);
      } else {
        this.ctx.ipc.send('engine:input', ev, this.currentDisplayRect);
      }
    });
  }

  _setupTerminalChannel() {
    this.mux.on('json:' + CH.TERM, (req) => {
      if (!req || !req.t) return;

      if (!this.ctx.config.permissions.terminal) {
        return this.mux.replyError(CH.TERM, req, 'Remote terminal access disabled on host.');
      }

      if (req.t === 'open') {
        const streamId = req.sid || this.mux.nextStreamId();
        const cols = req.cols || 80;
        const rows = req.rows || 24;
        const defaultShell = process.platform === 'win32'
          ? (fs.existsSync('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe') ? 'powershell.exe' : 'cmd.exe')
          : (process.env.SHELL || '/bin/bash');
        const shell = req.shell || defaultShell;

        try {
          let proc;
          if (pty) {
            proc = pty.spawn(shell, [], {
              name: 'xterm-256color',
              cols,
              rows,
              cwd: process.env.USERPROFILE || process.env.HOME || 'C:\\',
              env: process.env,
            });

            proc.onData((data) => {
              if (this.closed) return;
              this.mux.sendBin(CH.TERM, streamId, Buffer.from(data, 'utf8'));
            });

            proc.onExit(({ exitCode }) => {
              this.terminals.delete(streamId);
              this.mux.sendJson(CH.TERM, { t: 'exit', sid: streamId, code: exitCode });
            });
          } else {
            // Fallback to standard child_process
            const cp = require('node:child_process');
            proc = cp.spawn(shell, [], {
              cwd: process.env.USERPROFILE || process.env.HOME || 'C:\\',
              env: process.env,
              shell: true,
            });
            proc.stdout.on('data', (d) => this.mux.sendBin(CH.TERM, streamId, d));
            proc.stderr.on('data', (d) => this.mux.sendBin(CH.TERM, streamId, d));
            proc.on('close', (code) => {
              this.terminals.delete(streamId);
              this.mux.sendJson(CH.TERM, { t: 'exit', sid: streamId, code });
            });
            proc.resize = () => {};
            proc.write = (d) => proc.stdin.write(d);
          }

          this.terminals.set(streamId, proc);
          this.mux.reply(CH.TERM, req, { ok: true, sid: streamId });
        } catch (err) {
          this.mux.replyError(CH.TERM, req, err.message);
        }
        return;
      }

      if (req.t === 'resize') {
        const proc = this.terminals.get(req.sid);
        if (proc && proc.resize) {
          proc.resize(req.cols || 80, req.rows || 24);
        }
        return;
      }

      if (req.t === 'close') {
        const proc = this.terminals.get(req.sid);
        if (proc) {
          try { proc.kill?.(); } catch {}
          this.terminals.delete(req.sid);
        }
        return;
      }
    });

    // Handle binary input typed by the user into the terminal
    this.mux.on('bin:' + CH.TERM, (streamId, data) => {
      const proc = this.terminals.get(streamId);
      if (proc) {
        try { proc.write(data); } catch {}
      }
    });
  }

  _setupFileChannel() {
    this.mux.on('json:' + CH.FILES, async (req) => {
      if (!req || !req.t) return;

      if (!this.ctx.config.permissions.files) {
        return this.mux.replyError(CH.FILES, req, 'File management permission disabled on host.');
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
          return this.mux.reply(CH.FILES, req, { drives });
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
                isDir: e.isDirectory(),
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
          const streamId = req.sid || this.mux.nextStreamId();
          const stat = await fs.promises.stat(req.path);
          this.mux.reply(CH.FILES, req, { ok: true, sid: streamId, size: stat.size });

          // Stream file asynchronously
          const readStream = fs.createReadStream(req.path, { highWaterMark: CHUNK_SIZE });
          readStream.on('data', async (chunk) => {
            if (this.closed) return readStream.destroy();
            this.mux.sendBin(CH.FILES, streamId, chunk);
            await this.mux.drain();
          });
          readStream.on('end', () => {
            this.mux.sendJson(CH.FILES, { t: 'download:end', sid: streamId });
          });
          return;
        }

        if (req.t === 'upload:start') {
          const streamId = req.sid || this.mux.nextStreamId();
          const writeStream = fs.createWriteStream(req.path);
          this.activeTransfers.set(streamId, writeStream);
          return this.mux.reply(CH.FILES, req, { ok: true, sid: streamId });
        }

        if (req.t === 'upload:end') {
          const stream = this.activeTransfers.get(req.sid);
          if (stream) {
            stream.end();
            this.activeTransfers.delete(req.sid);
          }
          return this.mux.reply(CH.FILES, req, { ok: true });
        }
      } catch (err) {
        this.mux.replyError(CH.FILES, req, err.message);
      }
    });

    // Handle binary file upload chunks from client
    this.mux.on('bin:' + CH.FILES, (streamId, chunk) => {
      const stream = this.activeTransfers.get(streamId);
      if (stream) {
        stream.write(chunk);
      }
    });
  }

  _setupTunnelChannel() {
    this.mux.on('json:' + CH.TUNNEL, (req) => {
      if (!req || !req.t) return;

      if (!this.ctx.config.permissions.tunnels) {
        return this.mux.replyError(CH.TUNNEL, req, 'Network tunneling disabled on host.');
      }

      if (req.t === 'open') {
        const streamId = req.sid || this.mux.nextStreamId();
        const target = String(req.target || '127.0.0.1:22');
        const allowedTargets = this.ctx.config.tunnelTargets || [];

        const isAllowed = allowedTargets.includes('*') || allowedTargets.some((t) => t.toLowerCase() === target.toLowerCase());
        if (!isAllowed) {
          return this.mux.replyError(CH.TUNNEL, req, `Target ${target} is not in host's allowed tunnel whitelist.`);
        }

        const [host, portStr] = target.split(':');
        const port = Number(portStr);

        const socket = net.createConnection({ host: host || '127.0.0.1', port }, () => {
          this.tunnels.set(streamId, socket);
          this.mux.reply(CH.TUNNEL, req, { ok: true, sid: streamId });
        });

        socket.on('data', async (chunk) => {
          if (this.closed) return socket.destroy();
          this.mux.sendBin(CH.TUNNEL, streamId, chunk);
          await this.mux.drain();
        });

        socket.on('close', () => {
          this.tunnels.delete(streamId);
          this.mux.sendJson(CH.TUNNEL, { t: 'close', sid: streamId });
        });

        socket.on('error', (err) => {
          this.mux.sendJson(CH.TUNNEL, { t: 'error', sid: streamId, error: err.message });
        });
        return;
      }

      if (req.t === 'close') {
        const socket = this.tunnels.get(req.sid);
        if (socket) {
          socket.destroy();
          this.tunnels.delete(req.sid);
        }
        return;
      }
    });

    // Handle binary tunnel traffic from client
    this.mux.on('bin:' + CH.TUNNEL, (streamId, chunk) => {
      const socket = this.tunnels.get(streamId);
      if (socket) {
        socket.write(chunk);
      }
    });
  }

  async _startScreenCapture() {
    try {
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
      }

      const sources = await this.ctx.ipc.invoke('engine:sources');
      const targetSource = sources.find((s) => s.id === this.activeSourceId) || sources[0];

      if (!targetSource) return;

      this.currentDisplayRect = targetSource.rect;

      // In Electron renderer, capture screen using getUserMedia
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

      // If WebRTC peer connection exists, attach video track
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

      // Also set up fallback canvas frame capture for non-WebRTC relay streaming
      this._setupCanvasFrameFallback(stream);
    } catch (e) {
      console.warn('[screen] capture initialization failed:', e.message);
    }
  }

  _setupCanvasFrameFallback(stream) {
    if (this.frameInterval) clearInterval(this.frameInterval);

    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.play().catch(() => {});

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    let frameCount = 0;
    this.frameInterval = setInterval(async () => {
      // Only send relay frames if WebRTC is not yet in p2p mode
      if (this.closed || (this.mux && this.mux.useDc)) return;
      if (video.videoWidth === 0 || video.videoHeight === 0) return;

      canvas.width = Math.min(video.videoWidth, 1920);
      canvas.height = Math.min(video.videoHeight, 1080);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      canvas.toBlob(async (blob) => {
        if (!blob || this.closed) return;
        const buffer = await blob.arrayBuffer();
        frameCount++;
        this.mux.sendBin(CH.SCREEN, frameCount, new Uint8Array(buffer));
      }, 'image/jpeg', 0.65);
    }, 100); // 10 fps fallback for relay mode
  }

  async _handleWebRtcOffer(offerSdp) {
    const iceServers = await this.ctx.iceServers();
    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;

    pc.onicecandidate = (event) => {
      if (event.candidate && this.mux && !this.closed) {
        this.mux.sendJson(CH.CTRL, { t: 'webrtc:candidate', candidate: event.candidate });
      }
    };

    // Attach data channel for high speed p2p muxing
    pc.ondatachannel = (event) => {
      this.mux.attachDataChannel(event.channel);
    };

    // If media stream is active, attach video track
    if (this.stream) {
      this.stream.getTracks().forEach((track) => pc.addTrack(track, this.stream));
    }

    await pc.setRemoteDescription(new RTCSessionDescription(offerSdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    return answer;
  }
}
