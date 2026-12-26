// An in-memory disk. The shell, the file manager and the desktop all share it.
const utf8 = new TextEncoder();
const text = new TextDecoder();

export class DemoFiles {
  /** @param tree nested object: strings are files, objects are folders */
  constructor({ windows, home, tree }) {
    this.windows = windows;
    this.sep = windows ? '\\' : '/';
    this.root = windows ? 'C:\\' : '/';
    this.home = home;
    this.top = this._build(tree, Date.now() - 6 * 864e5);
    this.listeners = new Set();
  }

  _build(tree, mtime) {
    const dir = { dir: true, kids: new Map(), mtime };
    let i = 0;
    for (const [name, v] of Object.entries(tree)) {
      const t = mtime + (++i) * 47 * 60e3;
      dir.kids.set(name, typeof v === 'string' ? { dir: false, data: utf8.encode(v), mtime: t } : this._build(v, t));
    }
    return dir;
  }

  /** Absolute, normalised path. Accepts both slashes, `~`, `.` and `..`. */
  resolve(p, cwd = this.home) {
    p = String(p || '').trim();
    if (p === '~' || /^~[\\/]/.test(p)) p = this.home + p.slice(1);
    const absolute = this.windows ? /^([a-z]:)?[\\/]/i.test(p) || /^[a-z]:$/i.test(p) : p.startsWith('/');
    const parts = [];
    for (const part of `${absolute ? '' : cwd + this.sep}${p}`.split(this.windows ? /[\\/]+/ : /\/+/)) {
      if (!part || part === '.' || (this.windows && /^[a-z]:$/i.test(part))) continue;
      if (part === '..') parts.pop(); else parts.push(part);
    }
    return this.root + parts.join(this.sep);
  }

  _parts(p) { return this.resolve(p).slice(this.root.length).split(this.sep).filter(Boolean); }

  _kid(dir, name) {
    if (!dir?.dir) return null;
    if (!this.windows) return dir.kids.has(name) ? name : null;
    return [...dir.kids.keys()].find((k) => k.toLowerCase() === name.toLowerCase()) ?? null;
  }

  node(p) {
    let n = this.top;
    for (const part of this._parts(p)) {
      const k = this._kid(n, part);
      if (k === null) return null;
      n = n.kids.get(k);
    }
    return n;
  }

  _need(p) {
    const n = this.node(p);
    if (!n) throw new Error(`No such file or folder: ${this.resolve(p)}`);
    return n;
  }

  _parent(p) {
    const parts = this._parts(p);
    const name = parts.pop();
    if (!name) throw new Error('That is the root folder.');
    const dir = this._need(this.root + parts.join(this.sep));
    if (!dir.dir) throw new Error('Not a folder.');
    return { dir, name: this._kid(dir, name) ?? name };
  }

  _changed() { for (const fn of this.listeners) fn(); }

  list(p) {
    const n = this._need(p);
    if (!n.dir) throw new Error('Not a folder.');
    const base = this.resolve(p);
    return [...n.kids].map(([name, k]) => ({
      name, path: this.resolve(name, base), isDir: k.dir, size: k.dir ? 0 : k.data.length, mtime: k.mtime,
    })).sort((a, b) => b.isDir - a.isDir || a.name.localeCompare(b.name));
  }

  read(p) {
    const n = this._need(p);
    if (n.dir) throw new Error('That is a folder.');
    return n.data;
  }
  readText(p) { return text.decode(this.read(p)); }

  write(p, data) {
    const { dir, name } = this._parent(p);
    if (dir.kids.get(name)?.dir) throw new Error('A folder with that name exists.');
    dir.kids.set(name, { dir: false, data: typeof data === 'string' ? utf8.encode(data) : data, mtime: Date.now() });
    this._changed();
  }

  mkdir(p) {
    const { dir, name } = this._parent(p);
    if (dir.kids.has(name)) throw new Error('That name is already taken.');
    dir.kids.set(name, { dir: true, kids: new Map(), mtime: Date.now() });
    this._changed();
  }

  remove(p) {
    this._need(p);
    const { dir, name } = this._parent(p);
    dir.kids.delete(name);
    this._changed();
  }

  rename(from, to) {
    const n = this._need(from);
    const a = this._parent(from);
    const b = this._parent(to);
    if (b.dir.kids.has(b.name) && b.dir.kids.get(b.name) !== n) throw new Error('That name is already taken.');
    if (this.resolve(to).startsWith(this.resolve(from) + this.sep)) throw new Error('A folder cannot be moved into itself.');
    a.dir.kids.delete(a.name);
    b.dir.kids.set(b.name === a.name ? this._parts(to).pop() : b.name, n);
    this._changed();
  }
}
