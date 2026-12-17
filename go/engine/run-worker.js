// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Go engine · program Worker
   ----------------------------------------------------------------------------
   One Worker per Run, thrown away afterwards, so Stop can end a runaway
   program: a js/wasm module cannot be interrupted from the inside.

   Standard input is the interesting part. The class library this app ships is
   built from a patched syscall package whose read on fd 0 parks the calling
   goroutine on a channel instead of returning end of input. The Go scheduler
   then hands the thread back to this Worker's event loop, the page shows its
   input bar, and the line the visitor types is pushed straight into that
   channel. No SharedArrayBuffer, so no cross-origin isolation is needed.
   ========================================================================== */

importScripts('./vfs.js', './wasm_exec.js');

const vfs = self.__vfs;
const decoder = new TextDecoder();
const encoder = new TextEncoder();

let sinkOpen = true;

vfs.setOutputSink((channel, bytes) => {
  if (!sinkOpen) return;
  const text = decoder.decode(bytes, { stream: true });
  if (text) self.postMessage({ type: 'out', channel: channel, text: text });
});

/* The runtime calls this when a read on standard input is parked. */
globalThis.__goStdinWant = () => {
  self.postMessage({ type: 'input' });
};

let closed = false;

function feedLine(text) {
  if (closed) return;
  if (typeof globalThis.__goStdinFeed !== 'function') {
    /* Nothing is waiting for a line, so this feed has no reader yet. */
    self.postMessage({ type: 'inputdismissed' });
    return;
  }
  globalThis.__goStdinFeed(text);
}

self.onmessage = async (event) => {
  const data = event.data || {};

  if (data.type === 'feed') {
    feedLine(data.text);
    return;
  }
  if (data.type === 'eof') {
    closed = true;
    if (typeof globalThis.__goStdinEof === 'function') globalThis.__goStdinEof();
    return;
  }
  if (data.type !== 'run') return;

  const go = new Go();
  go.argv = ['program'];
  go.env = { GOROOT: '/goroot', HOME: '/tmp', TMPDIR: '/tmp', PWD: '/work' };
  let exitCode = 0;
  go.exit = (code) => { exitCode = code; };

  try {
    const { instance } = await WebAssembly.instantiate(data.wasm, go.importObject);
    self.postMessage({ type: 'started' });
    await go.run(instance);
    const tail = decoder.decode();
    if (tail) self.postMessage({ type: 'out', channel: 'stdout', text: tail });
    self.postMessage({ type: 'exit', code: exitCode, ok: exitCode === 0 });
  } catch (error) {
    sinkOpen = false;
    self.postMessage({
      type: 'exit',
      code: -1,
      ok: false,
      message: 'the program trapped: ' + String((error && error.message) || error),
      detail: 'a js/wasm trap ends the module at once; it cannot be resumed',
    });
  }
};
