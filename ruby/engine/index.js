// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Ruby 3.4 engine
   ----------------------------------------------------------------------------
   ENGINE API — the whole surface the UI may use:

     const engine = new RubyEngine({ onOutput, onInputNeeded, onStatus });
     await engine.init();
     const result = await engine.run(source);
     engine.feed(line);   engine.eof();   await engine.stop();   engine.dispose();
     engine.ready, engine.info

   Input is asked for while the program runs. Ruby's reads are parked on a
   JavaScript promise: the Worker reports `input-needed`, the page shows the bar,
   and `feed()` resolves that promise so the same program continues. No shared
   buffer and no cross origin headers are involved, so this works on every host.

   Ruby is synchronous inside the Worker except at those awaits, so a runaway
   program is stopped by replacing the Worker, and the deadline is a terminate.
   ========================================================================== */

const WORKER_URL = new URL('./ruby-worker.js', import.meta.url);

export class RubyEngine {
  #worker = null;
  #seq = 0;
  #pending = new Map();
  #ready = false;
  #busy = false;
  #timer = null;
  #timedOut = false;
  #idleMs = 15000;
  #onOutput;
  #onInputNeeded;
  #onStatus;

  constructor({ onOutput, onInputNeeded, onStatus } = {}) {
    this.#onOutput = onOutput;
    this.#onInputNeeded = onInputNeeded;
    this.#onStatus = onStatus;
  }

  get ready() { return this.#ready; }
  get busy() { return this.#busy; }
  get info() { return { engine: 'Ruby 3.4 (ruby.wasm)', runtime: 'CRuby / WebAssembly' }; }

  async init() {
    this.#onStatus?.('starting');
    await this.#startWorker();
    this.#ready = true;
    this.#onStatus?.('ready');
  }

  #startWorker() {
    this.#worker?.terminate();
    this.#worker = new Worker(WORKER_URL, { type: 'module', name: 'webcompiler-ruby' });
    this.#worker.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === 'out') { this.#onOutput?.(data.text, 'stdout'); this.#arm(); return; }
      if (data.type === 'err') { this.#onOutput?.(data.text, 'stderr'); return; }
      if (data.type === 'debug') { console.log('[ruby-worker]', data.text); return; }
      if (data.type === 'input-needed') { this.#onInputNeeded?.(true); this.#arm(); return; }
      if (data.type === 'input-done') { this.#onInputNeeded?.(false); return; }
      const entry = this.#pending.get(data.id);
      if (!entry) return;
      this.#pending.delete(data.id);
      if (data.ok) entry.resolve(data);
      else entry.reject(Object.assign(new Error(data.error || 'the Ruby runtime failed'), { rubyError: true, detail: data.detail }));
    };
    this.#worker.onerror = (event) => {
      const error = new Error(event.message || 'the Ruby worker crashed');
      for (const entry of this.#pending.values()) entry.reject(error);
      this.#pending.clear();
    };
    return this.#request({ type: 'init' });
  }

  #request(message) {
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ ...message, id });
    });
  }

  async run(source) {
    if (!this.#ready) throw new Error('engine is not ready');
    if (this.#busy) throw new Error('engine is busy');
    this.#busy = true;
    this.#timedOut = false;
    const started = performance.now();
    this.#arm();
    try {
      let reply;
      try {
        reply = await this.#request({ type: 'run', source });
      } catch (error) {
        if (this.#timedOut) {
          return { status: 'timeout', durationMs: performance.now() - started, error: { message: `stopped after ${Math.round(this.#idleMs / 1000)} s without finishing` } };
        }
        if (error.rubyError) {
          return { status: 'error', durationMs: performance.now() - started, error: { message: error.message, detail: error.detail } };
        }
        throw error;
      }
      return { status: 'ok', durationMs: performance.now() - started };
    } finally {
      this.#disarm();
      this.#busy = false;
    }
  }

  /* The clock resets on output and on every line the visitor sends, so a program
     may wait for input for as long as it likes but cannot spin forever. */
  #arm() {
    this.#disarm();
    this.#timer = setTimeout(() => { this.#timedOut = true; this.#restart(); }, this.#idleMs);
  }

  #disarm() {
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
  }

  feed(text) {
    if (!this.#busy) return false;
    this.#arm();
    this.#worker.postMessage({ type: 'feed', text });
    return true;
  }

  eof() {
    if (!this.#busy) return;
    this.#worker.postMessage({ type: 'eof' });
  }

  async #restart() {
    for (const entry of this.#pending.values()) entry.reject(new Error('the run was stopped'));
    this.#pending.clear();
    this.#ready = false;
    try { await this.#startWorker(); this.#ready = true; } catch { this.#ready = false; }
    this.#onStatus?.(this.#ready ? 'ready' : 'failed');
  }

  async stop() {
    this.#disarm();
    await this.#restart();
    return this.#ready;
  }

  dispose() {
    this.#disarm();
    this.#worker?.terminate();
    this.#worker = null;
    this.#ready = false;
  }
}
