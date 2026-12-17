// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler JavaScript — premium front end for the PYLAB JavaScript engine.
// QuickJS runs each script in a fresh WASM context inside a Web Worker;
// this file only renders UI around the engine's public API.
import { JavaScriptEngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'),
  cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
};

/* Live interactive stdin needs SharedArrayBuffer, which browsers only expose
   to cross-origin isolated pages (COOP + COEP headers). Without it readline()
   still works, fed by the preloaded stdin tab only. */
const ISOLATED = self.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';

/* Input is asked for while the program runs, not before it. The bar opens when
   the program's own prompt reaches the console, or shortly after the run starts
   if the program reads input without printing anything first. */
let runWantsInput = false;
let promptTimer = null;

function armInputBar() {
  if (!runWantsInput || !ISOLATED || !els.inputBar || !els.inputBar.hidden) return;
  clearTimeout(promptTimer);
  promptTimer = setTimeout(() => { if (busy) showInputBar(true); }, 400);
}

const READS_INPUT = /\breadline\b/;

function noteInputSupport() {
  if (!runWantsInput || ISOLATED) return;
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
  hello: `console.log("Hello, JavaScript!");
for (let i = 1; i <= 3; i++) {
  console.log("> line", i);
}
`,
  fizzbuzz: `for (let n = 1; n <= 20; n++) {
  if (n % 15 === 0) console.log("FizzBuzz");
  else if (n % 3 === 0) console.log("Fizz");
  else if (n % 5 === 0) console.log("Buzz");
  else console.log(n);
}
`,
  array: `const prices = [4, 25, 9, 60, 12];

const discounted = prices
  .filter(p => p > 10)
  .map(p => Math.round(p * 0.8 * 100) / 100)
  .sort((a, b) => a - b);

console.log("in :", prices.join(", "));
console.log("out:", discounted.join(", "));
console.log("sum:", discounted.reduce((a, b) => a + b, 0));
`,
  input: `// Run, then answer in the input bar below the output.
const name = readline("What is your name? ");
if (name === null) {
  console.log("(no input - open the stdin tab or type below while it runs)");
} else {
  console.log("Hi " + name + "!");
  const n = Number(readline("Give me a number: "));
  for (let j = 0; j < n; j++) console.log(j);
}
`,
  error: `function explode() {
  throw new Error("boom from line 5");
}

explode();
`,
};

const DEFAULT_DOC = SNIPPETS.hello;
const DOC_KEY = 'wc-doc-js';
const STDIN_KEY = 'wc-stdin-js';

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
  language: 'javascript',
  dark,
  onChange: text => localStorage.setItem(DOC_KEY, text),
  onCursor: ({ line, col }) => { els.cursorPos.textContent = `Ln ${line}, Col ${col}`; },
  onRun: () => runCode(),
});
applyTheme();

els.snippetSelect.addEventListener('change', () => {
  const key = els.snippetSelect.value;
  if (key && SNIPPETS[key]) editor.setDoc(SNIPPETS[key]);
  els.snippetSelect.value = '';
});

/* ---------------- engine ---------------- */
const engine = new JavaScriptEngine();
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

function setBusy(next) {
  busy = next;
  renderStatus();
}

/* ---------------- pane tabs + live input ---------------- */
document.querySelectorAll('.ptab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ptab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab.dataset.pane));
  });
});
function showPane(name) {
  document.querySelector(`.ptab[data-pane="${name}"]`)?.click();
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
  appendOutput('# EOF sent\n', 'out-meta');
});

if (els.stdinArea) {
  els.stdinArea.value = localStorage.getItem(STDIN_KEY) || '';
  els.stdinArea.addEventListener('input', () => localStorage.setItem(STDIN_KEY, els.stdinArea.value));
}

function appendOutput(text, cls) {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  els.output.appendChild(span);
  els.output.scrollTop = els.output.scrollHeight;
}

function clearOutput() { els.output.textContent = ''; }

async function waitReady() {
  const deadline = Date.now() + 60_000;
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
    appendOutput('# engine ready — QuickJS (WASM), a fresh context per run\n', 'out-meta');
    appendOutput('# press Run or Ctrl+Enter\n\n', 'out-meta');
  } catch (error) {
    setLoading(false);
    els.runLabel.textContent = 'Failed';
    els.runBtn.disabled = true;
    els.bootNote.querySelector('p').innerHTML =
      `<strong>Engine failed to start</strong><br/>${escapeHtml(error.message)}<br/>` +
      'The runtime is bundled locally — check the console and reload.';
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
  runWantsInput = READS_INPUT.test(source);
  if (!ISOLATED && runWantsInput && !(els.stdinArea && els.stdinArea.value.trim())) {
    noteInputSupport();
    refuseWithoutInput();
    return;
  }
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  const started = performance.now();
  let interactive = null;
  runWantsInput = READS_INPUT.test(source);
  noteInputSupport();
  if (ISOLATED) {
    const sab = new SharedArrayBuffer(16 + 65536);
    liveWriter = makeStdinWriter(sab);
    interactive = {
      buffer: sab,
      stdin: els.stdinArea ? els.stdinArea.value : '',
      onStream: (channel, text) => {
        appendOutput(text, channel === 'stdout' ? 'out-stdout' : 'out-stderr');
        armInputBar();
      },
    };
    armInputBar();
  } else if (els.stdinArea && els.stdinArea.value) {
    interactive = { buffer: null, stdin: els.stdinArea.value };
  }
  try {
    const result = await engine.run({ source, filename: 'main.js', ...(interactive ? { interactive } : {}) });
    if (!interactive?.onStream) {
      if (result.stdout) appendOutput(result.stdout, 'out-stdout');
      if (result.stderr) appendOutput(result.stderr, 'out-stderr');
    }
    if (result.status === 'ok') {
      appendOutput(`\n✓ done · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
    } else if (result.status === 'program-error') {
      appendOutput(`\n✗ ${result.error.name}: ${result.error.message}\n`, 'out-err');
    } else {
      appendOutput(`\n✗ engine error: ${result.error.message}\n`, 'out-err');
    }
    if (result.truncated)
      appendOutput('# output was truncated at the engine limit\n', 'out-meta');
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    clearTimeout(promptTimer);
    runWantsInput = false;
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
