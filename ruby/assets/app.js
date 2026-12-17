// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler Ruby — the front end.
// This file only draws and listens. Everything about running Ruby lives behind
// engine/index.js: init, run, feed, eof, stop.
import { RubyEngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), inputBar: $('inputBar'), stdinInput: $('stdinInput'), eofBtn: $('eofBtn'),
};

const EXAMPLES = {
  hello: `puts "Hello, Ruby #{RUBY_VERSION}!"

names = %w[Ruby WASM browser]
names.each_with_index do |name, i|
  puts "#{i + 1}: #{name}"
end

puts "-" * 24
puts format("%d squared is %d", 7, 7 ** 2)
`,
  arrays: `inventory = [
  { name: "apple",  price: 0.5, qty: 12 },
  { name: "bread",  price: 2.4, qty: 3 },
  { name: "cheese", price: 6.0, qty: 1 },
]

total = 0
inventory.each do |item|
  line = item[:qty] * item[:price]
  total += line
  printf("%-8s %3d x %5.2f = %6.2f\n", item[:name], item[:qty], item[:price], line)
end

puts "-" * 30
printf("total: %.2f\n", total)
puts "priciest: #{inventory.max_by { |i| i[:price] }[:name]}"
`,
  blocks: `class Stack
  include Enumerable

  def initialize; @items = []; end
  def push(x); @items.push(x); self; end
  def pop; @items.pop; end
  def each(&block); @items.reverse_each(&block); end
  def size; @items.size; end
end

stack = Stack.new
(1..5).each { |i| stack.push(i * i) }

puts "size: #{stack.size}"
puts "sum: #{stack.sum}"
puts "top three: #{stack.first(3).join(', ')}"
puts stack.map { |x| x.to_s(2) }.join(" ")
`,
  input: `# Run, then answer in the input bar under the output.
print "Your name? "
name = gets

if name.nil?
  puts "(no input)"
else
  puts "Hello, #{name.strip}!"
  print "Count to: "
  n = gets.to_i
  1.upto(n) { |i| puts i }
end
`,
  error: `def divide(a, b)
  a / b
end

puts "10 / 2 = #{divide(10, 2)}"
puts nil.upcase
`,
};

const DOC_KEY = 'wc-doc-ruby';
const STDIN_KEY = 'wc-stdin-ruby';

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
  language: 'ruby',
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
const engine = new RubyEngine({
  onOutput: (text, channel) => appendOutput(text, channel === 'stderr' ? 'out-stderr' : 'out-stdout'),
  // The bar appears the first time the program asks and stays for the rest of
  // the run, so EOF and a second read are always reachable.
  onInputNeeded: (needed) => { if (needed) showInputBar(true); },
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
    appendOutput('# engine ready: Ruby 3.4 on WebAssembly\n', 'out-meta');
    appendOutput('# Run, or Ctrl+Enter. gets and readline wait for the bar under the output.\n\n', 'out-meta');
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
  try {
    const result = await engine.run(source);
    if (result.status === 'ok') {
      appendOutput(`\n✓ done · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.error.message}\n`, 'out-warn');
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
  appendOutput('\n# stopping — the Ruby runtime is replaced\n', 'out-meta');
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
