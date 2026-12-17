// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler C — premium front end for the PYLAB C engine.
// Clang compiles to WebAssembly in a Web Worker; this file only
// renders UI around the engine's public API. Nothing leaves the browser.
import { CEngine } from '../engine/src/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'),
  stdinArea: $('stdinArea'), cursorPos: $('cursorPos'),
  inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
};

/* Live interactive stdin needs SharedArrayBuffer, which browsers only expose
   to cross-origin isolated pages (COOP + COEP headers). Without them the app
   falls back to the preloaded stdin tab. */
const ISOLATED = self.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';

/* Input is asked for while the program runs, not before it. The bar opens when
   the program's own prompt reaches the output, or shortly after the run starts
   if it reads input without printing anything first. */
let runWantsInput = false;
let promptTimer = null;

function armInputBar() {
  if (!ISOLATED || !els.inputBar || !els.inputBar.hidden) return;
  clearTimeout(promptTimer);
  promptTimer = setTimeout(() => { if (busy) showInputBar(true); }, 400);
}

const READS_INPUT = /\b(scanf|fscanf|getchar|gets|fgets|getline)\s*\(|\bcin\s*>>|\bstd\s*::\s*cin\b/;

function noteInputSupport() {
  if (ISOLATED) return;
  appendOutput(
    '# this page is not cross-origin isolated: it did not receive\n' +
    '# Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp.\n' +
    '# Without them a running program cannot pause for a line, so the stdin tab below is\n' +
    '# what the program reads. The site has to send those two headers for live input.\n',
    'out-warn',
  );
}
/* An empty stdin tab on a host without isolation feeds the program end of input
   at once, and it carries on with empty answers. Stop before the run instead. */
function refuseWithoutInput() {
  appendOutput(
    '# the run was not started: this program reads input, the page is not cross-origin\n' +
    '# isolated, and the stdin tab is empty, so it would only have received end of input.\n' +
    '# Type the lines it should read into the stdin tab, or have the site send the two\n' +
    '# headers so the program can pause and ask for them instead.\n',
    'out-warn',
  );
}


function makeStdinWriter(sab) {
  const ctrl = new Int32Array(sab, 0, 4); // [read, write, eof, reserved]
  const buf = new Uint8Array(sab, 16);
  const cap = buf.byteLength;
  const encoder = new TextEncoder();
  return {
    write(text) {
      const bytes = encoder.encode(text);
      if (Atomics.load(ctrl, 2)) return false;
      const r = Atomics.load(ctrl, 0), w = Atomics.load(ctrl, 1);
      if (bytes.length > cap - (w - r)) return false;
      const start = w % cap;
      const first = Math.min(bytes.length, cap - start);
      buf.set(bytes.subarray(0, first), start);
      if (first < bytes.length) buf.set(bytes.subarray(first), 0);
      Atomics.store(ctrl, 1, w + bytes.length);
      Atomics.notify(ctrl, 1);
      return true;
    },
    eof() { Atomics.store(ctrl, 2, 1); Atomics.notify(ctrl, 1); },
  };
}

const SNIPPETS = {
  hello: `#include <stdio.h>

int main(void) {
    printf("Hello, C!\\n");
    for (int i = 1; i <= 3; i++) {
        printf("> line %d\\n", i);
    }
    return 0;
}
`,
  fizzbuzz: `#include <stdio.h>

int main(void) {
    for (int n = 1; n <= 20; n++) {
        if (n % 15 == 0) printf("FizzBuzz\\n");
        else if (n % 3 == 0) printf("Fizz\\n");
        else if (n % 5 == 0) printf("Buzz\\n");
        else printf("%d\\n", n);
    }
    return 0;
}
`,
  primes: `#include <stdio.h>
#include <stdbool.h>

int main(void) {
    enum { LIMIT = 60 };
    bool composite[LIMIT + 1] = { false };
    for (int p = 2; p <= LIMIT; p++) {
        if (composite[p]) continue;
        printf("%d ", p);
        for (int m = p * p; m <= LIMIT; m += p) composite[m] = true;
    }
    printf("\\n");
    return 0;
}
`,
  stdin: `#include <stdio.h>

/* Interactive: the program asks, you answer in the bar below.
   Prompts without a newline need fflush(stdout) to show before the
   program waits - same as a real terminal. Without cross-origin
   isolation headers, answers come from the stdin tab instead. */
int main(void) {
    char name[64];
    int n;
    printf("What is your name? ");
    fflush(stdout);
    if (scanf("%63s", name) != 1) return 1;
    printf("Hi %s! How many lines? ", name);
    fflush(stdout);
    if (scanf("%d", &n) != 1) return 1;
    for (int j = 0; j < n; j++) {
        printf("%d\\n", j);
    }
    return 0;
}
`,
  syntax: `#include <stdio.h>

int main(void) {
    int x = ;
    return 0;
}
`,
};

const DEFAULT_DOC = SNIPPETS.hello;
const DOC_KEY = 'wc-doc-c';
const STDIN_KEY = 'wc-stdin-c';

/* ---------------- theme ---------------- */
const rootEl = document.documentElement;
let dark = localStorage.getItem('wc-theme') !== 'light';
function applyTheme() {
  rootEl.dataset.theme = dark ? 'dark' : 'light';
  editor?.setDark(dark);
  localStorage.setItem('wc-theme', dark ? 'dark' : 'light');
}
els.themeToggle.addEventListener('click', () => { dark = !dark; applyTheme(); });

/* ---------------- editor ---------------- */
const editor = createEditor({
  parent: $('editor'),
  doc: localStorage.getItem(DOC_KEY) || DEFAULT_DOC,
  language: 'cpp',
  dark,
  onChange: text => localStorage.setItem(DOC_KEY, text),
  onCursor: ({ line, col }) => { els.cursorPos.textContent = `Ln ${line}, Col ${col}`; },
  onRun: () => runCode(),
});
applyTheme();

els.snippetSelect.addEventListener('change', () => {
  const key = els.snippetSelect.value;
  if (key && SNIPPETS[key]) editor.setDoc(SNIPPETS[key]);
  if (key === 'stdin' && !ISOLATED && els.stdinArea && !els.stdinArea.value) els.stdinArea.value = 'ada\n3\n';
  els.snippetSelect.value = '';
});

/* ---------------- stdin ---------------- */
if (els.stdinArea) {
  els.stdinArea.value = localStorage.getItem(STDIN_KEY) || '';
  els.stdinArea.addEventListener('input', () => localStorage.setItem(STDIN_KEY, els.stdinArea.value));
}

/* ---------------- engine ---------------- */
const engine = new CEngine();
let busy = false;
let ready = false;
let liveWriter = null;

function showInputBar(show) {
  if (!els.inputBar) return;
  els.inputBar.hidden = !show;
  if (show) els.stdinInput.focus();
}

els.inputBar?.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = els.stdinInput.value;
  if (!liveWriter) return;
  if (liveWriter.write(value + '\n')) {
    appendOutput(value + '\n', 'out-stdin');
    els.stdinInput.value = '';
  } else {
    appendOutput('# input not sent (buffer full or input closed)\n', 'out-warn');
  }
});

els.eofBtn?.addEventListener('click', () => {
  if (!liveWriter) return;
  liveWriter.eof();
  liveWriter = null;
  showInputBar(false);
  appendOutput('# EOF sent (Ctrl+D)\n', 'out-meta');
});

function renderStatus() {
  els.runBtn.disabled = !ready || busy;
  els.stopBtn.disabled = !busy;
}

function setLoading(loading) {
  els.runBtn.classList.toggle('loading', loading);
  els.runBtn.querySelector('.btn-spinner').hidden = !loading;
  els.runLabel.textContent = loading ? 'Loading…' : 'Run';
  els.runBtn.disabled = loading || !ready || busy;
}

function setBusy(next) {
  busy = next;
  renderStatus();
  if (ISOLATED && next) armInputBar();
}

function appendOutput(text, cls) {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  els.output.appendChild(span);
  els.output.scrollTop = els.output.scrollHeight;
}

function clearOutput() { els.output.textContent = ''; }

function showPane(name) {
  document.querySelectorAll('.ptab').forEach(b => b.classList.toggle('active', b.dataset.pane === name));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === `pane-${name}`));
}
document.querySelectorAll('.ptab').forEach(b => b.addEventListener('click', () => showPane(b.dataset.pane)));

function printDiagnostics(diagnostics, rawFallback) {
  let printed = 0;
  for (const d of diagnostics || []) {
    const where = d.file ? `${d.file}:${d.line ?? '?'}:${d.column ?? '?'}` : '';
    const cls = d.severity === 'warning' || d.severity === 'note' ? 'out-warn' : 'out-err';
    appendOutput(`${where ? where + ': ' : ''}${d.severity}: ${d.message}\n`, cls);
    printed++;
  }
  if (!printed && rawFallback) appendOutput(rawFallback + '\n', 'out-err');
}

async function waitReady() {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    if (engine.isReady()) return true;
    await new Promise(r => setTimeout(r, 250));
  }
  return false;
}

async function boot() {
  setLoading(true);
  try {
    await engine.initialize();
    ready = true;
    setLoading(false);
    renderStatus();
    els.bootNote.style.display = 'none';
    const info = engine.getRuntimeInfo();
    appendOutput(`# engine ready — Clang ${info?.clangVersion ?? '20.1'} targeting wasm32-wasip1\n`, 'out-meta');
    appendOutput('# press Run or Ctrl+Enter\n', 'out-meta');
    if (ISOLATED) {
      appendOutput('# live input: answer the program in the bar below while it runs\n\n', 'out-meta');
    } else {
      noteInputSupport();
      appendOutput('\n', 'out-meta');
    }
  } catch (error) {
    setLoading(false);
    els.runLabel.textContent = 'Failed';
    els.runBtn.disabled = true;
    els.bootNote.querySelector('p').innerHTML =
      `<strong>Engine failed to start</strong><br/>${escapeHtml(error.message)}<br/>` +
      'The compiler assets are bundled locally — check the console and reload.';
    els.bootNote.querySelector('.spinner').style.display = 'none';
  }
}

async function runCode() {
  if (!ready || busy) {
    if (!ready) appendOutput('# engine is still starting, one moment…\n', 'out-meta');
    return;
  }
  const source = editor.getDoc();
  clearOutput();
  if (!ISOLATED && READS_INPUT.test(source) && !(els.stdinArea && els.stdinArea.value.trim())) {
    noteInputSupport();
    refuseWithoutInput();
    return;
  }
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  if (!ISOLATED) noteInputSupport();
  const started = performance.now();
  let interactive = null;
  if (ISOLATED) {
    const sab = new SharedArrayBuffer(16 + 65536);
    liveWriter = makeStdinWriter(sab);
    // Anything already typed in the stdin tab is fed first, then live input.
    if (els.stdinArea && els.stdinArea.value) liveWriter.write(els.stdinArea.value);
    const decoder = new TextDecoder();
    interactive = {
      buffer: sab,
      onStdout: chunk => { appendOutput(decoder.decode(chunk, { stream: true }), 'out-stdout'); armInputBar(); },
      onStderr: chunk => { appendOutput(decoder.decode(chunk, { stream: true }), 'out-stderr'); armInputBar(); },
    };
  }
  try {
    const result = await engine.run({
      source, filename: 'main.c',
      stdin: ISOLATED ? undefined : (els.stdinArea ? els.stdinArea.value : ''),
      ...(interactive ? { interactive } : {}),
    });
    const comp = result.compilation;
    if (comp?.diagnostics?.length) printDiagnostics(comp.diagnostics, '');
    if (result.status === 'compile_error') {
      if (!comp?.diagnostics?.length) printDiagnostics([], comp?.rawDiagnostics);
      appendOutput(`\n✗ compilation failed · ${Math.round(result.durationMs)} ms\n`, 'out-err');
    } else if (result.execution) {
      const ex = result.execution;
      if (!interactive) {
        if (ex.stdout) appendOutput(ex.stdout, 'out-stdout');
        if (ex.stderr) appendOutput(ex.stderr, 'out-stderr');
      }
      if (ex.status === 'trap') {
        appendOutput(`\n✗ runtime trap: ${ex.error?.message ?? 'unknown'}\n`, 'out-err');
      } else if (ex.exitCode !== 0) {
        appendOutput(`\n✗ exit ${ex.exitCode} · ${Math.round(result.durationMs)} ms\n`, 'out-err');
      } else {
        appendOutput(`\n✓ exit 0 · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
      }
      if (ex.truncated?.stdout || ex.truncated?.stderr)
        appendOutput('# output was truncated at the engine limit\n', 'out-meta');
    }
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
    if (engine.getState() === 'failed') {
      ready = false;
      els.runLabel.textContent = 'Failed';
    }
  } finally {
    liveWriter = null;
    showInputBar(false);
    setBusy(false);
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping — the worker is interrupted…\n', 'out-meta');
  ready = false; // Keep Run disabled while the engine restarts.
  renderStatus();
  if (liveWriter) { liveWriter.eof(); liveWriter = null; }
  showInputBar(false);
  try { await engine.cancel(); } catch { /* engine reports through the rejection */ }
  setLoading(true);
  ready = await waitReady();
  setLoading(false);
  if (!ready) els.runLabel.textContent = 'Failed';
  renderStatus();
});

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

boot();
