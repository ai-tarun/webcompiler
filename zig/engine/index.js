// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Zig engine
   ----------------------------------------------------------------------------
   ENGINE API — the whole surface the UI may use:

     const engine = new ZigEngine({ onOutput, onStatus, onInput, onNoInput });
     await engine.init();                       // warm the compiler
     const result = await engine.run(source, { stdin, live });
     engine.feed(line);   engine.eof();   engine.stop();   engine.dispose();
     engine.ready, engine.busy, engine.info

   run() compiles in one worker and runs the result in a second, fresh one:

     { status: 'ok' | 'error' | 'timeout' | 'stopped',
       phase: 'compile' | 'run',
       stdout, stderr, exitCode, trapped,
       diagnostics: [{ line, column, severity, message }],
       compileMs, durationMs, totalMs,
       error: { message } | undefined }

   The compiler worker is long lived and keeps Zig's build cache in memory, so
   the second run of a program is much quicker than the first. The run worker
   is created per run, which is what makes Stop and the deadline cheap: it is
   terminated, and the compiler is untouched.
   ========================================================================== */

const COMPILE_WORKER_URL = new URL('./zig-worker.js', import.meta.url);
const RUN_WORKER_URL = new URL('./run-worker.js', import.meta.url);

const INPUT_BYTES = 65536;
const IDLE_MS = 12000;
const COMPILE_MS = 90000;

const DIAGNOSTIC = /^(?:\.\/)?main\.zig:(\d+):(\d+): (error|note|warning): (.*)$/;

export function parseDiagnostics(stderr) {
  const found = [];
  for (const raw of String(stderr || '').split('\n')) {
    const match = DIAGNOSTIC.exec(raw.trim());
    if (match) {
      found.push({
        line: Number(match[1]),
        column: Number(match[2]),
        severity: match[3],
        message: match[4],
      });
    }
  }
  return found;
}

export class ZigEngine {
  #compileWorker = null;
  #runWorker = null;
  #seq = 0;
  #pending = new Map();
  #ready = false;
  #busy = false;
  #buffer = null;
  #writer = null;
  #idleTimer = null;
  #finishRun = null;
  #stopCompile = null;
  #handlers;

  constructor(handlers = {}) {
    this.#handlers = handlers;
  }

  get ready() { return this.#ready; }
  get busy() { return this.#busy; }
  get info() {
    return { engine: 'webcompiler Zig', runtime: 'Zig 0.17.0 compiler and standard library, WebAssembly' };
  }

  async init() {
    this.#handlers.onStatus?.('starting');
    await this.#startCompiler();
    this.#ready = true;
    this.#handlers.onStatus?.('ready');
  }

  #startCompiler() {
    this.#compileWorker?.terminate();
    const worker = new Worker(COMPILE_WORKER_URL, { type: 'module', name: 'webcompiler-zig-compiler' });
    this.#compileWorker = worker;

    return new Promise((resolve, reject) => {
      const fail = (message) => {
        worker.terminate();
        if (this.#compileWorker === worker) this.#compileWorker = null;
        reject(new Error(message));
      };
      worker.onmessage = (event) => {
        const data = event.data || {};
        if (data.type === 'status') {
          this.#handlers.onStatus?.('loading', data.text);
          return;
        }
        if (data.type === 'ready') { resolve(); return; }
        if (data.type === 'failed') { fail(data.message || 'the compiler failed to load'); return; }
        const entry = this.#pending.get(data.type === 'compiled' ? 'compile' : '');
        if (entry) entry(data);
      };
      worker.onerror = (event) => fail(event.message || 'the compiler worker crashed');
      worker.postMessage({ type: 'warm' });
    });
  }

  #compile(source) {
    return new Promise((resolve) => {
      const worker = this.#compileWorker;
      if (!worker) { resolve({ ok: false, stderr: 'the compiler is not running' }); return; }
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.#pending.delete('compile');
        this.#stopCompile = null;
        resolve(value);
      };
      const timer = setTimeout(() => {
        finish({ ok: false, stderr: `the compiler did not finish within ${Math.round(COMPILE_MS / 1000)} s` });
        this.#restartCompiler();
      }, COMPILE_MS);

      this.#pending.set('compile', finish);
      this.#stopCompile = () => finish({ ok: false, stderr: 'compilation was stopped' });
      worker.postMessage({ type: 'compile', source });
    });
  }

  async #restartCompiler() {
    this.#ready = false;
    try {
      await this.#startCompiler();
      this.#ready = true;
    } catch {
      this.#ready = false;
    }
    this.#handlers.onStatus?.(this.#ready ? 'ready' : 'failed');
  }

  async run(source, { stdin = '', live = false, deadlineMs = IDLE_MS } = {}) {
    if (!this.#ready) throw new Error('the engine is not ready');
    if (this.#busy) throw new Error('a program is already running');
    this.#busy = true;
    const started = performance.now();
    this.#handlers.onStatus?.('compiling');

    try {
      const compiled = await this.#compile(source);
      if (!compiled.ok) {
        return {
          status: 'error',
          phase: 'compile',
          stdout: '',
          stderr: compiled.stderr || '',
          exitCode: 1,
          trapped: false,
          diagnostics: parseDiagnostics(compiled.stderr),
          compileMs: compiled.ms || 0,
          durationMs: 0,
          totalMs: Math.round(performance.now() - started),
          error: { message: 'the compiler rejected this program' },
        };
      }

      this.#handlers.onStatus?.('running');
      const result = await this.#execute(compiled.wasm, { stdin, live, deadlineMs });
      return {
        ...result,
        phase: 'run',
        compileMs: compiled.ms || 0,
        totalMs: Math.round(performance.now() - started),
      };
    } finally {
      this.#busy = false;
      this.#buffer = null;
      this.#writer = null;
      this.#handlers.onStatus?.(this.#ready ? 'ready' : 'failed');
    }
  }

  #execute(wasm, { stdin, live, deadlineMs }) {
    const buffer = live ? this.#makeBuffer() : null;
    const worker = new Worker(RUN_WORKER_URL, { type: 'module', name: 'webcompiler-zig-run' });
    this.#runWorker = worker;

    let stdout = '';
    let stderr = '';

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        this.#disarm();
        this.#finishRun = null;
        worker.terminate();
        if (this.#runWorker === worker) this.#runWorker = null;
        resolve({ stdout, stderr, ...result });
      };
      this.#finishRun = finish;

      worker.onmessage = (event) => {
        const data = event.data || {};
        switch (data.type) {
          case 'out':
            stdout += data.text;
            this.#handlers.onOutput?.(data.text, 'stdout');
            this.#arm(deadlineMs);
            break;
          case 'err':
            stderr += data.text;
            this.#handlers.onOutput?.(data.text, 'stderr');
            this.#arm(deadlineMs);
            break;
          case 'input':
            this.#disarm();
            this.#handlers.onInput?.();
            break;
          case 'no-input':
            this.#handlers.onNoInput?.();
            break;
          case 'exit':
            finish({
              status: data.trapped ? 'error' : 'ok',
              exitCode: data.code,
              trapped: Boolean(data.trapped),
              durationMs: data.ms || 0,
              error: data.trapped
                ? { message: 'the program stopped with a Zig panic or trap' }
                : undefined,
            });
            break;
          default:
            break;
        }
      };

      worker.onerror = (event) => {
        finish({
          status: 'error',
          exitCode: 1,
          trapped: true,
          durationMs: 0,
          error: { message: event.message || 'the run worker crashed' },
        });
      };

      this.#arm(deadlineMs);
      worker.postMessage({ type: 'run', wasm, buffer, stdinText: stdin }, [wasm]);
    });
  }

  #makeBuffer() {
    if (typeof SharedArrayBuffer !== 'function' || !self.crossOriginIsolated) return null;
    if (!this.#buffer) {
      this.#buffer = new SharedArrayBuffer(16 + INPUT_BYTES);
      this.#writer = ringWriter(this.#buffer);
    }
    return this.#buffer;
  }

  feed(text) {
    if (!this.#writer) return false;
    const ok = this.#writer.write(text);
    if (ok) this.#arm(IDLE_MS);
    return ok;
  }

  eof() {
    this.#writer?.eof();
  }

  stop() {
    this.#stopCompile?.();
    this.eof();
    if (this.#finishRun) {
      this.#finishRun({
        status: 'stopped',
        exitCode: null,
        trapped: false,
        durationMs: 0,
        error: { message: 'stopped' },
      });
    }
    return true;
  }

  /* The watchdog. A worker parked in Atomics.wait cannot read a message, so a
     run that stops responding is ended by terminating it. */
  #arm(deadlineMs) {
    this.#disarm();
    this.#idleTimer = setTimeout(() => {
      const finish = this.#finishRun;
      if (!finish) return;
      finish({
        status: 'timeout',
        exitCode: null,
        trapped: false,
        durationMs: 0,
        error: { message: `stopped after ${Math.round(deadlineMs / 1000)} s without output or input` },
      });
    }, deadlineMs);
  }

  #disarm() {
    if (this.#idleTimer) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = null;
    }
  }

  dispose() {
    this.#disarm();
    this.#compileWorker?.terminate();
    this.#runWorker?.terminate();
    this.#compileWorker = null;
    this.#runWorker = null;
    this.#ready = false;
    this.#busy = false;
  }
}

/* The main thread's side of the input ring: ctrl[0] read, ctrl[1] write,
   ctrl[2] end of input, then the bytes. */
function ringWriter(buffer) {
  const ctrl = new Int32Array(buffer, 0, 4);
  const bytes = new Uint8Array(buffer, 16);
  const capacity = bytes.length;
  const encoder = new TextEncoder();
  return {
    write(text) {
      const encoded = encoder.encode(text);
      if (Atomics.load(ctrl, 2)) return false;
      const read = Atomics.load(ctrl, 0);
      const write = Atomics.load(ctrl, 1);
      if (encoded.length > capacity - (write - read)) return false;
      const start = write % capacity;
      const first = Math.min(encoded.length, capacity - start);
      bytes.set(encoded.subarray(0, first), start);
      if (first < encoded.length) bytes.set(encoded.subarray(first), 0);
      Atomics.store(ctrl, 1, write + encoded.length);
      Atomics.notify(ctrl, 1);
      return true;
    },
    eof() {
      Atomics.store(ctrl, 2, 1);
      Atomics.notify(ctrl, 1);
    },
  };
}
