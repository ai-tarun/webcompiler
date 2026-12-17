// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Zig — the run worker
   ----------------------------------------------------------------------------
   One worker per run, so Stop is just terminate(). It instantiates the
   main.wasm the compiler produced and gives it a WASI host:

     fd 0  stdin:  a real blocking read. The program parks on a shared ring
                   buffer until the page sends a line, which is why the input
                   bar can appear mid-run. Without a shared buffer (a host that
                   does not send the cross-origin headers) stdin is the text
                   typed into the stdin tab, and the run never blocks.
     fd 1  stdout  streamed to the page as it is written
     fd 2  stderr  streamed to the page, errors in a different colour
     fd 3  a small in-memory working directory, for programs that open files

   A Zig panic arrives here as a trap: the panic message has already gone to
   stderr, so this worker reports the exit and the engine keeps that text.
   ========================================================================== */

import { WASI, WASIProcExit, Fd, File, OpenFile, PreopenDirectory, ConsoleStdout, wasi as defs } from './wasi/index.js';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/* fd 0 that waits. The ring buffer layout matches the engine's writer:
   ctrl[0] = read cursor, ctrl[1] = write cursor, ctrl[2] = end of input. */
class BlockingStdin extends Fd {
  #ctrl;
  #data;
  #waiting = false;

  constructor(buffer) {
    super();
    this.#ctrl = new Int32Array(buffer, 0, 4);
    this.#data = new Uint8Array(buffer, 16);
  }

  fd_fdstat_get() {
    const fdstat = new defs.Fdstat(defs.FILETYPE_CHARACTER_DEVICE, 0);
    fdstat.fs_rights_base = BigInt(defs.RIGHTS_FD_READ);
    return { ret: 0, fdstat };
  }

  fd_filestat_get() {
    return { ret: 0, filestat: new defs.Filestat(0n, defs.FILETYPE_CHARACTER_DEVICE, 0n) };
  }

  #take(size) {
    const read = Atomics.load(this.#ctrl, 0);
    const write = Atomics.load(this.#ctrl, 1);
    const available = Math.min(write - read, size);
    if (available <= 0) return new Uint8Array(0);
    const out = new Uint8Array(available);
    const capacity = this.#data.length;
    const start = read % capacity;
    const first = Math.min(available, capacity - start);
    out.set(this.#data.subarray(start, start + first), 0);
    if (first < available) out.set(this.#data.subarray(0, available - first), first);
    Atomics.store(this.#ctrl, 0, read + available);
    return out;
  }

  fd_read(size) {
    for (;;) {
      const chunk = this.#take(size);
      if (chunk.length > 0) {
        this.#waiting = false;
        return { ret: 0, data: chunk };
      }
      if (Atomics.load(this.#ctrl, 2)) {
        this.#waiting = false;
        return { ret: 0, data: new Uint8Array(0) };
      }
      if (!this.#waiting) {
        this.#waiting = true;
        postMessage({ type: 'input' });
      }
      const write = Atomics.load(this.#ctrl, 1);
      Atomics.wait(this.#ctrl, 1, write, 2000);
    }
  }
}

async function run(data) {
  const fds = [
    data.buffer ? new BlockingStdin(data.buffer) : new OpenFile(new File(encoder.encode(data.stdinText || ''))),
    new ConsoleStdout((bytes) => postMessage({ type: 'out', text: decoder.decode(bytes, { stream: true }) })),
    new ConsoleStdout((bytes) => postMessage({ type: 'err', text: decoder.decode(bytes, { stream: true }) })),
    new PreopenDirectory('.', new Map()),
  ];

  if (!data.buffer) postMessage({ type: 'no-input' });

  const wasi = new WASI(['main.wasm'], [], fds, { debug: false });
  const started = performance.now();

  let instance;
  try {
    ({ instance } = await WebAssembly.instantiate(data.wasm, { wasi_snapshot_preview1: wasi.wasiImport }));
  } catch (error) {
    postMessage({ type: 'exit', code: 1, trapped: true, ms: 0, message: `the compiled program could not start: ${error.message}` });
    return;
  }

  let code = 0;
  let trapped = false;
  try {
    code = wasi.start(instance);
  } catch (error) {
    if (error instanceof WASIProcExit) {
      code = error.code ?? 0;
    } else {
      trapped = true;
      code = 134;
      postMessage({ type: 'err', text: `${error && error.message ? error.message : error}\n` });
    }
  }

  postMessage({ type: 'exit', code, trapped, ms: Math.round(performance.now() - started) });
}

onmessage = (event) => {
  const data = event.data || {};
  if (data.type === 'run') run(data);
};
