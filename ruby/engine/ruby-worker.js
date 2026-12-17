// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* Ruby 3.4 in a Worker. engine/index.js owns the protocol.
   The page talks to this Worker; this Worker talks to Ruby. */
import { createVM } from './ruby-runtime.js';
import { installPartFetch } from './wasm-parts.js';

// The engine binary ships as numbered parts; join them before the runtime asks.
installPartFetch();

let vm = null;
let prelude = null;
let resolveInput = null;
let waiting = false;
let running = false;
let eofSent = false;
/* A sentinel rather than null: a promise resolved with null does not resume the
   Ruby await in this runtime, so end of input travels as a string. */
const EOF = '\u0000webcompiler-eof';

function newInputPromise() {
  self.__wcInput = new Promise((resolve) => {
    // End of input is sticky: every read after EOF returns nil at once.
    if (eofSent) { resolve(EOF); return; }
    resolveInput = resolve;
  });
}

function pump() {
  if (self.__wcOut) {
    const text = self.__wcOut;
    self.__wcOut = '';
    self.postMessage({ type: 'out', text });
  }
  if (self.__wcErr) {
    const text = self.__wcErr;
    self.__wcErr = '';
    self.postMessage({ type: 'err', text });
  }
  if (self.__wcWaiting && !waiting) {
    waiting = true;
    self.postMessage({ type: 'input-needed' });
  } else if (!self.__wcWaiting && waiting) {
    waiting = false;
    self.postMessage({ type: 'input-done' });
  }
}

async function boot() {
  if (vm) return;
  self.__wcOut = '';
  self.__wcErr = '';
  vm = await createVM();
  prelude = await (await fetch(new URL('./prelude.rb', import.meta.url).href)).text();
  await vm.evalAsync(prelude);
  newInputPromise();
  self.setInterval(pump, 40);
}

function reset() {
  eofSent = false;
  newInputPromise();
  waiting = false;
  self.__wcWaiting = false;
}

self.onmessage = async (event) => {
  const data = event.data || {};
  const id = data.id;
  try {
    if (data.type === 'init') {
      const started = performance.now();
      await boot();
      self.postMessage({ id, ok: true, bootMs: Math.round(performance.now() - started), version: vm.eval('RUBY_VERSION').toString() });
      return;
    }
    if (data.type === 'run') {
      await boot();
      reset();
      running = true;
      const started = performance.now();
      try {
        // The runtime resets $stdin/$stdout between evals, so re-point them at
        // the bridged objects before the visitor's code runs.
        await vm.evalAsync('$stdin = STDIN; $stdout = STDOUT; $stderr = STDERR\n' + String(data.source ?? ''));
        pump();
        self.postMessage({ id, ok: true, durationMs: Math.round(performance.now() - started) });
      } catch (error) {
        pump();
        const raw = String((error && error.message) || error);
        const lines = raw.split('\n');
        const message = (lines.find(l => /^\w*(Error|Exception):/.test(l)) || lines[0] || 'Ruby error').trim();
        const backtrace = lines.filter(l => /^\.*\S+:\d+:in /.test(l) || /^\.*\s+from /.test(l)).slice(0, 6).join('\n');
        self.postMessage({ id, ok: false, error: message, detail: backtrace });
      } finally {
        running = false;
        reset();
      }
      return;
    }
    if (data.type === 'feed') {
      if (resolveInput) {
        const resolve = resolveInput;
        newInputPromise();
        waiting = false;
        resolve(String(data.text ?? ''));
      }
      return;
    }
    if (data.type === 'eof') {
      eofSent = true;
      if (resolveInput) {
        const resolve = resolveInput;
        newInputPromise();
        waiting = false;
        resolve(EOF);
      }
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown request' });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String((error && error.message) || error) });
  }
};
