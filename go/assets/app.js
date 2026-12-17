// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler Go — the front end.
// This file only draws and listens. Everything about compiling and running Go
// lives behind engine/index.js, which exposes init / run / feed / eof / stop /
// dispose and reports output, diagnostics and input requests back here.
import { GoEngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
  diagList: $('diagList'), diagCount: $('diagCount'),
};

const EXAMPLES = {
  hello: `package main

import "fmt"

func main() {
	fmt.Println("Hello, Go on WebAssembly!")
	for i := 1; i <= 3; i++ {
		fmt.Println("line", i)
	}
}
`,
  structs: `package main

import (
	"fmt"
	"math"
)

type Shape interface {
	Area() float64
	Name() string
}

type Circle struct{ R float64 }
type Square struct{ Side float64 }

func (c Circle) Area() float64 { return math.Pi * c.R * c.R }
func (c Circle) Name() string  { return "circle" }

func (s Square) Area() float64 { return s.Side * s.Side }
func (s Square) Name() string  { return "square" }

type Point struct {
	X, Y int
}

func (p Point) Add(q Point) Point { return Point{p.X + q.X, p.Y + q.Y} }

func main() {
	p := Point{3, 4}
	fmt.Println(p, "plus", Point{1, 1}, "=", p.Add(Point{1, 1}))

	shapes := []Shape{Circle{2}, Square{3}}
	for _, s := range shapes {
		fmt.Printf("%-7s area %.3f\\n", s.Name(), s.Area())
	}
}
`,
  goroutines: `package main

import (
	"fmt"
	"sync"
)

func worker(id int, jobs <-chan int, results chan<- int, wg *sync.WaitGroup) {
	defer wg.Done()
	for job := range jobs {
		results <- job * job
	}
}

func main() {
	jobs := make(chan int, 10)
	results := make(chan int, 10)

	var wg sync.WaitGroup
	for w := 1; w <= 3; w++ {
		wg.Add(1)
		go worker(w, jobs, results, &wg)
	}

	for i := 1; i <= 6; i++ {
		jobs <- i
	}
	close(jobs)

	wg.Wait()
	close(results)

	total := 0
	for value := range results {
		fmt.Println("square:", value)
		total += value
	}
	fmt.Println("sum of squares:", total)
}
`,
  input: `package main

import (
	"bufio"
	"fmt"
	"os"
	"strconv"
	"strings"
)

func main() {
	in := bufio.NewScanner(os.Stdin)

	fmt.Print("Your name? ")
	if !in.Scan() {
		fmt.Println("no input")
		return
	}
	name := strings.TrimSpace(in.Text())

	fmt.Print("How many lines to count? ")
	if !in.Scan() {
		fmt.Println("no input")
		return
	}
	count, err := strconv.Atoi(strings.TrimSpace(in.Text()))
	if err != nil {
		fmt.Println("not a number:", err)
		return
	}

	fmt.Printf("Hello, %s!\\n", name)
	for i := 1; i <= count; i++ {
		fmt.Println(" ", i)
	}
	fmt.Println("Done.")
}
`,
  error: `package main

import "fmt"

func third(values []int) int {
	return values[2]
}

func main() {
	values := []int{10, 20}
	fmt.Println("about to read index 2 of a 2 element slice")
	fmt.Println(third(values))
}
`,
};

const DOC_KEY = 'wc-doc-go';
const STDIN_KEY = 'wc-stdin-go';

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
  language: 'go',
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

function renderDiagnostics(diagnostics, note) {
  clearDiagnostics();
  if (!diagnostics.length) {
    const empty = document.createElement('div');
    empty.className = 'diag-empty';
    empty.textContent = note || 'No diagnostics. The Go compiler is happy with this file.';
    els.diagList.appendChild(empty);
    return;
  }
  const errors = diagnostics.filter(d => d.severity === 'error').length;
  const warnings = diagnostics.filter(d => d.severity === 'warning').length;
  els.diagCount.textContent = String(diagnostics.length);
  for (const d of diagnostics) {
    const item = document.createElement('div');
    item.className = 'diag-item ' + (d.severity === 'error' ? 'error' : 'warning');
    const pos = document.createElement('span');
    pos.className = 'diag-pos';
    pos.textContent = d.line ? `${d.line}${d.column ? ':' + d.column : ''}` : (d.file || 'go');
    const text = document.createElement('span');
    text.className = 'diag-text';
    text.textContent = d.message;
    const code = document.createElement('span');
    code.className = 'diag-code';
    code.textContent = d.tool === 'go' ? 'go' : (d.tool || 'go');
    text.appendChild(code);
    item.append(pos, text);
    if (d.line) item.addEventListener('click', () => editor.goto(d.line, d.column || 1));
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
  if (show === liveActive && els.inputBar.hidden === !show) return;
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
    showInputBar(false);
  } else {
    appendOutput('# input not sent: the program is not reading right now\n', 'out-warn');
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
let streamed = false;
let loadedPackages = 0;
const engine = new GoEngine({
  onOutput: (text, channel) => {
    streamed = true;
    const cls = channel === 'stderr' ? 'out-stderr' : channel === 'stdin' ? 'out-stdin' : channel === 'meta' ? 'out-meta' : 'out-stdout';
    appendOutput(text, cls);
  },
  onStatus: (status) => {
    if (!busy) return;
    if (status === 'compiling') els.runLabel.textContent = 'Compiling…';
    else if (status === 'linking') els.runLabel.textContent = 'Linking…';
    else if (status === 'warming') els.runLabel.textContent = 'Warming up…';
    else if (status === 'running') els.runLabel.textContent = 'Running…';
  },
  /* The program reached a read on os.Stdin and is parked. */
  onInputRequest: (waiting) => {
    showInputBar(Boolean(waiting));
  },
  /* The compiler pulls standard-library packages from this folder on demand;
     keep the count in the Run button rather than in the output. */
  onProgress: (event) => {
    if (event.stage !== 'stdload') return;
    loadedPackages = event.count;
    if (busy) {
      const mb = (event.bytes / 1048576).toFixed(1);
      els.runLabel.textContent = `Compiling… ${loadedPackages} pkgs, ${mb} MB`;
    }
  },
});

let ready = false;
let busy = false;
function renderStatus() {
  els.runBtn.disabled = !ready || busy;
  els.stopBtn.disabled = !busy;
}
function setBusy(next) { busy = next; renderStatus(); }

function ms(value) {
  const n = Math.round(value);
  return n < 1000 ? n + ' ms' : (n / 1000).toFixed(n < 10000 ? 2 : 1) + ' s';
}

async function boot() {
  els.runLabel.textContent = 'Loading…';
  els.runBtn.classList.add('loading');
  try {
    const info = await engine.init();
    ready = true;
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Run';
    renderStatus();
    els.bootNote.style.display = 'none';
    const sizes = info.sizes || {};
    appendOutput(`# engine ready: Go ${info.goVersion || ''} cmd/compile and cmd/link, compiled to WebAssembly\n`, 'out-meta');
    appendOutput(`# toolchain vendored: ${((sizes.compile || 0) / 1048576).toFixed(1)} MB compiler + ${((sizes.link || 0) / 1048576).toFixed(1)} MB linker, loaded once\n`, 'out-meta');
    appendOutput(`# standard library: ${info.packages || 0} packages, fetched from this folder the first time a program imports one\n`, 'out-meta');
    appendOutput('# Run compiles with cmd/compile, links with cmd/link, then runs the module. Ctrl+Enter also runs.\n\n', 'out-meta');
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
  clearOutput();
  clearDiagnostics();
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  const started = performance.now();
  streamed = false;
  try {
    const result = await engine.run(source, { stdin: els.stdinArea.value });
    renderDiagnostics(result.diagnostics || []);
    if (result.status === 'compile-error') {
      const errors = (result.diagnostics || []).filter(d => d.severity === 'error');
      if (errors.length) {
        showPane('problems');
        appendOutput(`\n✗ the Go compiler found ${errors.length} error${errors.length === 1 ? '' : 's'}: see Problems\n`, 'out-err');
        const first = errors[0];
        appendOutput(`  ${first.file}:${first.line}: ${first.message}\n`, 'out-err');
      } else {
        appendOutput(`\n✗ ${result.error ? result.error.message : 'the build produced no module'}\n`, 'out-err');
        showPane('problems');
      }
    } else if (result.status === 'ok') {
      const t = result.timings || {};
      appendOutput(`\n✓ done · ${ms(result.durationMs)}\n`, 'out-ok');
      appendOutput(`# compile ${ms(t.compile || 0)} · link ${ms(t.link || 0)} · program ${ms(t.program || 0)}\n`, 'out-meta');
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.error.message}\n`, 'out-warn');
    } else if (result.status === 'stopped') {
      appendOutput(`\n# stopped\n`, 'out-meta');
    } else {
      appendOutput(`\n✗ ${result.error ? result.error.message : 'the program stopped'}\n`, 'out-err');
      if (result.error && result.error.detail) appendOutput(`# ${result.error.detail}\n`, 'out-meta');
    }
    if (result.truncated) appendOutput('# output was truncated at the engine limit\n', 'out-meta');
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    showInputBar(false);
    setBusy(false);
    els.runLabel.textContent = ready ? 'Run' : els.runLabel.textContent;
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping — the program Worker is replaced\n', 'out-meta');
  engine.eof();
  showInputBar(false);
  const ok = await engine.stop();
  ready = ok;
  els.runLabel.textContent = ok ? 'Run' : 'Failed';
  renderStatus();
});

boot();
