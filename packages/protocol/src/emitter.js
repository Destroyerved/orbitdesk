export class Emitter {
  constructor() { this._ev = new Map(); }
  on(name, fn) {
    if (!this._ev.has(name)) this._ev.set(name, new Set());
    this._ev.get(name).add(fn);
    return () => this.off(name, fn);
  }
  once(name, fn) {
    const off = this.on(name, (...a) => { off(); fn(...a); });
    return off;
  }
  off(name, fn) { this._ev.get(name)?.delete(fn); }
  emit(name, ...args) {
    for (const fn of [...(this._ev.get(name) || [])]) {
      try { fn(...args); } catch (e) { console.error(`[orbit] listener for "${name}" failed`, e); }
    }
  }
  wait(name, timeoutMs = 0) {
    return new Promise((resolve, reject) => {
      let t;
      const off = this.once(name, (v) => { clearTimeout(t); resolve(v); });
      if (timeoutMs) t = setTimeout(() => { off(); reject(new Error(`timed out waiting for ${name}`)); }, timeoutMs);
    });
  }
}
