// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · SQLite engine
   ----------------------------------------------------------------------------
   ENGINE API — the whole surface the UI may use:

     const engine = new SqlEngine({ onOutput, onStatus, onAsk });
     await engine.init();                 // loads sql.js, restores the database
     const result = await engine.run(sql, { params, live });
     engine.feed(value);                  // answers the paused parameter
     engine.null();                       // binds NULL and continues
     await engine.stop();                 // stop a runaway statement
     await engine.reset();                // drop the database
     const { schema } = await engine.schema();
     const params = await engine.params(sql);
     engine.dispose();
     engine.ready, engine.busy, engine.info

   SQLite runs synchronously inside a Worker, so a statement that will not
   finish is stopped by terminating the Worker. The database is saved in
   IndexedDB after every run, so a fresh Worker comes back with the same tables.
   ========================================================================== */

const WORKER_URL = new URL('./sql-worker.js', import.meta.url);
const EXEC_DEADLINE_MS = 5000;
const ASK_TIMEOUT_MS = 60000;

export class SqlEngine {
  #worker = null;
  #seq = 0;
  #pending = new Map();
  #ready = false;
  #busy = false;
  #buffer = null;
  #timer = null;
  #timedOut = false;
  #stopped = false;
  #onOutput;
  #onStatus;
  #onAsk;
  #schema = [];
  #version = '';
  #restored = false;

  constructor({ onOutput, onStatus, onAsk } = {}) {
    this.#onOutput = onOutput;
    this.#onStatus = onStatus;
    this.#onAsk = onAsk;
  }

  get ready() { return this.#ready; }
  get busy() { return this.#busy; }
  get knownSchema() { return this.#schema; }
  get info() {
    return { engine: `SQLite ${this.#version || '3'}`, runtime: 'SQLite / WebAssembly (sql.js 1.17.0)', restored: this.#restored };
  }

  async init() {
    this.#onStatus?.('starting');
    await this.#startWorker();
    this.#ready = true;
    this.#onStatus?.('ready');
    return this.#schema;
  }

  #startWorker() {
    this.#worker?.terminate();
    this.#worker = new Worker(WORKER_URL, { name: 'webcompiler-sqlite' });
    this.#worker.onmessage = (event) => {
      const data = event.data || {};
      if (data.type === 'out') { this.#onOutput?.(data.text, 'stdout'); return; }
      if (data.type === 'note') { this.#onOutput?.(data.text, 'meta'); return; }
      if (data.type === 'ask') {
        this.#arm(ASK_TIMEOUT_MS);
        this.#onAsk?.(data);
        return;
      }
      const entry = this.#pending.get(data.id);
      if (!entry) return;
      this.#pending.delete(data.id);
      if (data.ok) entry.resolve(data);
      else entry.reject(Object.assign(new Error(data.error || 'the SQLite engine failed'), { sqlite: true, code: data.code, quiet: data.quiet }));
    };
    this.#worker.onerror = (event) => {
      const error = new Error(event.message || 'the SQLite worker crashed');
      for (const entry of this.#pending.values()) entry.reject(error);
      this.#pending.clear();
    };
    return this.#request({ type: 'init' }).then((reply) => {
      this.#schema = reply.schema || [];
      this.#version = reply.version || '';
      this.#restored = Boolean(reply.restored);
      return reply;
    });
  }

  #request(message) {
    const id = ++this.#seq;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ ...message, id });
    });
  }

  /* A script gets a short deadline. A run parked on a parameter value gets the
     longer window, re-armed every time the page asks for the next one. */
  async run(sql, { params = {}, live = false } = {}) {
    if (!this.#ready) throw new Error('engine is not ready');
    if (this.#busy) throw new Error('engine is busy');
    this.#busy = true;
    this.#timedOut = false;
    this.#stopped = false;
    this.#buffer = live && typeof SharedArrayBuffer === 'function' && self.crossOriginIsolated
      ? new SharedArrayBuffer(16 + 65536)
      : null;
    this.#arm(EXEC_DEADLINE_MS);
    const started = performance.now();
    try {
      const reply = await this.#request({
        type: 'run', sql, params, buffer: this.#buffer, askTimeoutMs: ASK_TIMEOUT_MS,
      });
      this.#schema = reply.schema || this.#schema;
      this.#restored = false;
      return {
        status: 'ok',
        durationMs: reply.durationMs ?? performance.now() - started,
        results: reply.results || [],
        changes: reply.changes || 0,
        schema: this.#schema,
      };
    } catch (error) {
      if (this.#stopped) {
        this.#stopped = false;
        return { status: 'stopped', durationMs: performance.now() - started, schema: this.#schema };
      }
      if (this.#timedOut) {
        return {
          status: 'timeout',
          durationMs: performance.now() - started,
          error: { message: `stopped after ${Math.round(this.#deadlineMs() / 1000)} s without finishing` },
          schema: this.#schema,
        };
      }
      if (error.sqlite) {
        return {
          status: 'error',
          durationMs: performance.now() - started,
          error: { message: error.message, code: error.code || null, quiet: error.quiet },
          schema: this.#schema,
        };
      }
      throw error;
    } finally {
      this.#disarm();
      this.#buffer = null;
      this.#busy = false;
    }
  }

  #deadlineMs() { return this.#currentMs || EXEC_DEADLINE_MS; }
  #currentMs = EXEC_DEADLINE_MS;

  #arm(ms) {
    this.#disarm();
    this.#currentMs = ms;
    this.#timer = setTimeout(async () => {
      this.#timedOut = true;
      await this.#restart();
    }, ms);
  }

  #disarm() {
    if (this.#timer) { clearTimeout(this.#timer); this.#timer = null; }
  }

  /* SQLite is synchronous inside the Worker, so a statement that will not
     finish can only be stopped by throwing the Worker away. The database was
     saved after the last completed run, so it comes back at that point. */
  async #restart() {
    for (const entry of this.#pending.values()) entry.reject(new Error('the run was stopped'));
    this.#pending.clear();
    this.#ready = false;
    try {
      await this.#startWorker();
      this.#ready = true;
    } catch { this.#ready = false; }
    this.#onStatus?.(this.#ready ? 'ready' : 'failed');
  }

  feed(text) {
    if (!this.#buffer) return false;
    const ctrl = new Int32Array(this.#buffer, 0, 4);
    const bytes = new Uint8Array(this.#buffer, 16);
    const encoded = new TextEncoder().encode(text);
    if (encoded.length > bytes.byteLength) return false;
    bytes.set(encoded, 0);
    Atomics.store(ctrl, 1, encoded.length);
    Atomics.store(ctrl, 0, 1);
    Atomics.notify(ctrl, 0);
    this.#arm(EXEC_DEADLINE_MS);
    return true;
  }

  /* The visitor chose NULL for this parameter. */
  null() {
    if (!this.#buffer) return false;
    const ctrl = new Int32Array(this.#buffer, 0, 4);
    Atomics.store(ctrl, 2, 1);
    Atomics.store(ctrl, 0, 2);
    Atomics.notify(ctrl, 0);
    this.#arm(EXEC_DEADLINE_MS);
    return true;
  }

  async stop() {
    this.#disarm();
    this.#buffer = null;
    this.#stopped = true;
    await this.#restart();
    return this.#ready;
  }

  async schema() {
    const reply = await this.#request({ type: 'schema' });
    this.#schema = reply.schema || [];
    return { schema: this.#schema };
  }

  async params(sql) {
    const reply = await this.#request({ type: 'scan', sql });
    return reply.params || [];
  }

  async reset() {
    const reply = await this.#request({ type: 'reset' });
    this.#schema = reply.schema || [];
    this.#restored = false;
    return { schema: this.#schema };
  }

  dispose() {
    this.#disarm();
    this.#worker?.terminate();
    this.#worker = null;
    this.#ready = false;
  }
}
