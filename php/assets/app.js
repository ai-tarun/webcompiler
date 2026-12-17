// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU General
// Public License, version 2 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler PHP — the front end.
// This file only draws and listens. Everything about running PHP lives behind
// engine/index.js: init, run, stop, dispose.
//
// One difference from the other compiler apps, and it is deliberate: this
// engine cannot pause a running program for a line, so input is supplied before
// the run from the stdin tab. The console says so, the stdin tab says so, and
// the README says why.
import { PhpEngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'),
};

const EXAMPLES = {
  hello: `<?php
echo "Hello, PHP ", PHP_VERSION, "!\\n";

$names = ["PHP", "WASM", "browser"];
foreach ($names as $i => $name) {
    printf("%d: %s\\n", $i + 1, $name);
}

echo str_repeat("-", 24), "\\n";
echo "today is ", date("l"), "\\n";
`,
  arrays: `<?php
$inventory = [
    ["name" => "apple", "price" => 0.5, "qty" => 12],
    ["name" => "bread", "price" => 2.4, "qty" => 3],
    ["name" => "cheese", "price" => 6.0, "qty" => 1],
];

$total = 0;
foreach ($inventory as $item) {
    $line = $item["qty"] * $item["price"];
    $total += $line;
    printf("%-8s %3d x %5.2f = %6.2f\\n", $item["name"], $item["qty"], $item["price"], $line);
}

echo str_repeat("-", 30), "\\n";
printf("total: %.2f\\n", $total);

usort($inventory, fn($a, $b) => $b["price"] <=> $a["price"]);
echo "priciest: ", $inventory[0]["name"], "\\n";
`,
  classes: `<?php
interface Shape { public function area(): float; }

class Circle implements Shape {
    public function __construct(private float $r) {}
    public function area(): float { return M_PI * $this->r ** 2; }
}

class Rect implements Shape {
    public function __construct(private float $w, private float $h) {}
    public function area(): float { return $this->w * $this->h; }
}

$shapes = [new Circle(2), new Rect(3, 4)];
foreach ($shapes as $shape) {
    printf("%-8s %8.3f\\n", (new ReflectionClass($shape))->getShortName(), $shape->area());
}
`,
  input: `<?php
// Put the answers in the stdin tab before pressing Run: this engine cannot
// pause a running program for input.
$name = trim(fgets(STDIN));
echo "Hello, ", $name, "!\\n";

$n = (int) fgets(STDIN);
for ($i = 1; $i <= $n; $i++) {
    echo $i, "\\n";
}
`,
  error: `<?php
function divide($a, $b) {
    return $a / $b;
}

echo "10 / 2 = ", divide(10, 2), "\\n";
echo $undefinedVariable;
`,
};

const DOC_KEY = 'wc-doc-php';
const STDIN_KEY = 'wc-stdin-php';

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
  language: 'php',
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

els.stdinArea.value = localStorage.getItem(STDIN_KEY) || '';
els.stdinArea.addEventListener('input', () => localStorage.setItem(STDIN_KEY, els.stdinArea.value));

/* ---------------- engine ---------------- */
let streamed = false;
const engine = new PhpEngine({
  onOutput: (text, channel) => {
    streamed = true;
    appendOutput(text, channel === 'stderr' ? 'out-stderr' : 'out-stdout');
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
    appendOutput('# engine ready: PHP 8.3 on WebAssembly, 18 MB, loaded once from this folder\n', 'out-meta');
    appendOutput('# input: this engine cannot pause a running program for a line.\n', 'out-warn');
    appendOutput('# put the program input in the stdin tab before pressing Run.\n\n', 'out-warn');
  } catch (error) {
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Failed';
    els.runBtn.disabled = true;
    els.bootMsg.innerHTML = '<strong>Engine failed to start</strong>';
    const detail = document.createElement('div');
    detail.textContent = error.message;
    els.bootMsg.appendChild(detail);
    els.bootNote.querySelector('.spinner').style.display = 'none';
  }
}

async function runCode() {
  if (!ready || busy) {
    if (!ready) appendOutput('# the engine is still starting\n', 'out-meta');
    else appendOutput('# a program is still running: press Stop first\n', 'out-warn');
    return;
  }
  const source = editor.getDoc();
  const stdin = els.stdinArea.value;
  clearOutput();
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  streamed = false;
  if (/fgets\s*\(\s*STDIN|fgets\s*\(\s*\$stdin|readline\s*\(/.test(source) && !stdin) {
    appendOutput('# this program reads input and the stdin tab is empty: it will read end-of-input.\n', 'out-warn');
    appendOutput('# fill the stdin tab first, one line per read.\n\n', 'out-warn');
  }
  const started = performance.now();
  try {
    const result = await engine.run(source, { stdin });
    if (result.status === 'ok') {
      appendOutput(`\n✓ done · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.error.message}\n`, 'out-warn');
    } else {
      appendOutput(`\n✗ ${result.error.message}\n`, 'out-err');
    }
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    setBusy(false);
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping — the PHP runtime is replaced\n', 'out-meta');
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
