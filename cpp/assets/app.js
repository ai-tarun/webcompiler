// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler C++ — premium front end for the PYLAB C++ engine.
// Clang + LLD compile to WebAssembly in a Web Worker; this file only
// renders UI around the engine's public API. Nothing leaves the browser.
import { CppCompiler } from '../engine/src/index.js';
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
  hello: `#include <iostream>

int main() {
    std::cout << "Hello, C++!\\n";
    for (int i = 1; i <= 3; i++) {
        std::cout << "> line " << i << '\\n';
    }
    return 0;
}
`,
  fizzbuzz: `#include <iostream>

int main() {
    for (int n = 1; n <= 20; n++) {
        if (n % 15 == 0) std::cout << "FizzBuzz\\n";
        else if (n % 3 == 0) std::cout << "Fizz\\n";
        else if (n % 5 == 0) std::cout << "Buzz\\n";
        else std::cout << n << '\\n';
    }
    return 0;
}
`,
  vector: `#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> values{42, 7, 19, 73, 5, 58, 31};
    std::sort(values.begin(), values.end());
    for (int x : values) std::cout << x << ' ';
    std::cout << '\\n';
    return 0;
}
`,
  cin: `#include <iostream>
#include <string>

/* Run, then answer the prompts in the input bar below the output.
   (std::cout flushes on std::cin reads, so prompts appear live.) */
int main() {
    std::string name;
    std::cout << "What is your name? ";
    if (!std::getline(std::cin, name)) return 1;
    std::cout << "Hi " << name << "!\\n";
    int n;
    std::cout << "Give me a number: ";
    if (!(std::cin >> n)) return 1;
    for (int j = 0; j < n; j++) std::cout << j << '\\n';
    return 0;
}
`,
  syntax: `#include <iostream>

int main() {
    int x = ;
    return 0;
}
`,
};

const DEFAULT_DOC = SNIPPETS.hello;
const DOC_KEY = 'wc-doc-cpp';
const STDIN_KEY = 'wc-stdin-cpp';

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
  if (key === 'cin' && !ISOLATED && els.stdinArea && !els.stdinArea.value) els.stdinArea.value = '15\n';
  els.snippetSelect.value = '';
});

/* ---------------- stdin ---------------- */
if (els.stdinArea) {
  els.stdinArea.value = localStorage.getItem(STDIN_KEY) || '';
  els.stdinArea.addEventListener('input', () => localStorage.setItem(STDIN_KEY, els.stdinArea.value));
}

/* ---------------- engine ---------------- */
const engine = new CppCompiler();
let busy = false;
let ready = false;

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

function setBusy(next) {
  busy = next;
  renderStatus();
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

function printDiagnostics(diagnostics) {
  for (const d of diagnostics || []) {
    const where = d.file ? `${d.file}:${d.line ?? '?'}:${d.column ?? '?'}` : '';
    const cls = d.severity === 'warning' || d.severity === 'note' ? 'out-warn' : 'out-err';
    appendOutput(`${where ? where + ': ' : ''}${d.severity}: ${d.message}\n`, cls);
  }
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
    appendOutput('# engine ready — Clang/LLD compiling to WebAssembly (WASI)\n', 'out-meta');
    appendOutput('# press Run or Ctrl+Enter\n\n', 'out-meta');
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
  const started = performance.now();
  let interactive = null;
  if (!ISOLATED) noteInputSupport();
  if (ISOLATED) {
    const sab = new SharedArrayBuffer(16 + 65536);
    liveWriter = makeStdinWriter(sab);
    // Anything already typed in the stdin tab is fed first, then live input.
    if (els.stdinArea && els.stdinArea.value) liveWriter.write(els.stdinArea.value);
    interactive = {
      buffer: sab,
      onStdout: text => { appendOutput(text, 'out-stdout'); armInputBar(); },
      onStderr: text => appendOutput(text, 'out-stderr'),
    };
    armInputBar();
  }
  try {
    const result = await engine.run({
      files: { 'main.cpp': source },
      entry: 'main.cpp',
      stdin: ISOLATED ? '' : (els.stdinArea ? els.stdinArea.value : ''),
    }, interactive ? { interactive } : undefined);
    printDiagnostics(result.diagnostics);
    if (result.status === 'compile-error') {
      appendOutput(`\n✗ compilation failed · ${Math.round(result.durationMs)} ms\n`, 'out-err');
    } else if (result.status === 'link-error') {
      appendOutput(`\n✗ link failed · ${Math.round(result.durationMs)} ms\n`, 'out-err');
    } else {
      if (!interactive) {
        if (result.stdout) appendOutput(result.stdout, 'out-stdout');
        if (result.stderr) appendOutput(result.stderr, 'out-stderr');
      }
      if (result.status === 'trap') {
        appendOutput(`\n✗ runtime trap: ${result.trap?.message ?? 'unknown'}\n`, 'out-err');
      } else if (result.status === 'nonzero-exit') {
        appendOutput(`\n✗ exit ${result.exitCode} · ${Math.round(result.durationMs)} ms\n`, 'out-err');
      } else {
        appendOutput(`\n✓ exit 0 · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
      }
      if (result.outputTruncated)
        appendOutput('# output was truncated at the engine limit\n', 'out-meta');
    }
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    liveWriter = null;
    showInputBar(false);
    setBusy(false);
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping — the worker is interrupted…\n', 'out-meta');
  liveWriter?.eof();
  ready = false; // Keep Run disabled while the engine restarts.
  renderStatus();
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
