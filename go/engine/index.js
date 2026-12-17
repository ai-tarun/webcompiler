// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Go engine
   ----------------------------------------------------------------------------
   ENGINE API — the whole surface the UI may use:

     const engine = new GoEngine({ onOutput, onStatus, onInputRequest, onProgress });
     await engine.init();
     const result = await engine.run(source, { stdin });
     engine.feed(text);   engine.eof();   await engine.stop();   engine.dispose();
     engine.ready, engine.busy, engine.info

   How it works: the real Go toolchain (cmd/compile and cmd/link, Go 1.26.6,
   built for js/wasm) runs in a compile Worker that stays alive, so the two
   modules are compiled once per visit and only instantiated per Run. Standard
   library packages are fetched on demand the first time the compiler opens
   them. The module they produce runs in a second Worker created for each Run
   and thrown away afterwards, which is how Stop ends a runaway program.
   Standard input parks the program's goroutine and is fed from the page, so a
   program can ask for a line mid-run on any static host.
   ========================================================================== */

const COMPILE_WORKER_URL = new URL('./compile-worker.js', import.meta.url);
const RUN_WORKER_URL = new URL('./run-worker.js', import.meta.url);

const COMPILE_TIMEOUT_MS = 180000;
const RUN_DEADLINE_MS = 15000;
const INPUT_IDLE_MS = 30000;
const OUTPUT_LIMIT = 512 * 1024;

export class GoEngine {
  #compileWorker = null;
  #runWorker = null;
  #seq = 0;
  #pending = new Map();
  #ready = false;
  #busy = false;
  #onOutput;
  #onStatus;
  #onInputRequest;
  #onProgress;
  #timer = null;
  #finish = null;
  #sizes = null;
  #info = null;
  #waitingForInput = false;
  #queue = [];
  #outputBytes = 0;
  #truncated = false;

  constructor({ onOutput, onStatus, onInputRequest, onProgress } = {}) {
    this.#onOutput = onOutput;
    this.#onStatus = onStatus;
    this.#onInputRequest = onInputRequest;
    this.#onProgress = onProgress;
  }

  get ready() { return this.#ready; }
  get busy() { return this.#busy; }
  get info() {
    return {
      engine: this.#info ? this.#info.engine : 'Go toolchain (cmd/compile and cmd/link) on WebAssembly',
      runtime: 'Go to js/wasm, no server',
      sizes: this.#sizes,
    };
  }

  async init() {
    this.#onStatus?.('starting');
    this.#startCompileWorker();
    const ready = await this.#request({ type: 'init' }, COMPILE_TIMEOUT_MS);
    this.#sizes = ready.sizes || null;
    this.#info = { engine: 'Go ' + (ready.goVersion || '') + ' toolchain: cmd/compile and cmd/link', packages: ready.packages };
    this.#ready = true;
    this.#onStatus?.('ready');
    return { sizes: this.#sizes, goVersion: ready.goVersion, packages: ready.packages };
  }

  #startCompileWorker() {
    this.#compileWorker?.terminate();
    this.#compileWorker = new Worker(COMPILE_WORKER_URL, { name: 'webcompiler-go-compiler' });
    this.#compileWorker.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === 'phase') {
        this.#onStatus?.(data.phase === 'linking' ? 'linking' : data.phase === 'instantiating' ? 'warming' : 'compiling');
        return;
      }
      if (data.type === 'stdload') {
        this.#onProgress?.({ stage: 'stdload', bytes: data.bytes, count: data.count });
        return;
      }
      if (data.type === 'log') {
        console.log('[compiler worker] ' + data.text);
        return;
      }
      if (data.type === 'failed') {
        for (const entry of this.#pending.values()) {
          clearTimeout(entry.timer);
          entry.reject(new Error(data.error || 'the compiler failed to start'));
        }
        this.#pending.clear();
        return;
      }
      if (data.type !== 'compiled' && data.type !== 'ready') return;
      const entry = this.#pending.get(data.id);
      if (!entry) return;
      this.#pending.delete(data.id);
      clearTimeout(entry.timer);
      entry.resolve(data.type === 'ready' ? data : data.result);
    };
    this.#compileWorker.onerror = (event) => {
      const error = new Error(event.message || 'the compiler Worker crashed');
      for (const entry of this.#pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      this.#pending.clear();
    };
  }

  #request(message, timeoutMs) {
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error('the compiler did not answer in time'));
      }, timeoutMs || COMPILE_TIMEOUT_MS);
      this.#pending.set(id, { resolve, reject, timer });
      this.#compileWorker.postMessage({ ...message, id });
    });
  }

  async run(source, { stdin = '' } = {}) {
    if (!this.#ready) throw new Error('engine is not ready');
    if (this.#busy) throw new Error('engine is busy');
    this.#busy = true;
    this.#waitingForInput = false;
    this.#outputBytes = 0;
    this.#truncated = false;
    this.#queue = stdin ? stdin.replace(/\r\n/g, '\n').split('\n') : [];
    if (this.#queue.length && this.#queue[this.#queue.length - 1] === '') this.#queue.pop();
    const started = performance.now();
    try {
      let built;
      try {
        built = await this.#request({ type: 'compile', source }, COMPILE_TIMEOUT_MS);
      } catch (error) {
        if (error && error.stopped) {
          return {
            status: 'stopped',
            durationMs: performance.now() - started,
            diagnostics: [],
            error: { message: 'stopped by the visitor', detail: '' },
          };
        }
        throw error;
      }
      const compileMs = performance.now() - started;
      if (!built || !built.ok) {
        return {
          status: 'compile-error',
          durationMs: performance.now() - started,
          stage: built && built.stage,
          diagnostics: (built && built.diagnostics) || [],
          error: built && built.error ? { message: built.error.message } : null,
          stderr: built && built.stderr ? built.stderr : '',
          timings: (built && built.timings) || {},
        };
      }
      this.#onStatus?.('running');
      const runResult = await this.#execute(built);
      return {
        status: runResult.ok ? 'ok' : (runResult.status || 'error'),
        durationMs: performance.now() - started,
        compileMs,
        timings: {
          compile: built.timings.compile || 0,
          link: built.timings.link || 0,
          program: Math.max(0, performance.now() - started - compileMs),
        },
        diagnostics: built.diagnostics || [],
        error: runResult.error || null,
        truncated: this.#truncated || Boolean(runResult.truncated),
        fetchedBytes: built.fetchedBytes || 0,
        fetchedCount: built.fetchedCount || 0,
        wasmBytes: built.wasmBytes || 0,
      };
    } finally {
      this.#busy = false;
      this.#disarm();
      this.#onStatus?.('ready');
    }
  }

  #execute(built) {
    return new Promise((resolve) => {
      this.#finish = resolve;
      const worker = new Worker(RUN_WORKER_URL, { name: 'webcompiler-go-program' });
      this.#runWorker = worker;

      worker.onmessage = (event) => {
        const data = event.data || {};
        if (data.type === 'out') {
          if (this.#truncated) return;
          this.#outputBytes += data.text.length;
          if (this.#outputBytes > OUTPUT_LIMIT) {
            this.#truncated = true;
            this.#onOutput?.('\n# output limit reached (512 KB): the program was stopped\n', 'meta');
            this.#settle({ ok: false, status: 'stopped', error: { message: 'output limit reached', detail: 'a program that prints without end is stopped at 512 KB' } });
            return;
          }
          this.#onOutput?.(data.text, data.channel);
          return;
        }
        if (data.type === 'started') {
          this.#onStatus?.('running');
          return;
        }
        if (data.type === 'input') {
          const next = this.#queue.shift();
          if (next !== undefined) {
            this.#arm(INPUT_IDLE_MS);
            this.#onOutput?.(next + '\n', 'stdin');
            worker.postMessage({ type: 'feed', text: next });
            return;
          }
          this.#waitingForInput = true;
          this.#onInputRequest?.(true);
          this.#arm(INPUT_IDLE_MS);
          return;
        }
        if (data.type === 'inputdismissed') {
          this.#onInputRequest?.(false);
          return;
        }
        if (data.type === 'exit') {
          this.#onInputRequest?.(false);
          const code = data.code;
          this.#settle({
            ok: Boolean(data.ok),
            status: data.ok ? 'ok' : 'error',
            error: data.ok ? null : {
              message: data.message || (code ? 'the program exited with status ' + code : 'the program stopped'),
              detail: data.detail || '',
            },
          });
        }
      };
      worker.onerror = (event) => {
        this.#settle({
          ok: false,
          status: 'error',
          error: { message: event.message || 'the program Worker crashed', detail: '' },
        });
      };

      this.#arm(RUN_DEADLINE_MS);
      worker.postMessage({ type: 'run', wasm: built.wasm }, [built.wasm]);
    });
  }

  #settle(result) {
    const finish = this.#finish;
    this.#finish = null;
    this.#waitingForInput = false;
    this.#disarm();
    if (this.#runWorker) {
      this.#runWorker.terminate();
      this.#runWorker = null;
    }
    if (finish) finish(result);
  }

  #arm(ms) {
    this.#disarm();
    this.#timer = setTimeout(() => {
      const waiting = this.#waitingForInput;
      this.#settle({
        ok: false,
        status: 'timeout',
        error: {
          message: waiting
            ? `stopped after ${Math.round(ms / 1000)} s of waiting for input`
            : `stopped after ${Math.round(ms / 1000)} s without finishing`,
          detail: 'a compiled program cannot be interrupted from inside, so its Worker is replaced',
        },
      });
    }, ms);
  }

  #disarm() {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }

  feed(text) {
    if (!this.#runWorker) return false;
    this.#arm(INPUT_IDLE_MS);
    this.#runWorker.postMessage({ type: 'feed', text: text.replace(/\r?\n$/, '') });
    return true;
  }

  eof() {
    this.#runWorker?.postMessage({ type: 'eof' });
  }

  async stop() {
    if (this.#runWorker) {
      this.#settle({
        ok: false,
        status: 'stopped',
        error: { message: 'stopped by the visitor', detail: '' },
      });
      return this.#ready;
    }
    if (this.#busy) {
      for (const entry of this.#pending.values()) {
        clearTimeout(entry.timer);
        const error = new Error('stopped');
        error.stopped = true;
        entry.reject(error);
      }
      this.#pending.clear();
      this.#ready = false;
      this.#startCompileWorker();
      try {
        await this.init();
      } catch {
        this.#ready = false;
      }
    }
    return this.#ready;
  }

  dispose() {
    this.#disarm();
    this.#runWorker?.terminate();
    this.#runWorker = null;
    this.#compileWorker?.terminate();
    this.#compileWorker = null;
    this.#ready = false;
  }
}
