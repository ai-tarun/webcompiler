// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third-party components keep their own
// licences: see THIRD-PARTY.md.
//
// The C# engine, as the front end sees it: init, run, stop, dispose. Everything
// about Roslyn, the .NET runtime and the Worker lives in csharp-worker.js and
// wasmsharp/ behind this file.

const DEFAULT_TIMEOUT_MS = 20000;

export class CSharpEngine {
  #worker = null;
  #ready = false;
  #seq = 0;
  #pending = null;
  #initPromise = null;
  #initResolve = null;
  #onProgress;
  #onPhase;

  constructor({ onProgress, onPhase } = {}) {
    this.#onProgress = onProgress;
    this.#onPhase = onPhase;
  }

  get ready() { return this.#ready; }

  #spawn() {
    const worker = new Worker(new URL('./csharp-worker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', event => this.#handle(event.data || {}));
    worker.addEventListener('error', event => {
      const message = event.message || 'the engine worker failed';
      if (this.#pending) {
        const { resolve } = this.#pending;
        this.#pending = null;
        resolve({ status: 'engine-error', message, diagnostics: [], stdOut: '', stdErr: '' });
      }
      this.#ready = false;
    });
    return worker;
  }

  #handle(data) {
    if (data.type === 'progress') {
      this.#onProgress?.(data.loaded, data.total);
      return;
    }
    if (data.type === 'phase') {
      this.#onPhase?.(data.phase);
      return;
    }
    if (data.type === 'ready') {
      this.#ready = true;
      this.#initResolve?.({ ok: true, ms: data.ms });
      return;
    }
    if (data.type === 'init-error') {
      this.#ready = false;
      this.#initResolve?.({ ok: false, message: data.message });
      return;
    }
    if (data.type === 'result') {
      const pending = this.#pending;
      this.#pending = null;
      if (pending) {
        clearTimeout(pending.timer);
        pending.resolve(data);
      }
    }
  }

  #waitForReady() {
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        this.#initResolve = null;
        resolve({ ok: false, message: 'the engine did not start within 45 s' });
      }, 45000);
      this.#initResolve = result => {
        clearTimeout(timer);
        this.#initResolve = null;
        resolve(result);
      };
      this.#worker.postMessage({ type: 'init' });
    });
  }

  async init() {
    if (this.#ready) return { ok: true, ms: 0 };
    if (this.#initPromise) return this.#initPromise;
    this.#initPromise = (async () => {
      this.#worker = this.#spawn();
      const result = await this.#waitForReady();
      this.#initPromise = null;
      return result;
    })();
    return this.#initPromise;
  }

  async run(code, { input = '', timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    if (!this.#ready) throw new Error('the engine is not ready');
    if (this.#pending) throw new Error('a program is already running');
    const id = ++this.#seq;
    return new Promise(resolve => {
      const timer = setTimeout(async () => {
        if (!this.#pending || this.#pending.id !== id) return;
        this.#pending = null;
        await this.restart();
        resolve({
          status: 'timeout',
          message: 'stopped after ' + Math.round(timeoutMs / 1000) + ' s: the program was still running',
          diagnostics: [], stdOut: '', stdErr: '',
        });
      }, timeoutMs);
      this.#pending = { id, resolve, timer };
      this.#worker.postMessage({ type: 'run', id, code, input });
    });
  }

  /* Replaces the Worker. Used by Stop, by the deadline and after a program ends
     the whole runtime with Environment.Exit. */
  async restart() {
    this.#ready = false;
    if (this.#worker) this.#worker.terminate();
    this.#worker = null;
    this.#initPromise = null;
    const result = await this.init();
    return result.ok === true;
  }

  async stop() {
    if (!this.#pending) return this.#ready;
    const pending = this.#pending;
    this.#pending = null;
    clearTimeout(pending.timer);
    pending.resolve({
      status: 'stopped',
      message: 'stopped by you',
      diagnostics: [], stdOut: '', stdErr: '',
    });
    return this.restart();
  }

  async dispose() {
    this.#ready = false;
    if (this.#worker) this.#worker.terminate();
    this.#worker = null;
  }
}
