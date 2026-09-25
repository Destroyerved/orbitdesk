// HostSession — NOT IMPLEMENTED YET.
//
// This module is intentionally a stub. It is the piece that turns an incoming
// session request into a live remote session on this PC. See docs/PLAN.md,
// milestone M3 ("Host session engine"), for its responsibilities and the
// protocol it must speak (docs/PROTOCOL.md).
//
// Until it is implemented the host still links to your account, shows as online
// in the dashboard and reports system stats — but every connection attempt is
// refused cleanly.

export class HostSession {
  constructor(msg, ctx) {
    this.sid = msg.sid;
    this.from = msg.from || {};
    this.purpose = msg.purpose || 'desktop';
    this.ctx = ctx;
    this.ready = false;
  }

  describe() {
    return { sid: this.sid, email: this.from.email, purpose: this.purpose, started: Date.now(), control: false, transport: 'relay' };
  }

  configChanged() {}

  close() {}

  async run() {
    this.ctx.ipc.send('engine:history', {
      ts: Date.now(), event: 'refused', email: this.from.email, ip: this.from.ip, purpose: this.purpose,
      detail: { reason: 'session engine not implemented (docs/PLAN.md M3)' },
    });
    throw new Error('HostSession is not implemented yet — see docs/PLAN.md (M3).');
  }
}
