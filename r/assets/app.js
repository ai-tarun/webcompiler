// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler R — the front end.
// This file only draws and listens. Everything about running R lives behind
// engine/index.js: init, run, feed, eof, stop.
import { REngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
};

/* Live input needs SharedArrayBuffer, which browsers only expose to cross-origin
   isolated pages (COOP + COEP headers). webR parks a read on a synchronous
   request, so without the headers a program stops at its first read. */
const ISOLATED = self.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';
const READS_INPUT = /\b(readline|readLines|scan)\s*\(/;
let inputNoted = false;

const EXAMPLES = {
  hello: `cat("Hello, R", R.version.string, "\\n\\n")

squares <- (1:10)^2
cat("squares:", squares, "\\n")
cat("mean:", mean(squares), " sd:", round(sd(squares), 3), "\\n")

words <- c("wasm", "browser", "vectorised")
for (i in seq_along(words)) {
  cat(sprintf("%d: %-12s %d letters\\n", i, words[i], nchar(words[i])))
}
`,
  dataframes: `# mtcars ships with R, so there is data to work with out of the box.
head(mtcars[, c("mpg", "cyl", "hp", "wt")])

cat("\\nrows:", nrow(mtcars), " mean mpg:", round(mean(mtcars$mpg), 2), "\\n\\n")

by_cyl <- aggregate(mpg ~ cyl, data = mtcars, FUN = function(x) c(n = length(x), mean = mean(x)))
print(by_cyl)

heaviest <- mtcars[order(-mtcars$wt), c("wt", "mpg")]
cat("\\nheaviest car:", rownames(heaviest)[1], "at", heaviest$wt[1], "1000 lbs\\n")
`,
  functions: `fib <- function(n) {
  if (n < 2) return(n)
  fib(n - 1) + fib(n - 2)
}

cat("first 10 fibonacci:", sapply(0:9, fib), "\\n")

make_counter <- function() {
  count <- 0
  function() {
    count <<- count + 1
    count
  }
}
tick <- make_counter()
invisible(tick()); invisible(tick())
cat("counter after three calls:", tick(), "\\n")

stats_of <- function(x) list(n = length(x), mean = mean(x), sd = sd(x))
str(stats_of(c(4, 8, 15, 16, 23, 42)))
`,
  input: `# Run, then answer in the bar under the output.
name <- readline("Your name? ")
cat("Hello,", name, "!\\n")

n <- as.integer(readline("Count to: "))
for (i in seq_len(n)) cat(i, " ")
cat("\\n")

cat("Three numbers, space separated: ")
nums <- scan("", n = 3, quiet = TRUE)
cat("sum:", sum(nums), " mean:", mean(nums), "\\n")
`,
  error: `divide <- function(a, b) a / b

cat("10 / 2 =", divide(10, 2), "\\n")
cat("10 / 0 =", divide(10, 0), "\\n")
undefined_function(42)
`,
};

const DOC_KEY = 'wc-doc-r';
const STDIN_KEY = 'wc-stdin-r';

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
  language: 'r',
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

/* Printed once, before a run that reads input, on a host that cannot pause R for
   a line. The run still starts; it stops at its first read, under this note. */
function noteInputSupport() {
  if (ISOLATED || inputNoted) return;
  inputNoted = true;
  appendOutput(
    '# live input needs the page to be cross-origin isolated, and this host did not send\n' +
    '# Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp,\n' +
    '# so this program will stop at its first read. The stdin tab is a scratch pad only.\n' +
    '# Cloudflare Pages and Netlify send both headers from the bundled _headers file; see\n' +
    '# the README, "Live input and hosting".\n',
    'out-warn',
  );
}

const inputFailure = error =>
  /sync-request|PostMessage channel/i.test(`${(error && error.message) || ''} ${(error && error.detail) || ''}`);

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
const engine = new REngine({
  onOutput: (text, channel) => appendOutput(text, channel === 'stderr' ? 'out-stderr' : 'out-stdout'),
  // The bar appears the moment R asks for a line and shows the prompt it sent.
  // It stays for the rest of the run, so EOF and a second read stay reachable.
  onInputNeeded: (needed, prompt) => {
    if (needed) {
      els.stdinInput.placeholder = prompt && prompt.trim() ? prompt.trim() : 'program is waiting for input…';
      showInputBar(true);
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
    appendOutput('# engine ready: R 4.6.0 on WebAssembly\n', 'out-meta');
    appendOutput('# Run, or Ctrl+Enter. readline(), scan() and readLines() wait for the bar under the output.\n\n', 'out-meta');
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
  if (!ISOLATED && READS_INPUT.test(source)) noteInputSupport();
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  const started = performance.now();
  try {
    const result = await engine.run(source);
    if (result.status === 'ok') {
      appendOutput(`\n✓ done · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.error.message}\n`, 'out-warn');
    } else if (inputFailure(result.error)) {
      appendOutput('\n✗ stopped at a read: R can only ask for a line when the page is cross-origin isolated, and this host did not send the two headers.\n', 'out-err');
    } else {
      appendOutput(`\n✗ ${result.error.message}\n`, 'out-err');
      if (result.error.detail) appendOutput(result.error.detail + '\n', 'out-meta');
    }
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    showInputBar(false);
    setBusy(false);
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping: the R runtime is replaced\n', 'out-meta');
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
