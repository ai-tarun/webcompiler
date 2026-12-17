// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · TypeScript engine
   ----------------------------------------------------------------------------
   ENGINE API — this is the whole surface the UI is allowed to use:

     const engine = new TypeScriptEngine({ onOutput, onStatus, onProgress });
     await engine.init();
     const result = await engine.run(source, { stdin, live, strict, transpileOnly });
     engine.feed(text);        // one line of live stdin while a program waits
     engine.eof();             // end of live input
     await engine.stop();      // interrupt the run, replace the worker
     engine.dispose();         // terminal
     engine.ready, engine.info

   Nothing above this file knows how TypeScript is compiled or how JavaScript is
   executed. Swapping the compiler or the runtime is a change inside engine/.

   How it works:
     compile  a classic Worker loads the TypeScript compiler (engine/typescript.js)
              and type checks with the pinned lib files in engine/lib/. It returns
              JavaScript plus structured diagnostics.
     run      the emitted JavaScript goes to the QuickJS engine in engine/js/,
              which executes one script per run in a fresh context.
   ========================================================================== */

import { JavaScriptEngine } from './js/index.js';

const TS_WORKER_URL = new URL('./tsc-worker.js', import.meta.url);

/* A bounded shared ring buffer for live input, the same shape the other apps
   use. Only available on cross-origin isolated pages; without it the program
   reads the preloaded stdin text only. */
function ringWriter(buffer) {
  const ctrl = new Int32Array(buffer, 0, 4); // read, write, eof, reserved
  const buf = new Uint8Array(buffer, 16);
  const cap = buf.byteLength;
  const encoder = new TextEncoder();
  return {
    write(text) {
      const bytes = encoder.encode(text);
      if (Atomics.load(ctrl, 2)) return false;
      const read = Atomics.load(ctrl, 0);
      const write = Atomics.load(ctrl, 1);
      if (bytes.length > cap - (write - read)) return false;
      const start = write % cap;
      const first = Math.min(bytes.length, cap - start);
      buf.set(bytes.subarray(0, first), start);
      if (first < bytes.length) buf.set(bytes.subarray(first), 0);
      Atomics.store(ctrl, 1, write + bytes.length);
      Atomics.notify(ctrl, 1);
      return true;
    },
    eof() {
      Atomics.store(ctrl, 2, 1);
      Atomics.notify(ctrl, 1);
    },
  };
}

export class TypeScriptEngine {
  #js = new JavaScriptEngine();
  #worker = null;
  #seq = 0;
  #pending = new Map();
  #writer = null;
  #queue = [];
  #queuedEof = false;
  #idleTimer = null;
  #timedOut = false;
  #idleMs = 12000;
  #ready = false;
  #busy = false;
  #onOutput;
  #onStatus;
  #onProgress;

  constructor({ onOutput, onStatus, onProgress } = {}) {
    this.#onOutput = onOutput;
    this.#onStatus = onStatus;
    this.#onProgress = onProgress;
  }

  get ready() { return this.#ready; }
  get busy() { return this.#busy; }
  get info() {
    return {
      compiler: 'TypeScript 5.9.3',
      runtime: 'QuickJS / WebAssembly',
      libs: 'lib.es2020',
    };
  }

  async init() {
    this.#onStatus?.('starting');
    this.#spawn();
    await this.#request({ type: 'boot' });
    await this.#js.initialize();
    this.#ready = true;
    this.#onStatus?.('ready');
  }

  #spawn() {
    this.#worker?.terminate();
    this.#worker = new Worker(TS_WORKER_URL, { name: 'webcompiler-typescript' });
    this.#worker.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === 'progress') { this.#onProgress?.(data.done, data.total); return; }
      const entry = this.#pending.get(data.id);
      if (!entry) return;
      this.#pending.delete(data.id);
      if (data.ok) entry.resolve(data);
      else entry.reject(new Error(data.error || 'the compiler worker failed'));
    };
    this.#worker.onerror = (event) => {
      const error = new Error(event.message || 'the compiler worker crashed');
      for (const entry of this.#pending.values()) entry.reject(error);
      this.#pending.clear();
    };
  }

  #request(message) {
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ ...message, id });
    });
  }

  /* Compile only. Returns { js, diagnostics }. */
  async compile(source, { strict = true, transpileOnly = false } = {}) {
    if (!this.#ready && !this.#worker) throw new Error('engine is not initialised');
    const reply = await this.#request({ type: 'compile', source, strict, transpileOnly });
    return { js: reply.js, diagnostics: reply.diagnostics || [] };
  }

  /* Compile then run. */
  async run(source, { stdin = '', live = false, strict = true, transpileOnly = false, timeoutMs = 5000 } = {}) {
    if (!this.#ready) throw new Error('engine is not ready');
    if (this.#busy) throw new Error('engine is busy');
    this.#busy = true;
    this.#queue = [];
    this.#queuedEof = false;
    const started = performance.now();
    try {
      const compiled = await this.compile(source, { strict, transpileOnly });
      const diagnostics = compiled.diagnostics;
      const failed = diagnostics.some(d => d.severity === 'error');
      if (!compiled.js) {
        return {
          status: 'compile-error', stdout: '', stderr: '', diagnostics,
          durationMs: performance.now() - started, js: '',
          error: { kind: 'compile', message: 'the compiler produced no JavaScript' },
        };
      }
      // Live input is only wired up when the program can actually ask for it,
      // so a program that never reads input still gets a hard deadline.
      const wantsInput = /\breadline\b/.test(compiled.js);
      let interactive;
      if (live && wantsInput && typeof SharedArrayBuffer === 'function' && self.crossOriginIsolated) {
        const buffer = new SharedArrayBuffer(16 + 65536);
        this.#writer = ringWriter(buffer);
        // Lines typed before the program reached its first read are held and
        // delivered here, so a fast visitor never loses keystrokes.
        for (const line of this.#queue) this.#writer.write(line);
        this.#queue = [];
        if (this.#queuedEof) this.#writer.eof();
        interactive = {
          buffer,
          stdin,
          onStream: (channel, text) => this.#onOutput?.(text, channel),
        };
      } else if (stdin) {
        interactive = { buffer: null, stdin };
      }
      this.#timedOut = false;
      this.#arm();
      const result = await this.#js.run({
        source: compiled.js,
        filename: 'main.js',
        timeoutMs,
        ...(interactive ? { interactive } : {}),
      });
      if (this.#timedOut) {
        return {
          status: 'timeout',
          stdout: '', stderr: '', diagnostics, js: compiled.js, durationMs: performance.now() - started,
          error: { kind: 'timeout', message: `stopped after ${Math.round(this.#idleMs / 1000)} s without input or output` },
        };
      }
      return {
        ...result,
        js: compiled.js,
        diagnostics,
        hasTypeErrors: failed,
        durationMs: performance.now() - started,
      };
    } finally {
      this.#disarm();
      this.#writer = null;
      this.#busy = false;
    }
  }

  /* Idle watchdog: an interactive program is allowed to wait, but not to spin.
     The clock resets every time the visitor sends a line. */
  #arm() {
    this.#disarm();
    this.#idleTimer = setTimeout(() => {
      this.#timedOut = true;
      this.#js.cancel().catch(() => {});
    }, this.#idleMs);
  }

  #disarm() {
    if (this.#idleTimer) { clearTimeout(this.#idleTimer); this.#idleTimer = null; }
  }

  feed(text) {
    if (this.#writer) this.#arm();
    if (!this.#writer) {
      if (!this.#busy) return false;
      this.#queue.push(text);
      return true;
    }
    return this.#writer.write(text);
  }

  eof() {
    if (!this.#writer) { this.#queuedEof = true; return; }
    this.#writer.eof();
  }

  async stop() {
    this.#writer?.eof();
    this.#writer = null;
    try { await this.#js.cancel(); } catch { /* the rejection is the engine's report */ }
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (this.#js.isReady()) return true;
      await new Promise(r => setTimeout(r, 200));
    }
    return false;
  }

  dispose() {
    this.#worker?.terminate();
    this.#worker = null;
    this.#js.dispose();
    this.#ready = false;
  }
}
