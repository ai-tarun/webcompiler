// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Go engine · in-memory file system
   ----------------------------------------------------------------------------
   The Go runtime for js/wasm talks to a Node-shaped `fs` object, so the page
   supplies one backed by memory. Two things make it useful here:

     - compile.wasm and link.wasm read and write ordinary files through it,
       which is how a source file becomes a WebAssembly module in the tab;
     - /goroot/pkg/<import path>.a files are fetched from this folder the first
       time the compiler opens them, so a hello-world run downloads only the
       standard-library packages it imports, not all of them.

   Loaded before wasm_exec.js: that script installs its own placeholder `fs`
   only when the page has not provided one.
   ========================================================================== */

(function () {
  'use strict';

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const files = new Map(); // path -> { data: Uint8Array, mode: number, mtime: number }
  const dirs = new Set(['/']);
  const fds = new Map();
  let nextFd = 3;

  let packages = new Set();
  let packageBase = null;
  const inflight = new Map();
  let outputSink = null;
  let fetchedBytes = 0;
  let fetchedCount = 0;
  let onFetch = null;

  const S_IFREG = 0o100000;
  const S_IFDIR = 0o040000;

  function errno(code, message) {
    const error = new Error(message || code);
    error.code = code;
    return error;
  }

  function normalise(input) {
    if (input === undefined || input === null) return '/';
    let path = String(input).replace(/\\/g, '/');
    if (!path.startsWith('/')) path = '/' + path;
    const out = [];
    for (const part of path.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') out.pop();
      else out.push(part);
    }
    return '/' + out.join('/');
  }

  function dirOf(path) {
    const cut = path.lastIndexOf('/');
    return cut <= 0 ? '/' : path.slice(0, cut);
  }

  function ensureDir(path) {
    const dir = dirOf(path);
    if (dir === '/' || dirs.has(dir)) return;
    ensureDir(dir);
    dirs.add(dir);
  }

  function statOf(path, isDir, size, mode, mtime) {
    const st = {
      dev: 1,
      ino: hash(path),
      mode: (isDir ? S_IFDIR | 0o755 : S_IFREG | 0o644),
      nlink: 1,
      uid: 1000,
      gid: 1000,
      rdev: 0,
      size: size,
      blksize: 4096,
      blocks: Math.ceil(size / 512),
      atimeMs: mtime,
      mtimeMs: mtime,
      ctimeMs: mtime,
      birthtimeMs: mtime,
      isDirectory() { return isDir; },
      isFile() { return !isDir; },
      isSymbolicLink() { return false; },
    };
    if (mode) st.mode = mode;
    return st;
  }

  function hash(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(h) || 1;
  }

  function statPath(path) {
    const file = files.get(path);
    if (file) return statOf(path, false, file.data.length, file.mode, file.mtime);
    if (dirs.has(path)) return statOf(path, true, 0, 0, Date.now());
    return null;
  }

  /* ---- lazy standard library ---- */

  function packagePathFor(path) {
    if (!packageBase || !path.startsWith('/goroot/pkg/')) return null;
    const rel = path.slice('/goroot/pkg/'.length);
    if (!rel.endsWith('.a')) return null;
    const pkg = rel.slice(0, -2);
    return packages.has(pkg) ? pkg : null;
  }

  function load(path) {
    if (inflight.has(path)) return inflight.get(path);
    const pkg = packagePathFor(path);
    if (!pkg) return Promise.reject(errno('ENOENT', path + ': no such file'));
    const url = packageBase + pkg + '.a';
    const job = fetch(url).then((response) => {
      if (!response.ok) throw errno('ENOENT', url + ': ' + response.status);
      return response.arrayBuffer();
    }).then((buffer) => {
      const data = new Uint8Array(buffer);
      files.set(path, { data: data, mode: 0, mtime: Date.now() });
      ensureDir(path);
      fetchedBytes += data.length;
      fetchedCount += 1;
      if (onFetch) onFetch({ bytes: fetchedBytes, count: fetchedCount, path: path });
      inflight.delete(path);
      return data;
    }, (error) => {
      inflight.delete(path);
      throw error;
    });
    inflight.set(path, job);
    return job;
  }

  function withFile(path, callback, action) {
    const file = files.get(path);
    if (file) return action(file);
    if (packagePathFor(path)) {
      load(path).then((data) => action(files.get(path) || { data: data, mode: 0, mtime: Date.now() }),
        (error) => callback(error));
      return;
    }
    callback(errno('ENOENT', path + ': no such file or directory'));
  }

  /* ---- the fs object the Go runtime calls ---- */

  const constants = {
    O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128,
    O_TRUNC: 512, O_APPEND: 1024, O_SYNC: 4096, O_DIRECTORY: 65536,
  };

  const fs = {
    constants: constants,

    open(path, flags, mode, callback) {
      const target = normalise(path);
      const write = (flags & (constants.O_WRONLY | constants.O_RDWR)) !== 0;
      const create = (flags & constants.O_CREAT) !== 0;
      const truncate = (flags & constants.O_TRUNC) !== 0;
      const exclusive = (flags & constants.O_EXCL) !== 0;
      const append = (flags & constants.O_APPEND) !== 0;

      const finish = (file) => {
        if (exclusive && create) return callback(errno('EEXIST', target + ': file exists'));
        if (!file && !create) return callback(errno('ENOENT', target + ': no such file or directory'));
        if (!file) {
          files.set(target, { data: new Uint8Array(0), mode: 0, mtime: Date.now() });
          ensureDir(target);
        } else if (truncate) {
          file.data = new Uint8Array(0);
        }
        const fd = nextFd++;
        fds.set(fd, { path: target, pos: 0, append: append, write: write });
        callback(null, fd);
      };

      if (dirs.has(target)) {
        if (create) return callback(errno('EISDIR', target + ': is a directory'));
        const fd = nextFd++;
        fds.set(fd, { path: target, pos: 0, dir: true, write: false });
        return callback(null, fd);
      }
      const existing = files.get(target);
      if (existing || !packagePathFor(target)) return finish(existing || null);
      load(target).then(() => finish(files.get(target) || null), (error) => callback(error));
    },

    close(fd, callback) {
      if (fd > 2) fds.delete(fd);
      callback(null);
    },

    read(fd, buffer, offset, length, position, callback) {
      const handle = fds.get(fd);
      if (!handle) return callback(errno('EBADF', 'bad file descriptor ' + fd));
      const file = files.get(handle.path);
      if (!file) return callback(errno('EBADF', 'no open file for ' + handle.path));
      const start = (position === null || position === undefined) ? handle.pos : position;
      const available = Math.max(0, file.data.length - start);
      const count = Math.min(length, available);
      if (count > 0) buffer.set(file.data.subarray(start, start + count), offset);
      if (position === null || position === undefined) handle.pos = start + count;
      callback(null, count);
    },

    write(fd, buffer, offset, length, position, callback) {
      if (fd === 1 || fd === 2) {
        if (outputSink && length > 0) outputSink(fd === 2 ? 'stderr' : 'stdout', buffer.subarray(offset, offset + length));
        return callback(null, length);
      }
      const handle = fds.get(fd);
      if (!handle) return callback(errno('EBADF', 'bad file descriptor ' + fd));
      const file = files.get(handle.path);
      if (!file) return callback(errno('EBADF', 'no open file for ' + handle.path));
      const start = handle.append ? file.data.length : ((position === null || position === undefined) ? handle.pos : position);
      const end = start + length;
      if (end > file.data.length) {
        const grown = new Uint8Array(end);
        grown.set(file.data);
        file.data = grown;
      }
      file.data.set(buffer.subarray(offset, offset + length), start);
      file.mtime = Date.now();
      if (position === null || position === undefined) handle.pos = end;
      callback(null, length);
    },

    /* The runtime's own writes (panic messages, print from the runtime) go
       through the synchronous call, because they must not allocate. */
    writeSync(fd, buffer) {
      const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer.buffer || buffer, buffer.byteOffset || 0, buffer.byteLength || buffer.length);
      if (fd === 1 || fd === 2) {
        if (outputSink) outputSink(fd === 2 ? 'stderr' : 'stdout', bytes);
        return bytes.length;
      }
      const handle = fds.get(fd);
      if (!handle) return 0;
      const file = files.get(handle.path);
      if (!file) return 0;
      const start = handle.append ? file.data.length : handle.pos;
      const end = start + bytes.length;
      if (end > file.data.length) {
        const grown = new Uint8Array(end);
        grown.set(file.data);
        file.data = grown;
      }
      file.data.set(bytes, start);
      handle.pos = end;
      return bytes.length;
    },

    readSync(fd, buffer, offset, length, position) {
      return 0;
    },

    fstat(fd, callback) {
      if (fd === 1 || fd === 2) return callback(null, statOf('/dev/stdout', false, 0, 0, Date.now()));
      const handle = fds.get(fd);
      if (!handle) return callback(errno('EBADF', 'bad file descriptor ' + fd));
      const st = statPath(handle.path);
      if (!st) return callback(errno('ENOENT', handle.path));
      callback(null, st);
    },

    stat(path, callback) {
      const target = normalise(path);
      const st = statPath(target);
      if (st) return callback(null, st);
      withFile(target, callback, () => callback(null, statPath(target)));
    },

    lstat(path, callback) {
      fs.stat(path, callback);
    },

    readdir(path, callback) {
      const target = normalise(path);
      if (!dirs.has(target)) return callback(errno('ENOENT', target + ': no such directory'));
      const prefix = target === '/' ? '/' : target + '/';
      const names = new Set();
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split('/')[0]);
      }
      for (const key of dirs) {
        if (key.startsWith(prefix) && key !== target) names.add(key.slice(prefix.length).split('/')[0]);
      }
      callback(null, Array.from(names));
    },

    mkdir(path, mode, callback) {
      const target = normalise(path);
      if (dirs.has(target) || files.has(target)) return callback(errno('EEXIST', target + ': file exists'));
      dirs.add(target);
      ensureDir(target);
      callback(null);
    },

    rmdir(path, callback) {
      const target = normalise(path);
      if (!dirs.has(target)) return callback(errno('ENOENT', target + ': no such directory'));
      dirs.delete(target);
      callback(null);
    },

    unlink(path, callback) {
      const target = normalise(path);
      if (!files.has(target)) return callback(errno('ENOENT', target + ': no such file'));
      files.delete(target);
      callback(null);
    },

    rename(from, to, callback) {
      const source = normalise(from);
      const target = normalise(to);
      const file = files.get(source);
      if (!file) return callback(errno('ENOENT', source + ': no such file'));
      files.delete(source);
      files.set(target, file);
      ensureDir(target);
      callback(null);
    },

    truncate(path, length, callback) {
      const target = normalise(path);
      const file = files.get(target);
      if (!file) return callback(errno('ENOENT', target + ': no such file'));
      const grown = new Uint8Array(length);
      grown.set(file.data.subarray(0, Math.min(length, file.data.length)));
      file.data = grown;
      callback(null);
    },

    ftruncate(fd, length, callback) {
      const handle = fds.get(fd);
      if (!handle) return callback(errno('EBADF', 'bad file descriptor ' + fd));
      fs.truncate(handle.path, length, callback);
    },

    fsync(fd, callback) { callback(null); },
    fdatasync(fd, callback) { callback(null); },
    chmod(path, mode, callback) { callback(null); },
    fchmod(fd, mode, callback) { callback(null); },
    chown(path, uid, gid, callback) { callback(null); },
    fchown(fd, uid, gid, callback) { callback(null); },
    lchown(path, uid, gid, callback) { callback(null); },
    utimes(path, atime, mtime, callback) { callback(null); },
    lutimes(path, atime, mtime, callback) { callback(null); },
    readlink(path, callback) { callback(errno('EINVAL', path + ': not a symlink')); },
    symlink(target, path, callback) { callback(errno('ENOSYS', 'symlinks are not supported here')); },
    link(existing, path, callback) { callback(errno('ENOSYS', 'hard links are not supported here')); },
  };

  globalThis.fs = fs;
  globalThis.path = {
    resolve() {
      let last = '/';
      for (let i = 0; i < arguments.length; i++) last = normalise(arguments[i]);
      return last;
    },
    normalize: normalise,
    dirname: dirOf,
    join() {
      return normalise(Array.prototype.slice.call(arguments).join('/'));
    },
  };

  /* ---- the small API the engine uses ---- */

  globalThis.__vfs = {
    constants: constants,

    setPackages(list, baseUrl, fetchHook) {
      packages = new Set(list);
      packageBase = baseUrl;
      onFetch = fetchHook || null;
    },

    setOutputSink(sink) {
      outputSink = sink;
    },

    writeFile(path, contents) {
      const target = normalise(path);
      const data = typeof contents === 'string' ? encoder.encode(contents) : contents;
      files.set(target, { data: data, mode: 0, mtime: Date.now() });
      ensureDir(target);
    },

    readFile(path) {
      const file = files.get(path) || files.get(normalise(path));
      return file ? file.data : null;
    },

    remove(path) {
      files.delete(normalise(path));
    },

    exists(path) {
      return files.has(normalise(path)) || dirs.has(normalise(path));
    },

    stats() {
      let total = 0;
      for (const file of files.values()) total += file.data.length;
      return { files: files.size, bytes: total, fetchedBytes: fetchedBytes, fetchedCount: fetchedCount };
    },

    resetFetchCounters() {
      fetchedBytes = 0;
      fetchedCount = 0;
    },

    decode(buffer) {
      return decoder.decode(buffer);
    },
  };
})();
