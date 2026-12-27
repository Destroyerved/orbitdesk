// The host side of the demo: answers a session exactly like host/engine/session.js
// does, but with a drawn desktop, a small shell and an in-memory disk.
import { Mux, CH, CHUNK_SIZE } from '../lib/protocol/index.js';
import { DemoShell } from './shell.js';

const RECT = { x: 0, y: 0, width: 1280, height: 720 };

/**
 * @param machine  { name, platform, user, info, files, permissions, password, viewOnly, desktops() }
 */
export function serveDemoSession(machine, { pipe, purpose, device, onPower }) {
  const mux = new Mux(pipe);
  const shells = new Map();
  const uploads = new Map();
  const permissions = { ...machine.permissions, control: !machine.viewOnly };
  if (machine.viewOnly) permissions.clipboard = permissions.power = false;
  let ready = false;
  let desktop = null;
  let frames = null;

  mux.on('close', () => {
    clearInterval(frames);
    for (const s of shells.values()) s.kill();
    shells.clear();
  });

  const sources = () => machine.desktops().map((d, i) => ({
    id: `screen:${i}`, displayId: String(i), name: `Display ${i + 1}`, primary: i === 0, rect: RECT, scale: 1,
  }));

  function stream(index) {
    desktop = machine.desktops()[index];
    clearInterval(frames);
    let n = 0;
    frames = setInterval(() => {
      if (mux.closed || mux.bufferedAmount > 1e6) return;
      const jpeg = desktop.frame(n === 0);
      if (jpeg) mux.sendBin(CH.SCREEN, ++n, jpeg);
    }, 50);
  }

  mux.on('json:' + CH.CTRL, (m) => {
    if (m.t === 'auth') {
      if (machine.password && m.pin !== machine.password) {
        mux.reply(CH.CTRL, m, {
          status: 'need-pin',
          reason: `${m.pin ? 'That is not it. ' : ''}${machine.name} asks for its access password. In this demo it is "${machine.password}".`,
        });
        return;
      }
      ready = true;
      mux.reply(CH.CTRL, m, {
        status: 'ready', deviceName: device.name, platform: device.platform, permissions, control: permissions.control, sources: sources(),
      });
      if (purpose === 'desktop') stream(0);
      return;
    }
    if (!ready) return mux.replyError(CH.CTRL, m, 'Not authenticated.');
    if (m.t === 'screen:switch') { stream(Number(String(m.sourceId).split(':')[1]) || 0); mux.reply(CH.CTRL, m, { ok: true }); }
    else if (m.t === 'screen:sources') mux.reply(CH.CTRL, m, { sources: sources() });
    else if (/^clipboard:/.test(m.t) && !permissions.clipboard) mux.replyError(CH.CTRL, m, 'You can only watch on this connection.');
    else if (m.t === 'clipboard:read') mux.reply(CH.CTRL, m, { text: (desktop ?? machine.desktops()[0]).clipboard });
    else if (m.t === 'clipboard:write') { for (const d of machine.desktops()) d.clipboard = String(m.text); mux.reply(CH.CTRL, m, { ok: true }); }
    else if (m.t === 'sysinfo') mux.reply(CH.CTRL, m, { info: device.info });
    else if (m.t === 'power') {
      if (!permissions.power) return mux.replyError(CH.CTRL, m, 'Locking and restarting is turned off on that computer.');
      mux.reply(CH.CTRL, m, { ok: true });
      onPower(m.action);
    }
  });

  mux.on('json:' + CH.INPUT, (ev) => {
    if (!ready || !permissions.control || !desktop) return;
    for (const e of Array.isArray(ev[0]) ? ev : [ev]) desktop.input(e);
  });

  // ------------------------------------------------------------------ shell
  mux.on('json:' + CH.TERM, (m) => {
    if (!ready || !permissions.terminal) return m.rid !== undefined && mux.replyError(CH.TERM, m, 'Shell access is turned off on that computer.');
    if (m.t === 'open') {
      mux.reply(CH.TERM, m, { ok: true, sid: m.sid });
      shells.set(m.sid, new DemoShell({
        machine: { ...machine, name: device.name, info: device.info },
        files: machine.files, shell: m.shell,
        write: (bytes) => mux.sendBin(CH.TERM, m.sid, bytes),
        onExit: (code) => { shells.delete(m.sid); mux.sendJson(CH.TERM, { t: 'exit', sid: m.sid, code }); },
      }));
    } else if (m.t === 'close') { shells.get(m.sid)?.kill(); shells.delete(m.sid); }
  });
  mux.on('bin:' + CH.TERM, (sid, bytes) => shells.get(sid)?.input(bytes));

  // ------------------------------------------------------------------ files
  mux.on('json:' + CH.FILES, async (m) => {
    const { files } = machine;
    if (!ready || !permissions.files) return m.rid !== undefined && mux.replyError(CH.FILES, m, 'File access is turned off on that computer.');
    try {
      if (m.t === 'drives') mux.reply(CH.FILES, m, { drives: [files.root], sep: files.sep, home: files.home, platform: device.platform });
      else if (m.t === 'list') mux.reply(CH.FILES, m, { path: files.resolve(m.path), items: files.list(m.path) });
      else if (m.t === 'mkdir') { files.mkdir(m.path); mux.reply(CH.FILES, m, { ok: true }); }
      else if (m.t === 'rename') { files.rename(m.from, m.to); mux.reply(CH.FILES, m, { ok: true }); }
      else if (m.t === 'delete') { files.remove(m.path); mux.reply(CH.FILES, m, { ok: true }); }
      else if (m.t === 'download:start') {
        const data = files.read(m.path);
        mux.reply(CH.FILES, m, { ok: true, sid: m.sid, size: data.length });
        for (let i = 0; i < data.length; i += CHUNK_SIZE) { mux.sendBin(CH.FILES, m.sid, data.subarray(i, i + CHUNK_SIZE)); await mux.drain(); }
        mux.sendJson(CH.FILES, { t: 'download:end', sid: m.sid });
      } else if (m.t === 'upload:start') { uploads.set(m.sid, { path: m.path, parts: [] }); mux.reply(CH.FILES, m, { ok: true, sid: m.sid }); }
      else if (m.t === 'upload:end') {
        const up = uploads.get(m.sid);
        uploads.delete(m.sid);
        if (!up) throw new Error('No active upload transfer.');
        files.write(up.path, new Uint8Array(await new Blob(up.parts).arrayBuffer()));
        mux.reply(CH.FILES, m, { ok: true });
      }
    } catch (e) { mux.replyError(CH.FILES, m, e.message); }
  });
  mux.on('bin:' + CH.FILES, (sid, chunk) => uploads.get(sid)?.parts.push(chunk.slice()));

  return { close: (reason) => mux.close(reason) };
}
