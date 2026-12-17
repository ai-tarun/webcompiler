// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler C# — the front end.
// This file only draws and listens. Everything about compiling and running C#
// lives behind engine/index.js: init, run, stop, dispose.
import { CSharpEngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  stdinArea: $('stdinArea'), loadMeter: $('loadMeter'), loadBar: $('loadBar'),
};

const EXAMPLES = {
  hello: `// Run with Ctrl+Enter. No using directives needed: the app adds the usual ones.
var names = new[] { "C#", "Roslyn", ".NET" };

Console.WriteLine("Hello from C# in the browser!");
foreach (var name in names)
{
    Console.WriteLine("  - " + name);
}

int a = 7, b = 6;
Console.WriteLine($"{a} x {b} = {a * b}");
Console.WriteLine("sqrt(2) = " + Math.Sqrt(2).ToString("0.0000"));
`,
  classes: `// Classes, properties, methods, inheritance and a record.
// Statements come first; type declarations follow, as C# requires.
var shapes = new List<Shape> { new Circle(2), new Rect(3, 4) };
foreach (var shape in shapes) Console.WriteLine(shape);

var p = new Point(3, 5);
var q = p with { X = 4 };
Console.WriteLine($"record: {p} -> {q}, same value? {p == q}");

abstract class Shape
{
    public string Name { get; }
    protected Shape(string name) { Name = name; }
    public abstract double Area();
    public override string ToString() => Name + " with area " + Area().ToString("0.00");
}

class Circle : Shape
{
    public double Radius { get; }
    public Circle(double radius) : base("circle") { Radius = radius; }
    public override double Area() => 3.14159265358979 * Radius * Radius;
}

class Rect : Shape
{
    public double W { get; }
    public double H { get; }
    public Rect(double w, double h) : base("rectangle") { W = w; H = h; }
    public override double Area() => W * H;
}

record Point(int X, int Y);
`,
  collections: `// Lists, dictionaries, sorting and LINQ.
var marks = new Dictionary<string, int>
{
    ["Asha"] = 82,
    ["Ravi"] = 91,
    ["Meera"] = 74,
    ["Kiran"] = 91,
};

foreach (var pair in marks) Console.WriteLine(pair.Key.PadRight(8) + pair.Value);

var topper = marks.OrderByDescending(p => p.Value).First();
Console.WriteLine($"\\ntop: {topper.Key} with {topper.Value}");

var groups = marks.GroupBy(p => p.Value >= 85 ? "distinction" : "pass");
foreach (var group in groups)
{
    Console.WriteLine($"{group.Key}: {string.Join(", ", group.Select(p => p.Key))}");
}

var numbers = new List<int> { 5, 3, 9, 1, 7 };
numbers.Sort();
Console.WriteLine($"sorted: {string.Join(" ", numbers)}");
Console.WriteLine("sum " + numbers.Sum(n => n) + ", max " + numbers.Max() + ", doubled " + string.Join(",", numbers.Select(n => n * 2)));
`,
  input: `// Input is supplied before the run: put the answers in the Input tab first.
Console.Write("Your name? ");
string name = Console.ReadLine();

Console.Write("How many lines to print? ");
string raw = Console.ReadLine();
int count = 0;
if (raw != null) int.TryParse(raw, out count);

if (name == null)
{
    Console.WriteLine("(no input was supplied)");
}
else
{
    Console.WriteLine($"Hello, {name.Trim()}!");
    for (int i = 1; i <= count; i++) Console.WriteLine($"  {i}. line {i}");
}
`,
  error: `// A caught error, then an uncaught one: the console shows both.
Console.WriteLine("before the exception");

try
{
    int[] small = new int[2];
    Console.WriteLine(small[5]);
}
catch (IndexOutOfRangeException ex)
{
    Console.WriteLine("caught: " + ex.Message);
}

string nothing = null;
Console.WriteLine(nothing.Length);
`,
};

const DOC_KEY = 'wc-doc-csharp';
const INPUT_KEY = 'wc-input-csharp';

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
  language: 'csharp',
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

els.stdinArea.value = localStorage.getItem(INPUT_KEY) || '';
els.stdinArea.addEventListener('input', () => localStorage.setItem(INPUT_KEY, els.stdinArea.value));

/* ---------------- engine ---------------- */
const engine = new CSharpEngine({
  onProgress: (loaded, total) => {
    if (!total) return;
    els.loadMeter.hidden = false;
    els.loadBar.style.width = Math.round((loaded / total) * 100) + '%';
  },
  onPhase: phase => {
    if (!busy) return;
    els.runLabel.textContent = phase === 'compiling' ? 'Compiling…' : 'Running…';
  },
});

let ready = false;
let busy = false;
function renderStatus() {
  els.runBtn.disabled = !ready || busy;
  els.stopBtn.disabled = !busy;
}
function setBusy(next) {
  busy = next;
  if (!next) els.runLabel.textContent = ready ? 'Run' : 'Failed';
  renderStatus();
}

async function boot() {
  els.runLabel.textContent = 'Loading…';
  els.runBtn.classList.add('loading');
  const result = await engine.init();
  if (result.ok) {
    ready = true;
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Run';
    renderStatus();
    els.bootNote.style.display = 'none';
    appendOutput('# engine ready: Roslyn and the .NET runtime on WebAssembly\n', 'out-meta');
    appendOutput('# Run, or Ctrl+Enter. Input is supplied before the run: use the Input tab.\n\n', 'out-meta');
  } else {
    ready = false;
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Failed';
    els.runBtn.disabled = true;
    els.bootMsg.innerHTML = '<strong>Engine failed to start</strong>';
    const detail = document.createElement('div');
    detail.textContent = result.message || 'unknown error';
    els.bootMsg.appendChild(detail);
    els.bootNote.querySelector('.spinner').style.display = 'none';
  }
}

/* The .NET runtime in this package ships without its resource assemblies, so an
   exception message arrives as a resource key such as Arg_NullReferenceException.
   The summary line translates the common ones; the program's own output is left
   exactly as the program wrote it. */
const MESSAGES = {
  Arg_NullReferenceException: 'a null reference was used',
  Arg_IndexOutOfRangeException: 'an index was outside the bounds of the array',
  Arg_DivideByZero: 'attempted to divide by zero',
  Arg_OverflowException: 'arithmetic overflow',
  Arg_FormatException: 'a value was not in the expected format',
  Arg_InvalidCastException: 'an invalid cast',
  Arg_ArgumentOutOfRangeException: 'an argument was out of range',
  Arg_ArgumentException: 'an argument was not valid',
  Arg_KeyNotFound: 'a key was not found in the collection',
  Arg_ParmCnt: 'the wrong number of arguments was passed',
  Arg_TargetInvocationException: 'the program threw',
};

function friendlyException(message) {
  if (!message) return '';
  return MESSAGES[message] ? MESSAGES[message] + ' (' + message + ')' : message;
}

const READ_PATTERN = /\bConsole\s*\.\s*(ReadLine|Read)\s*\(/;

function printDiagnostics(diagnostics) {
  const shown = diagnostics.filter(d => d.severity === 'Error' || d.severity === 'Warning');
  for (const d of shown) {
    const where = d.inEngine ? 'engine' : `Program.cs(${d.line},${d.col})`;
    const kind = d.severity === 'Warning' ? 'warning' : 'error';
    appendOutput(`${where}: ${kind} ${d.id}: ${d.message}\n`, d.severity === 'Warning' ? 'out-warn' : 'out-err');
  }
  return shown.length;
}

async function runCode() {
  if (!ready || busy) {
    if (!ready) appendOutput('# the engine is still starting\n', 'out-meta');
    else appendOutput('# a program is still running: press Stop first\n', 'out-warn');
    return;
  }
  const source = editor.getDoc();
  const input = els.stdinArea.value;
  clearOutput();
  els.duration.textContent = '';
  setBusy(true);
  showPane('output');
  const started = performance.now();
  if (READ_PATTERN.test(source) && input.trim() === '') {
    appendOutput('# this program reads input and the Input tab is empty: the reads will return null.\n' +
      '# This engine cannot pause a program for a line, so the answers go in before Run.\n\n', 'out-warn');
  }
  try {
    const result = await engine.run(source, { input });
    if (result.status === 'ok') {
      if (result.stdOut) appendOutput(result.stdOut, 'out-stdout');
      if (result.stdErr) appendOutput(result.stdErr.endsWith('\n') ? result.stdErr : result.stdErr + '\n', 'out-stderr');
      if (result.unhandled) {
        const u = result.unhandled;
        appendOutput(`\n✗ Unhandled exception: ${u.type}${u.message ? ': ' + friendlyException(u.message) : ''}\n`, 'out-err');
        for (const frame of u.frames) appendOutput(`    at ${frame}\n`, 'out-meta');
      } else {
        appendOutput(`\n✓ done · ${Math.round(result.durationMs)} ms\n`, 'out-ok');
      }
    } else if (result.status === 'compile-error') {
      const count = printDiagnostics(result.diagnostics);
      appendOutput(`\n✗ ${count} ${count === 1 ? 'problem' : 'problems'}: nothing ran\n`, 'out-err');
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.message}\n`, 'out-warn');
      ready = await engine.restart();
      renderStatus();
    } else if (result.status === 'stopped') {
      appendOutput('\n# stopped: the .NET runtime was replaced\n', 'out-meta');
    } else if (result.status === 'exited') {
      appendOutput(`\n# ${result.message}\n`, 'out-warn');
      els.runLabel.textContent = 'Restarting…';
      ready = await engine.restart();
      renderStatus();
      if (ready) els.runLabel.textContent = 'Run';
    } else {
      appendOutput(`\n✗ ${result.message || 'the engine failed'}\n`, 'out-err');
      ready = await engine.restart();
      renderStatus();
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
  appendOutput('\n# stopping — the .NET runtime is replaced\n', 'out-meta');
  ready = false;
  renderStatus();
  els.runLabel.textContent = 'Restarting…';
  els.runBtn.classList.add('loading');
  ready = await engine.stop();
  els.runBtn.classList.remove('loading');
  els.runLabel.textContent = ready ? 'Run' : 'Failed';
  renderStatus();
});

boot();
