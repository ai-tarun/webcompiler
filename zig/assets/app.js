// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler Zig — the front end.
// This file only draws and listens. Everything about compiling and running Zig
// lives behind engine/index.js: init, run, feed, eof, stop.
import { ZigEngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = (id) => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
};

const ISOLATED = self.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';

let runWantsInput = false;
let promptTimer = null;

/* The input bar belongs to the run: it appears the moment the program pauses
   for a line, which is when the runtime reports it is waiting. */
function armInputBar() {
  if (!runWantsInput || !ISOLATED) return;
  if (!els.inputBar.hidden) return;
  clearTimeout(promptTimer);
  promptTimer = setTimeout(() => { if (busy) showInputBar(true); }, 150);
}

let inputNoted = false;

const READS_INPUT = /\bstdin\s*\(\s*\)/;

function noteInputSupport() {
  if (!runWantsInput || ISOLATED || inputNoted) return;
  inputNoted = true;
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
  hello: `const std = @import("std");

pub fn main() !void {
    const io = std.Io.Threaded.global_single_threaded.io();

    var buf: [1024]u8 = undefined;
    var fw = std.Io.File.stdout().writerStreaming(io, &buf);
    const out = &fw.interface;

    try out.print("Hello, Zig {s}!\\n", .{@import("builtin").zig_version_string});
    try out.writeAll("compiled to WebAssembly, running in your browser\\n");
    try out.flush();
}
`,
  data: `const std = @import("std");

const Item = struct {
    name: []const u8,
    price: u64, // paise
    qty: u32,
};

pub fn main() !void {
    const io = std.Io.Threaded.global_single_threaded.io();

    var buf: [2048]u8 = undefined;
    var fw = std.Io.File.stdout().writerStreaming(io, &buf);
    const out = &fw.interface;

    const items = [_]Item{
        .{ .name = "apple", .price = 50, .qty = 12 },
        .{ .name = "bread", .price = 240, .qty = 3 },
        .{ .name = "cheese", .price = 600, .qty = 1 },
    };

    var total: u64 = 0;
    for (items) |item| {
        const line = item.price * item.qty;
        total += line;
        try out.print("{s:<8} {d:>3} x {d:>4}.{d:0>2} = {d:>6}.{d:0>2}\\n", .{
            item.name, item.qty, item.price / 100, item.price % 100, line / 100, line % 100,
        });
    }
    try out.writeAll("------------------------------\\n");
    try out.print("total: {d}.{d:0>2}\\n", .{ total / 100, total % 100 });
    try out.flush();
}
`,
  functions: `const std = @import("std");

fn fib(n: u32) u64 {
    if (n < 2) return n;
    return fib(n - 1) + fib(n - 2);
}

pub fn main() !void {
    const io = std.Io.Threaded.global_single_threaded.io();

    var buf: [2048]u8 = undefined;
    var fw = std.Io.File.stdout().writerStreaming(io, &buf);
    const out = &fw.interface;

    var i: u32 = 0;
    while (i <= 15) : (i += 1) {
        try out.print("{d} ", .{fib(i)});
    }
    try out.writeAll("\\n");

    var list = [_]i32{ 5, 3, 9, 1, 7 };
    std.mem.sort(i32, &list, {}, std.sort.asc(i32));
    for (list) |v| try out.print("{d} ", .{v});
    try out.writeAll("\\n");
    try out.flush();
}
`,
  input: `const std = @import("std");

pub fn main() !void {
    const io = std.Io.Threaded.global_single_threaded.io();

    var wbuf: [1024]u8 = undefined;
    var fw = std.Io.File.stdout().writerStreaming(io, &wbuf);
    const out = &fw.interface;

    var rbuf: [1024]u8 = undefined;
    var fr = std.Io.File.stdin().readerStreaming(io, &rbuf);
    const in = &fr.interface;

    try out.writeAll("Your name? ");
    try out.flush();

    const name = (try in.takeDelimiter('\\n')) orelse "nobody";
    try out.print("Hello, {s}!\\n", .{name});

    try out.writeAll("Count to: ");
    try out.flush();

    const digits = (try in.takeDelimiter('\\n')) orelse "0";
    const n = std.fmt.parseInt(u32, std.mem.trim(u8, digits, " \\r"), 10) catch 0;

    var i: u32 = 1;
    while (i <= n) : (i += 1) {
        try out.print("{d}{s}", .{ i, if (i == n) "\\n" else " " });
    }
    try out.flush();
}
`,
  error: `const std = @import("std");

pub fn main() !void {
    const io = std.Io.Threaded.global_single_threaded.io();

    var buf: [1024]u8 = undefined;
    var fw = std.Io.File.stdout().writerStreaming(io, &buf);
    const out = &fw.interface;

    try out.writeAll("about to step outside an array\\n");
    try out.flush();

    const data = [_]u8{ 1, 2, 3 };
    var i: usize = 0;
    i += 7; // not a compile error: the check happens at run time

    try out.print("data[{d}] = {d}\\n", .{ i, data[i] });
    try out.flush();
}
`,
};

const DOC_KEY = 'wc-doc-zig';
const STDIN_KEY = 'wc-stdin-zig';
const DIAGNOSTIC = /^(?:\.\/)?main\.zig:(\d+):(\d+): (error|note|warning): (.*)$/;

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
  language: 'zig',
  dark,
  onChange: (text) => localStorage.setItem(DOC_KEY, text),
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
document.querySelectorAll('.ptab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ptab').forEach((t) => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === 'pane-' + tab.dataset.pane));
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

/* Compiler output, line by line. A line that points at main.zig becomes a
   clickable jump to that line; everything else is shown as it came. */
function renderCompilerOutput(stderr) {
  for (const raw of String(stderr).split('\n')) {
    if (raw === '') continue;
    const match = DIAGNOSTIC.exec(raw.trim());
    if (match && match[3] === 'error') {
      const row = document.createElement('span');
      row.className = 'out-err';
      row.textContent = `${raw}\n`;
      row.style.cursor = 'pointer';
      row.title = `Jump to line ${match[1]}`;
      row.addEventListener('click', () => editor.gotoLine(Number(match[1])));
      els.output.appendChild(row);
    } else if (match) {
      appendOutput(`${raw}\n`, 'out-meta');
    } else {
      appendOutput(`${raw}\n`, 'out-meta');
    }
  }
  els.output.scrollTop = els.output.scrollHeight;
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
    showInputBar(false);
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
const engine = new ZigEngine({
  onOutput: (text, channel) => {
    appendOutput(text, channel === 'stderr' ? 'out-stderr' : 'out-stdout');
  },
  onStatus: (status, text) => {
    if (status === 'loading' && text) {
      els.bootMsg.innerHTML = '<strong>Warming up the Zig compiler</strong><br/>';
      els.bootMsg.appendChild(document.createTextNode(`loaded ${text}`));
    }
    if (status === 'compiling') els.runLabel.textContent = 'Compiling…';
    if (status === 'running') els.runLabel.textContent = 'Running…';
    if (status === 'ready' && ready && !busy) els.runLabel.textContent = 'Run';
  },
  onInput: () => { armInputBar(); },
  onNoInput: () => { noteInputSupport(); },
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
    appendOutput('# engine ready: Zig 0.17.0 compiled to WebAssembly\n', 'out-meta');
    appendOutput('# Run, or Ctrl+Enter. A read from stdin waits for the input bar.\n\n', 'out-meta');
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
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  const started = performance.now();
  runWantsInput = READS_INPUT.test(source);
  inputNoted = false;
  if (!ISOLATED && runWantsInput && !(els.stdinArea && els.stdinArea.value.trim())) {
    noteInputSupport();
    refuseWithoutInput();
    setBusy(false);
    return;
  }
  noteInputSupport();
  try {
    const result = await engine.run(source, { stdin: els.stdinArea.value, live: ISOLATED });
    if (result.status === 'ok') {
      const compiled = result.compileMs ? ` · compiled in ${(result.compileMs / 1000).toFixed(1)} s` : '';
      appendOutput(`\n✓ done · ${Math.round(result.durationMs)} ms${compiled}\n`, 'out-ok');
    } else if (result.status === 'timeout' || result.status === 'stopped') {
      appendOutput(`\n⏱ ${result.error.message}\n`, 'out-warn');
    } else if (result.phase === 'compile') {
      appendOutput('\n✗ this program did not compile\n\n', 'out-err');
      renderCompilerOutput(result.stderr);
    } else {
      appendOutput(`\n✗ ${result.error ? result.error.message : 'the program stopped'}\n`, 'out-err');
      if (result.exitCode !== null && result.exitCode !== undefined) {
        appendOutput(`# exit code ${result.exitCode}${result.trapped ? ', stopped by a panic' : ''}\n`, 'out-meta');
      }
    }
    els.duration.textContent = `${Math.round(performance.now() - started)} ms`;
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'out-warn');
  } finally {
    clearTimeout(promptTimer);
    runWantsInput = false;
    showInputBar(false);
    setBusy(false);
    els.runLabel.textContent = ready ? 'Run' : 'Failed';
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', () => {
  appendOutput('\n# stopping\n', 'out-meta');
  engine.stop();
});

/* A handle for the browser console: the same objects the page uses, so a
   visitor can drive the editor or the engine by hand. Nothing depends on it. */
window.webcompiler = { editor, engine, run: runCode };

boot();
