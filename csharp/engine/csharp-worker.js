// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third-party components keep their own
// licences: see THIRD-PARTY.md.
//
// The C# engine worker. It owns the .NET runtime and Roslyn, composes the
// program the front end sends into a compilable unit, compiles it, runs it and
// reports the console back. Nothing here talks to the DOM.
import { WasmSharpModule } from './wasmsharp/WasmCompiler.js';

/* ---------------------------------------------------------------------------
   The wrapper.

   Two things are added around the visitor's code, both visible in the notes:
   1. the usual implicit usings, so a one line program compiles with no using
      directives at all, and
   2. a Console shim aliased as Console. The engine's own System.Console has no
      Read, ReadLine, Write or SetIn at all (it is trimmed to fifteen members),
      so without this a program could not read a line or even print a prompt.
      The shim gives the standard API back and serves reads from the text typed
      into the Input tab before the run.
--------------------------------------------------------------------------- */
const PREFIX = [
  'global using System;',
  'global using System.Collections.Generic;',
  'global using System.IO;',
  'global using System.Linq;',
  'global using System.Text;',
  'global using Console = Wc.Console;',
  '',
].join('\n');

const PREFIX_LINES = 7;

const SHIM = String.raw`
// ---- added by webcompiler: a Console over the text supplied before the run ----
namespace Wc
{
public static class Console
{
    private static readonly string[] __lines = __WC_SEED__;
    private static int __pos;
    private static System.IO.TextReader __in;
    private static System.IO.TextWriter __out;
    private static System.IO.TextWriter __err;
    private static string __title = "webcompiler.online";

    public static System.IO.TextWriter Out { get { return __out == null ? System.Console.Out : __out; } }
    public static System.IO.TextWriter Error { get { return __err == null ? Out : __err; } }
    public static System.IO.TextReader In { get { return __in; } }
    public static bool IsInputRedirected { get { return true; } }
    public static System.Text.Encoding OutputEncoding { get { return System.Text.Encoding.UTF8; } set { } }
    public static string Title { get { return __title; } set { if (value != null) __title = value; } }
    public static bool CursorVisible { get { return false; } set { } }

    public static void SetOut(System.IO.TextWriter writer) { __out = writer; }
    public static void SetError(System.IO.TextWriter writer) { __err = writer; }
    public static void SetIn(System.IO.TextReader reader) { __in = reader; }
    public static void ResetColor() { }
    public static void Clear() { }
    public static void Beep() { }
    public static void Beep(int frequency, int duration) { }

    public static void Write(string value) { Out.Write(value); }
    public static void Write(char value) { Out.Write(value.ToString()); }
    public static void Write(bool value) { Out.Write(value ? "True" : "False"); }
    public static void Write(int value) { Out.Write(value.ToString()); }
    public static void Write(long value) { Out.Write(value.ToString()); }
    public static void Write(float value) { Out.Write(value.ToString()); }
    public static void Write(double value) { Out.Write(value.ToString()); }
    public static void Write(decimal value) { Out.Write(value.ToString()); }
    public static void Write(object value) { Out.Write(value == null ? "" : value.ToString()); }
    public static void Write(string format, params object[] args) { Out.Write(string.Format(format, args)); }

    public static void WriteLine() { Out.WriteLine(); }
    public static void WriteLine(string value) { Out.WriteLine(value); }
    public static void WriteLine(char value) { Out.WriteLine(value.ToString()); }
    public static void WriteLine(bool value) { Out.WriteLine(value ? "True" : "False"); }
    public static void WriteLine(int value) { Out.WriteLine(value.ToString()); }
    public static void WriteLine(long value) { Out.WriteLine(value.ToString()); }
    public static void WriteLine(float value) { Out.WriteLine(value.ToString()); }
    public static void WriteLine(double value) { Out.WriteLine(value.ToString()); }
    public static void WriteLine(decimal value) { Out.WriteLine(value.ToString()); }
    public static void WriteLine(object value) { Out.WriteLine(value == null ? "" : value.ToString()); }
    public static void WriteLine(string format, params object[] args) { Out.WriteLine(string.Format(format, args)); }

    public static string ReadLine()
    {
        if (__in != null)
        {
            string fromReader = __in.ReadLine();
            if (fromReader != null) { Out.WriteLine(fromReader); }
            return fromReader;
        }
        if (__pos < __lines.Length)
        {
            string line = __lines[__pos];
            __pos++;
            Out.WriteLine(line);
            return line;
        }
        Out.WriteLine();
        Error.WriteLine("# Console.ReadLine() had nothing left: this engine cannot pause a program for a line. Put the answers in the Input tab before Run.");
        return null;
    }

    public static int Read()
    {
        string line = ReadLine();
        if (line == null || line.Length == 0) { return -1; }
        return (int)line[0];
    }

}
}
// ---- end of the added Console ----
`;

/* A C# string literal that carries the Input tab text. JSON.stringify emits
   escapes that are also valid C# escapes, so the text needs no other handling. */
function seedLiteral(input) {
  const text = input.replace(/\r\n/g, '\n').replace(/\n$/, '');
  if (text.length === 0) return 'new string[0]';
  return JSON.stringify(text) + ".Split('\\n')";
}

/* A file scoped namespace has to become a block namespace, otherwise the shim
   appended after the program would land inside it. */
function normalizeNamespaces(code) {
  const match = code.match(/^[ \t]*namespace[ \t]+([A-Za-z_][\w.]*)[ \t]*;[ \t]*$/m);
  if (!match) return { code, wrapped: false };
  const replaced = code.replace(match[0], 'namespace ' + match[1] + ' {');
  return { code: replaced + '\n}\n', wrapped: true };
}

/* The engine always passes one argument to the entry point, so a Main written
   without parameters is adjusted to take the usual string array. */
function normalizeMain(code) {
  return code.replace(
    /(\bstatic\s+(?:void|int)\s+Main)\s*\(\s*\)/g,
    '$1(string[] args)',
  );
}

function buildSource(code, input) {
  const normalized = normalizeNamespaces(normalizeMain(code.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')));
  const shim = SHIM.replace('__WC_SEED__', seedLiteral(input));
  return {
    source: PREFIX + normalized.code + '\n' + shim,
    userLineCount: normalized.code.split('\n').length,
    wrapped: normalized.wrapped,
  };
}

/* Character offset in the composed text to a line and column in the visitor's
   own text. Anything inside the added prefix or shim is reported as engine. */
function toUserPosition(text, offset) {
  const before = text.slice(0, Math.max(0, offset));
  let line = 1;
  for (let i = 0; i < before.length; i++) if (before.charCodeAt(i) === 10) line++;
  const lastBreak = before.lastIndexOf('\n');
  const col = offset - (lastBreak + 1) + 1;
  return { line: line - PREFIX_LINES, col, rawLine: line };
}

let modulePromise = null;

async function getModule(report) {
  if (!modulePromise) {
    modulePromise = WasmSharpModule.initializeAsync({
      disableWebWorker: true,
      onDownloadResourceProgress: (loaded, total) => report({ type: 'progress', loaded, total }),
    });
  }
  return modulePromise;
}

function cleanStderr(text) {
  if (!text) return { text: '', unhandled: null };
  const marker = 'TargetInvocationException';
  if (text.indexOf(marker) === -1) return { text, unhandled: null };

  const lines = text.split('\n');
  const inner = text.match(/--->\s+([\w.]+)(?::\s*(.*))?/);
  const frames = lines.filter(l => /^\s+at\s/.test(l) && !/Reflection|WasmSharp/.test(l))
    .map(l => l.replace(/^\s+at\s+/, '').trim())
    .slice(0, 6);
  const type = inner ? inner[1] : 'Exception';
  const message = inner && inner[2] ? inner[2].trim() : '';
  return {
    text: '',
    unhandled: { type, message, frames },
  };
}

async function compileAndRun(code, input, report) {
  const started = performance.now();
  const built = buildSource(code, input);
  const module = await getModule(report);

  report({ type: 'phase', phase: 'compiling' });
  const compilation = await module.createCompilationAsync(built.source);

  let diagnostics = [];
  try {
    diagnostics = await compilation.getDiagnosticsAsync();
  } catch (error) {
    diagnostics = [];
  }
  const mapped = (diagnostics || []).map(d => {
    const pos = toUserPosition(built.source, d.location ? d.location.start : 0);
    return {
      id: d.id,
      message: d.message,
      severity: d.severity,
      line: pos.line,
      col: pos.col,
      inEngine: pos.line < 1 || pos.line > built.userLineCount,
    };
  });
  const errors = mapped.filter(d => d.severity === 'Error');
  if (errors.length > 0) {
    return {
      status: 'compile-error',
      diagnostics: mapped,
      durationMs: Math.round(performance.now() - started),
    };
  }

  report({ type: 'phase', phase: 'running' });
  const result = await compilation.run();
  const stderr = cleanStderr(result.stdErr);
  return {
    status: 'ok',
    stdOut: result.stdOut || '',
    stdErr: stderr.text,
    unhandled: stderr.unhandled,
    diagnostics: mapped,
    durationMs: Math.round(performance.now() - started),
  };
}

self.addEventListener('message', async (event) => {
  const message = event.data || {};
  const report = data => self.postMessage(data);

  if (message.type === 'init') {
    const started = performance.now();
    try {
      const module = await getModule(report);
      /* One throwaway compile and run, so the visitor's first Run is not the one
         that pays for warming Roslyn up. A failure here must not stop the engine. */
      try {
        const warm = await module.createCompilationAsync('System.Console.WriteLine(1);');
        await warm.run();
      } catch (warmError) { /* ignore */ }
      report({ type: 'ready', ms: Math.round(performance.now() - started) });
    } catch (error) {
      modulePromise = null;
      report({ type: 'init-error', message: String((error && error.message) || error) });
    }
    return;
  }

  if (message.type === 'run') {
    try {
      const result = await compileAndRun(message.code, message.input || '', report);
      report({ type: 'result', id: message.id, ...result });
    } catch (error) {
      const text = String((error && error.message) || error);
      const exited = text.match(/runtime already exited with (\d+)/) || text.match(/Program terminated with exit\((\d+)\)/);
      report({
        type: 'result',
        id: message.id,
        status: exited ? 'exited' : 'engine-error',
        exitCode: exited ? Number(exited[1]) : null,
        message: exited
          ? 'The program called Environment.Exit(' + exited[1] + '), which ends the whole .NET runtime. The engine is restarting.'
          : text,
        stdOut: '',
        stdErr: '',
        diagnostics: [],
        durationMs: 0,
      });
    }
  }
});
