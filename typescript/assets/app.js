// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler TypeScript — the front end.
// This file only draws and listens. Everything about compiling and running
// lives behind engine/index.js, which exposes init / run / feed / stop and
// reports output, diagnostics and errors back to here.
import { TypeScriptEngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'),
  bootMsg: $('bootMsg'), bootMeter: $('bootMeter'), bootFill: $('bootFill'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
  diagList: $('diagList'), diagCount: $('diagCount'), modeSelect: $('modeSelect'),
};

/* Live input needs SharedArrayBuffer, which needs a cross-origin isolated page.
   Without the two headers the stdin tab is the program's whole input. */
const ISOLATED = self.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';

/* True while the running program is expected to ask for a line. */
let runWantsInput = false;
let promptTimer = null;

/* The input bar belongs to the run: it appears the moment the program pauses
   for a line, which is when its prompt reaches the console. */
function armInputBar() {
  if (!runWantsInput || !ISOLATED) return;
  if (!els.inputBar.hidden) return;
  clearTimeout(promptTimer);
  promptTimer = setTimeout(() => { if (busy) showInputBar(true); }, 400);
}

const READS_INPUT = /\breadline\b/;

function noteInputSupport(source) {
  if (!runWantsInput) return;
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

const EXAMPLES = {
  hello: `interface Point {
  x: number;
  y: number;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const origin: Point = { x: 0, y: 0 };
const target: Point = { x: 3, y: 4 };

console.log("origin to target:", distance(origin, target));
console.log("typed, checked and compiled before it runs");
`,
  classes: `type Shape =
  | { kind: "circle"; radius: number }
  | { kind: "rect"; width: number; height: number };

function area(shape: Shape): number {
  switch (shape.kind) {
    case "circle":
      return Math.PI * shape.radius ** 2;
    case "rect":
      return shape.width * shape.height;
  }
}

const shapes: Shape[] = [
  { kind: "circle", radius: 2 },
  { kind: "rect", width: 3, height: 4 },
];

for (const shape of shapes) {
  console.log(shape.kind.padEnd(6), area(shape).toFixed(3));
}
`,
  generics: `class Stack<T> {
  private items: T[] = [];

  push(item: T): void {
    this.items.push(item);
  }

  pop(): T | undefined {
    return this.items.pop();
  }

  get size(): number {
    return this.items.length;
  }
}

const stack = new Stack<number>();
for (let i = 1; i <= 5; i++) stack.push(i * i);
console.log("size:", stack.size);

while (stack.size > 0) console.log("pop", stack.pop());
`,
  input: `// Run, then answer in the input bar under the output.
const name: string | null = readline("Your name? ");

if (name === null) {
  console.log("(no input: use the input bar, or the stdin tab)");
} else {
  console.log("Hello, " + name + "!");
  const raw: string | null = readline("Count to: ");
  const limit: number = Number(raw ?? 0);
  for (let i = 1; i <= limit; i++) console.log(i);
}
`,
  typeerror: `// Type checking is real: this compiles with a diagnostic, and the
// Problems tab shows the line and the reason.
function add(a: number, b: number): number {
  return a + b;
}

console.log(add(2, 3));
console.log(add("2", 3));

const label: string = 42;
console.log(label);
`,
};

const DOC_KEY = 'wc-doc-typescript';
const STDIN_KEY = 'wc-stdin-typescript';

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
  doc: localStorage.getItem(DOC_KEY) || EXAMPLES.hello,
  language: 'typescript',
  dark,
  onChange: text => localStorage.setItem(DOC_KEY, text),
  onCursor: ({ line, col }) => { els.cursorPos.textContent = `Ln ${line}, Col ${col}`; },
  onRun: () => runCode(),
});
applyTheme();

els.snippetSelect.addEventListener('change', () => {
  const key = els.snippetSelect.value;
  if (key && EXAMPLES[key]) editor.setDoc(EXAMPLES[key]);
  els.snippetSelect.value = '';
});

/* ---------------- panes ---------------- */
document.querySelectorAll('.ptab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ptab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab.dataset.pane));
  });
});
function showPane(name) {
  document.querySelector(`.ptab[data-pane="${name}"]`)?.click();
}

/* ---------------- output ---------------- */
function appendOutput(text, cls) {
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  els.output.appendChild(span);
  els.output.scrollTop = els.output.scrollHeight;
}
function clearOutput() { els.output.textContent = ''; }

/* ---------------- diagnostics ---------------- */
function clearDiagnostics() {
  els.diagList.textContent = '';
  els.diagCount.textContent = '';
}

function renderDiagnostics(diagnostics) {
  clearDiagnostics();
  const errors = diagnostics.filter(d => d.severity === 'error').length;
  const warnings = diagnostics.filter(d => d.severity === 'warning').length;
  els.diagCount.textContent = diagnostics.length ? String(diagnostics.length) : '';
  if (!diagnostics.length) {
    const note = document.createElement('div');
    note.className = 'diag-empty';
    note.textContent = 'No diagnostics. Type check passed.';
    els.diagList.appendChild(note);
    return;
  }
  for (const d of diagnostics) {
    const item = document.createElement('div');
    item.className = 'diag-item ' + (d.severity === 'error' ? 'error' : 'warning');
    const pos = document.createElement('span');
    pos.className = 'diag-pos';
    pos.textContent = d.line ? `${d.line}:${d.col}` : 'global';
    const text = document.createElement('span');
    text.className = 'diag-text';
    text.textContent = d.message;
    const code = document.createElement('span');
    code.className = 'diag-code';
    code.textContent = 'TS' + d.code;
    text.appendChild(code);
    item.append(pos, text);
    if (d.line) item.addEventListener('click', () => editor.goto(d.line, d.col));
    els.diagList.appendChild(item);
  }
  const summary = document.createElement('div');
  summary.className = 'grid-note';
  summary.textContent = `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`;
  els.diagList.appendChild(summary);
}

/* ---------------- live input ---------------- */
let liveActive = false;
function showInputBar(show) {
  liveActive = show;
  els.inputBar.hidden = !show;
  if (show) els.stdinInput.focus();
}

els.inputBar.addEventListener('submit', (event) => {
  event.preventDefault();
  const value = els.stdinInput.value;
  if (!liveActive) return;
  if (engine.feed(value + '\n')) {
    appendOutput(value + '\n', 'out-stdin');
    els.stdinInput.value = '';
  } else {
    appendOutput('# input not sent: the buffer is full or input is closed\n', 'out-warn');
  }
});

els.eofBtn.addEventListener('click', () => {
  engine.eof();
  showInputBar(false);
  appendOutput('# end of input sent\n', 'out-meta');
});

els.stdinArea.value = localStorage.getItem(STDIN_KEY) || '';
els.stdinArea.addEventListener('input', () => localStorage.setItem(STDIN_KEY, els.stdinArea.value));

/* ---------------- engine ---------------- */
let streamSink = null;
let streamed = false;
const engine = new TypeScriptEngine({
  onOutput: (text, channel) => {
    if (!streamSink) return;
    streamed = true;
    appendOutput(text, channel === 'stderr' ? 'out-stderr' : 'out-stdout');
    armInputBar();
  },
  onProgress: (done, total) => {
    if (els.bootMeter.hidden) return;
    els.bootFill.style.width = Math.round((done / total) * 100) + '%';
    els.bootMsg.textContent = `loading the type libraries ${done}/${total}`;
  },
});

let ready = false;
let busy = false;

function renderStatus() {
  els.runBtn.disabled = !ready || busy;
  els.stopBtn.disabled = !busy;
}
function setBusy(next) { busy = next; renderStatus(); }

async function boot() {
  els.runLabel.textContent = 'Loading…';
  els.runBtn.classList.add('loading');
  try {
    await engine.init();
    ready = true;
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Run';
    renderStatus();
    els.bootNote.style.display = 'none';
    appendOutput('# engine ready: TypeScript 5.9.3, emitted JavaScript on QuickJS\n', 'out-meta');
    appendOutput('# Run compiles first, then runs. Ctrl+Enter also runs.\n\n', 'out-meta');
  } catch (error) {
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Failed';
    els.runBtn.disabled = true;
    els.bootMsg.innerHTML = '<strong>Engine failed to start</strong>';
    const detail = document.createElement('div');
    detail.textContent = error.message;
    els.bootMsg.appendChild(detail);
    els.bootNote.querySelector('.spinner').style.display = 'none';
    els.bootMeter.hidden = true;
  }
}

async function runCode() {
  if (!ready || busy) {
    if (!ready) appendOutput('# the engine is still starting\n', 'out-meta');
    else appendOutput('# a program is still running: press Stop first\n', 'out-warn');
    return;
  }
  const source = editor.getDoc();
  const mode = els.modeSelect.value;
  clearOutput();
  runWantsInput = READS_INPUT.test(source);
  if (!ISOLATED && runWantsInput && !(els.stdinArea && els.stdinArea.value.trim())) {
    noteInputSupport(source);
    refuseWithoutInput();
    return;
  }
  clearDiagnostics();
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  const started = performance.now();
  streamSink = true;
  streamed = false;
  runWantsInput = READS_INPUT.test(source);
  noteInputSupport(source);
  armInputBar();
  try {
    const result = await engine.run(source, {
      stdin: els.stdinArea.value,
      live: ISOLATED,
      strict: mode !== 'loose',
      transpileOnly: mode === 'transpile',
    });
    renderDiagnostics(result.diagnostics || []);
    if (!streamed) {
      if (result.stdout) appendOutput(result.stdout, 'out-stdout');
      if (result.stderr) appendOutput(result.stderr, 'out-stderr');
    }
    if (result.status === 'ok') {
      appendOutput(`\n✓ done · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
      if (result.hasTypeErrors) {
        appendOutput('# it ran, but the type check reported errors — see Problems\n', 'out-warn');
        els.diagCount.textContent = String((result.diagnostics || []).length);
      }
    } else if (result.status === 'program-error') {
      appendOutput(`\n✗ ${result.error.name}: ${result.error.message}\n`, 'out-err');
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.error.message}. Stop is also available while a program runs.\n`, 'out-warn');
    } else if (result.status === 'compile-error') {
      appendOutput('\n✗ compilation produced no JavaScript — see Problems\n', 'out-err');
      showPane('problems');
    } else {
      appendOutput(`\n✗ engine error: ${result.error?.message || 'unknown'}\n`, 'out-err');
    }
    if (result.truncated) appendOutput('# output was truncated at the engine limit\n', 'out-meta');
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    streamSink = null;
    clearTimeout(promptTimer);
    runWantsInput = false;
    showInputBar(false);
    setBusy(false);
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping — the runtime is replaced\n', 'out-meta');
  engine.eof();
  ready = false;
  renderStatus();
  els.runLabel.textContent = 'Restarting…';
  els.runBtn.classList.add('loading');
  const ok = await engine.stop();
  ready = ok;
  els.runBtn.classList.remove('loading');
  els.runLabel.textContent = ok ? 'Run' : 'Failed';
  renderStatus();
});

boot();
