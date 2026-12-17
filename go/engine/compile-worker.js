// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · Go engine · compiler Worker
   ----------------------------------------------------------------------------
   Holds the real Go toolchain, built for js/wasm: cmd/compile and cmd/link,
   from Go 1.26.6. Both are compiled once per visit and instantiated per build,
   which is why the second Run is much faster than the first.

   A build is two processes over the in-memory file system:
     compile -p main -complete -pack -importcfg /work/importcfg -o main.a main.go
     link    -importcfg /work/importcfg.link -buildmode=exe -o a.out main.a
   The result is a js/wasm module the run Worker instantiates.
   ========================================================================== */

importScripts('./vfs.js', './wasm_exec.js');

const vfs = self.__vfs;
const encoder = new TextEncoder();

let compileModule = null;
let linkModule = null;
let packages = [];
let sizes = { compile: 0, link: 0, std: 0 };

const IMPORT_CFG = '/work/importcfg';
const LINK_CFG = '/work/importcfg.link';

function post(message, transfer) {
  self.postMessage(message, transfer || []);
}

function log(text) {
  post({ type: 'log', text: text + ' @' + Math.round(performance.now()) + 'ms' });
}

function importCfg(extra) {
  const lines = [];
  for (const pkg of packages) lines.push(`packagefile ${pkg}=/goroot/pkg/${pkg}.a`);
  if (extra) for (const key of Object.keys(extra)) lines.push(`packagefile ${key}=${extra[key]}`);
  return lines.join('\n') + '\n';
}

async function boot() {
  log('boot start');
  const base = new URL('./', self.location.href).href;
  log('base ' + base);
  const manifest = await fetch(base + 'std/manifest.json').then((response) => {
    if (!response.ok) throw new Error('standard library manifest: HTTP ' + response.status);
    return response.json();
  });
  packages = manifest.packages || [];
  log('manifest ' + packages.length + ' packages');
  sizes.std = manifest.bytes || 0;

  vfs.setPackages(packages, base + 'std/', (progress) => {
    post({ type: 'stdload', bytes: progress.bytes, count: progress.count });
  });

  vfs.setOutputSink((channel, bytes) => {
    stderrChunks.push(vfs.decode(bytes));
  });

  vfs.writeFile(IMPORT_CFG, importCfg(null));
  vfs.writeFile(LINK_CFG, importCfg({ 'command-line-arguments': '/work/main.a' }));

  log('fetching toolchain');
  const [compileBytes, linkBytes] = await Promise.all([
    fetchJoined(base + 'assets/compile.wasm', 2, 48219813).then((r) => {
      if (!r.ok) throw new Error('compile.wasm: HTTP ' + r.status);
      return r.arrayBuffer();
    }),
    fetch(base + 'assets/link.wasm').then((r) => {
      if (!r.ok) throw new Error('link.wasm: HTTP ' + r.status);
      return r.arrayBuffer();
    }),
  ]);
  sizes.compile = compileBytes.byteLength;
  sizes.link = linkBytes.byteLength;
  log('toolchain fetched');
  post({ type: 'phase', phase: 'instantiating' });
  [compileModule, linkModule] = await Promise.all([
    WebAssembly.compile(compileBytes),
    WebAssembly.compile(linkBytes),
  ]);
  log('toolchain compiled');
  readyPayload = { sizes: sizes, goVersion: manifest.goVersion || '', packages: packages.length };
  announceReady();
}

let stderrChunks = [];
let readyPayload = null;
let initId = null;

function announceReady() {
  if (!readyPayload) return;
  post({ type: 'ready', id: initId, sizes: readyPayload.sizes, goVersion: readyPayload.goVersion, packages: readyPayload.packages });
}

function runTool(module, argv) {
  return new Promise((resolve, reject) => {
    const go = new Go();
    go.argv = argv;
    go.env = { GOROOT: '/goroot', HOME: '/tmp', TMPDIR: '/tmp' };
    let exitCode = 0;
    go.exit = (code) => { exitCode = code; };
    WebAssembly.instantiate(module, go.importObject).then((instance) => {
      go.run(instance).then(() => resolve(exitCode), reject);
    }, reject);
  });
}

function parseDiagnostics(text) {
  const diagnostics = [];
  const seen = new Set();
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:\.\/|\/work\/)?([\w./\\-]*\.go):(\d+)(?::(\d+))?:\s*(.*)$/.exec(line);
    if (match) {
      const key = match[1] + ':' + match[2] + ':' + (match[3] || '') + ':' + match[4];
      if (seen.has(key)) continue;
      seen.add(key);
      diagnostics.push({
        file: match[1],
        line: Number(match[2]),
        column: match[3] ? Number(match[3]) : 0,
        message: match[4],
        severity: /^warning/.test(match[4]) ? 'warning' : 'error',
        tool: 'go',
      });
      continue;
    }
    if (/^(compile|link|go:)\b/.test(line) || /panic|internal compiler error|wasm/.test(line)) {
      diagnostics.push({ file: 'toolchain', line: 0, column: 0, message: line, severity: 'error', tool: 'go' });
    }
  }
  return diagnostics;
}

async function build(source) {
  const timings = {};
  stderrChunks = [];
  vfs.resetFetchCounters();
  vfs.writeFile('/work/main.go', source);
  vfs.remove('/work/main.a');
  vfs.remove('/work/a.out');

  post({ type: 'phase', phase: 'compiling' });
  let started = performance.now();
  let code = await runTool(compileModule, [
    'compile', '-p', 'main', '-complete', '-pack', '-trimpath', '/work',
    '-importcfg', IMPORT_CFG, '-o', '/work/main.a', '/work/main.go',
  ]);
  timings.compile = performance.now() - started;
  const compileErr = stderrChunks.join('');
  if (code !== 0) {
    return {
      ok: false, stage: 'compile', timings: timings, stderr: compileErr,
      diagnostics: parseDiagnostics(compileErr),
      error: { message: firstError(compileErr) || 'the Go compiler reported an error' },
    };
  }
  if (!vfs.exists('/work/main.a')) {
    return { ok: false, stage: 'compile', timings: timings, stderr: compileErr, diagnostics: [], error: { message: 'the compiler produced no package archive' } };
  }

  post({ type: 'phase', phase: 'linking' });
  stderrChunks = [];
  started = performance.now();
  code = await runTool(linkModule, [
    'link', '-importcfg', LINK_CFG, '-buildmode=exe', '-o', '/work/a.out', '/work/main.a',
  ]);
  timings.link = performance.now() - started;
  const linkErr = stderrChunks.join('');
  if (code !== 0) {
    return {
      ok: false, stage: 'link', timings: timings, stderr: linkErr,
      diagnostics: parseDiagnostics(linkErr),
      error: { message: firstError(linkErr) || 'the Go linker reported an error' },
    };
  }
  const output = vfs.readFile('/work/a.out');
  if (!output || !output.length) {
    return { ok: false, stage: 'link', timings: timings, stderr: linkErr, diagnostics: [], error: { message: 'the linker produced no module' } };
  }
  const wasm = output.slice().buffer;
  const stats = vfs.stats();
  return {
    ok: true, timings: timings, diagnostics: parseDiagnostics(compileErr),
    wasm: wasm, wasmBytes: wasm.byteLength,
    fetchedBytes: stats.fetchedBytes, fetchedCount: stats.fetchedCount,
  };
}

function firstError(text) {
  const line = text.split('\n').find((candidate) => /\.go:\d+/.test(candidate));
  return line ? line.replace(/^(?:\.\/|\/work\/)/, '') : (text.trim().split('\n')[0] || '');
}


/* compile.wasm is 48 MB, over the 26,214,400 byte upload cap, so it ships as
   two numbered parts. They are fetched in order and joined here; the bytes are
   identical to the single file. An artifact of the upload route. */
async function fetchJoined(url, parts, bytes) {
  const chunks = [];
  for (let i = 1; i <= parts; i++) {
    const response = await fetch(`${url}.part${i}`);
    if (!response.ok) throw new Error(`part${i}: HTTP ${response.status}`);
    chunks.push(await response.arrayBuffer());
  }
  const blob = new Blob(chunks);
  if (blob.size !== bytes) throw new Error(`rejoined ${blob.size} bytes, expected ${bytes}`);
  return new Response(blob, { status: 200, headers: { 'Content-Type': 'application/wasm' } });
}

self.onmessage = async (event) => {
  const data = event.data || {};
  if (data.type === 'init') {
    initId = data.id;
    announceReady();
    return;
  }
  if (data.type === 'compile') {
    try {
      const result = await build(data.source);
      if (result.ok) {
        post({ type: 'compiled', id: data.id, result: result }, [result.wasm]);
      } else {
        post({ type: 'compiled', id: data.id, result: result });
      }
    } catch (error) {
      post({ type: 'compiled', id: data.id, result: { ok: false, stage: 'engine', diagnostics: [], error: { message: String(error && error.message || error) } } });
    }
    return;
  }
  if (data.type === 'ping') post({ type: 'pong', id: data.id });
};

boot().catch((error) => {
  post({ type: 'failed', error: String(error && error.message || error) });
});
