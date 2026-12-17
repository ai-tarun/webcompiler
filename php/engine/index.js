// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU General
// Public License, version 2 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · PHP 8.3 engine
   ----------------------------------------------------------------------------
   ENGINE API — the whole surface the UI may use:

     const engine = new PhpEngine({ onOutput, onStatus });
     await engine.init();
     const result = await engine.run(source, { stdin });
     await engine.stop();  engine.dispose();  engine.ready;  engine.info

   This is the one app whose engine cannot pause a program for a line: php-wasm's
   web SAPI has no STDIN constant and no blocking read, so input is supplied
   before the run, from the stdin tab, and delivered as the request body. The UI
   and the README say so plainly. Everything else follows the same API as the
   other apps, so the front end could swap the engine unchanged.

   The runtime lives in a Worker: PHP is synchronous inside it, so a runaway
   program is stopped by replacing the Worker, and a deadline is a terminate.
   ========================================================================== */

const WORKER_URL = new URL('./php-worker.js', import.meta.url);

export class PhpEngine {
  #worker = null;
  #seq = 0;
  #pending = new Map();
  #ready = false;
  #busy = false;
  #timer = null;
  #timedOut = false;
  #deadlineMs = 20000;
  #onOutput;
  #onStatus;

  constructor({ onOutput, onStatus } = {}) {
    this.#onOutput = onOutput;
    this.#onStatus = onStatus;
  }

  get ready() { return this.#ready; }
  get busy() { return this.#busy; }
  get info() { return { engine: 'PHP 8.3 (php-wasm)', runtime: 'PHP / WebAssembly', input: 'before the run only' }; }

  async init() {
    this.#onStatus?.('starting');
    await this.#startWorker();
    this.#ready = true;
    this.#onStatus?.('ready');
  }

  #startWorker() {
    this.#worker?.terminate();
    this.#worker = new Worker(WORKER_URL, { type: 'module', name: 'webcompiler-php' });
    this.#worker.onmessage = (event) => {
      const data = event.data || {};
      const entry = this.#pending.get(data.id);
      if (!entry) return;
      this.#pending.delete(data.id);
      if (data.ok) entry.resolve(data);
      else entry.reject(new Error(data.error || 'the PHP runtime failed'));
    };
    this.#worker.onerror = (event) => {
      const error = new Error(event.message || 'the PHP worker crashed');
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

  async run(source, { stdin = '' } = {}) {
    if (!this.#ready) throw new Error('engine is not ready');
    if (this.#busy) throw new Error('engine is busy');
    this.#busy = true;
    this.#timedOut = false;
    const started = performance.now();
    this.#timer = setTimeout(() => { this.#timedOut = true; this.#restart(); }, this.#deadlineMs);
    try {
      const reply = await this.#request({ type: 'run', source, stdin });
      if (this.#timedOut) {
        return {
          status: 'timeout', durationMs: performance.now() - started,
          error: { message: `stopped after ${Math.round(this.#deadlineMs / 1000)} s` },
        };
      }
      if (reply.stdout) this.#onOutput?.(reply.stdout, 'stdout');
      if (reply.stderr) this.#onOutput?.(reply.stderr, 'stderr');
      return {
        status: reply.exitCode === 0 ? 'ok' : 'error',
        exitCode: reply.exitCode,
        durationMs: performance.now() - started,
        error: reply.exitCode === 0 ? null : { message: `PHP exited with code ${reply.exitCode}` },
      };
    } catch (error) {
      if (this.#timedOut) {
        return { status: 'timeout', durationMs: performance.now() - started, error: { message: `stopped after ${Math.round(this.#deadlineMs / 1000)} s` } };
      }
      throw error;
    } finally {
      clearTimeout(this.#timer);
      this.#busy = false;
    }
  }

  /* No live input in this app: these exist so the UI can call the same API as
     the other apps, and they are honest about doing nothing. */
  feed() { return false; }
  eof() {}

  async #restart() {
    for (const entry of this.#pending.values()) entry.reject(new Error('the run was stopped'));
    this.#pending.clear();
    this.#ready = false;
    try { await this.#startWorker(); this.#ready = true; } catch { this.#ready = false; }
    this.#onStatus?.(this.#ready ? 'ready' : 'failed');
  }

  async stop() {
    clearTimeout(this.#timer);
    await this.#restart();
    return this.#ready;
  }

  dispose() {
    clearTimeout(this.#timer);
    this.#worker?.terminate();
    this.#worker = null;
    this.#ready = false;
  }
}
