// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Zig — the compile worker
   ----------------------------------------------------------------------------
   The Zig compiler itself, built for WebAssembly, runs here. It is a WASI
   command module, so it gets a WASI shim with three preopens:

     .        the source (main.zig) and the precompiled compiler_rt object
     /lib     the Zig standard library, unpacked from lib.tar.gz
     /cache   Zig's own build cache, kept in memory between runs

   One compile at a time. The compiled program comes back as main.wasm, which
   the engine hands to a fresh run worker.
   ========================================================================== */

import { WASI, WASIProcExit, File, Directory, OpenFile, PreopenDirectory, ConsoleStdout } from './wasi/index.js';
import { gunzip, untar } from './untar.js';

const ZIG_URL = new URL('./zig/zig.wasm', import.meta.url);
const LIB_URL = new URL('./zig/lib.tar.gz', import.meta.url);
const CRT_URL = new URL('./zig/compiler_rt.o', import.meta.url);

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/* Zig's global cache survives between compiles: the second run of the same
   program only rebuilds what changed, which is usually nothing. */
const cache = new Map();

let modulePromise = null;
let libPromise = null;
let crtPromise = null;
let busy = false;

function progress(stage, text) {
  postMessage({ type: 'status', stage, text });
}

async function fetchBytes(url, label) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${label}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/* Build the /lib tree the compiler expects: a Map of names to File or
   Directory inodes, exactly what PreopenDirectory takes. */
function buildLibTree(entries) {
  const root = new Map();
  let files = 0;
  for (const entry of entries) {
    if (!entry.name.startsWith('lib/')) continue;
    const parts = entry.name.slice(4).split('/').filter(Boolean);
    if (parts.length === 0) continue;
    let node = root;
    for (const part of parts.slice(0, -1)) {
      let next = node.get(part);
      if (!(next instanceof Map)) {
        next = new Map();
        node.set(part, next);
      }
      node = next;
    }
    node.set(parts[parts.length - 1], new File(entry.data));
    files += 1;
  }
  const toDirectory = (map) => new Directory(new Map(
    [...map.entries()].map(([name, value]) => [name, value instanceof Map ? toDirectory(value) : value]),
  ));
  return { contents: toDirectory(root).contents, files };
}

function load() {
  if (!modulePromise) {
    modulePromise = (async () => {
      progress('compiler', 'compiler');
      const bytes = await fetchBytes(ZIG_URL, 'zig.wasm');
      progress('compiler', `compiler ${(bytes.length / 1048576).toFixed(1)} MB`);
      return WebAssembly.compile(bytes);
    })();
  }
  if (!crtPromise) {
    crtPromise = fetchBytes(CRT_URL, 'compiler_rt.o');
  }
  if (!libPromise) {
    libPromise = (async () => {
      progress('stdlib', 'standard library');
      const gz = await fetchBytes(LIB_URL, 'lib.tar.gz');
      const tar = await gunzip(gz);
      const { contents, files } = buildLibTree(untar(tar.buffer));
      progress('stdlib', `standard library ${files} files`);
      return contents;
    })();
  }
  return Promise.all([modulePromise, libPromise, crtPromise]);
}

async function compile(source) {
  if (busy) {
    postMessage({ type: 'compiled', ok: false, stderr: 'the compiler is already running', busy: true });
    return;
  }
  busy = true;
  let stderr = '';
  const started = performance.now();

  try {
    const [module, libContents, crt] = await load();
    const fds = [
      new OpenFile(new File([])), // stdin, unused by the compiler
      new ConsoleStdout((bytes) => { stderr += decoder.decode(bytes); }),
      new ConsoleStdout((bytes) => { stderr += decoder.decode(bytes); }),
      new PreopenDirectory('.', new Map([
        ['main.zig', new File(encoder.encode(source))],
        ['compiler_rt.o', new File(crt)],
      ])),
      new PreopenDirectory('/lib', libContents),
      new PreopenDirectory('/cache', cache),
    ];

    const wasi = new WASI(
      ['zig.wasm', 'build-exe', 'main.zig', 'compiler_rt.o', '-fno-compiler-rt', '-fno-ubsan-rt'],
      [],
      fds,
      { debug: false },
    );

    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
    let exitCode = 0;
    try {
      exitCode = wasi.start(instance);
    } catch (error) {
      if (error instanceof WASIProcExit) {
        exitCode = error.code ?? 1;
      } else {
        stderr += `${error && error.message ? error.message : error}\n`;
        exitCode = 1;
      }
    }

    const ms = Math.round(performance.now() - started);
    const cwd = wasi.fds[3];
    const output = cwd && cwd.dir && cwd.dir.contents.get('main.wasm');

    if (exitCode === 0 && output && output.data.length > 0) {
      const bytes = output.data;
      postMessage({ type: 'compiled', ok: true, ms, stderr, wasm: bytes.buffer }, [bytes.buffer]);
    } else {
      postMessage({
        type: 'compiled',
        ok: false,
        ms,
        stderr: stderr || 'the compiler exited without producing a program',
      });
    }
  } catch (error) {
    postMessage({
      type: 'compiled',
      ok: false,
      ms: Math.round(performance.now() - started),
      stderr: stderr + `${error && error.stack ? error.stack : error}\n`,
    });
  } finally {
    busy = false;
  }
}

onmessage = (event) => {
  const data = event.data || {};
  if (data.type === 'warm') {
    load().then(
      () => postMessage({ type: 'ready' }),
      (error) => postMessage({ type: 'failed', message: String(error && error.message ? error.message : error) }),
    );
  } else if (data.type === 'compile') {
    compile(data.source);
  }
};
