// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* The TypeScript compiler runs here, off the main thread. The UI never talks
   to this file directly: engine/index.js owns the protocol.

   Two modes:
     strict / loose  a real Program with the pinned lib files, so type errors,
                     semantic errors and declarations are all reported.
     transpileOnly   TSC.transpileModule, syntax only, no type check. */
importScripts('./typescript.js');

const TSC = self.ts;
const LIB_BASE = new URL('./lib/', self.location.href).href;
const GLOBALS_FILE = 'webcompiler.d.ts';
const GLOBALS_SOURCE = [
  'declare function readline(prompt?: string): string | null;',
  'declare const console: {',
  '  log(...data: unknown[]): void;',
  '  info(...data: unknown[]): void;',
  '  debug(...data: unknown[]): void;',
  '  warn(...data: unknown[]): void;',
  '  error(...data: unknown[]): void;',
  '};',
  '',
].join('\n');

let libs = null;

async function loadLibs() {
  if (libs) return libs;
  const manifest = await (await fetch(LIB_BASE + 'manifest.json')).json();
  libs = new Map();
  let done = 0;
  for (const name of manifest) {
    const response = await fetch(LIB_BASE + name);
    libs.set('lib/' + name, await response.text());
    done += 1;
    if (done % 8 === 0 || done === manifest.length) {
      self.postMessage({ type: 'progress', done, total: manifest.length });
    }
  }
  return libs;
}

function compilerOptions(strict) {
  return {
    target: TSC.ScriptTarget.ES2020,
    module: TSC.ModuleKind.None,
    strict,
    noEmitOnError: false,
    skipLibCheck: true,
    removeComments: false,
    sourceMap: false,
    inlineSourceMap: false,
    noUnusedLocals: false,
    noUnusedParameters: false,
    allowJs: false,
    forceConsistentCasingInFileNames: true,
  };
}

function formatDiagnostics(diagnostics) {
  const out = [];
  for (const diagnostic of diagnostics) {
    const message = TSC.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    const severity = diagnostic.category === TSC.DiagnosticCategory.Error
      ? 'error'
      : diagnostic.category === TSC.DiagnosticCategory.Warning ? 'warning' : 'info';
    if (!diagnostic.file || diagnostic.start === undefined) {
      out.push({ file: null, line: 0, col: 0, severity, code: diagnostic.code, message });
      continue;
    }
    const pos = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    out.push({
      file: diagnostic.file.fileName,
      line: pos.line + 1,
      col: pos.character + 1,
      severity,
      code: diagnostic.code,
      message,
    });
  }
  // Errors first, then by position, so the list reads like a build log.
  out.sort((a, b) => (a.severity === b.severity ? a.line - b.line || a.col - b.col : a.severity === 'error' ? -1 : 1));
  return out;
}

async function typeCheck(source, strict) {
  const files = new Map(await loadLibs());
  files.set('main.ts', source);
  files.set(GLOBALS_FILE, GLOBALS_SOURCE);

  const options = compilerOptions(strict);
  const host = {
    getSourceFile(name, languageVersion) {
      const text = files.get(name);
      return text === undefined ? undefined : TSC.createSourceFile(name, text, languageVersion, true);
    },
    getDefaultLibFileName: () => 'lib/lib.es2020.d.ts',
    writeFile: () => {},
    getCurrentDirectory: () => '',
    getDirectories: () => [],
    fileExists: name => files.has(name),
    readFile: name => files.get(name),
    getCanonicalFileName: name => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
  };

  const program = TSC.createProgram({ rootNames: ['main.ts', GLOBALS_FILE], options, host });
  let js = '';
  const emit = program.emit(undefined, (_fileName, text) => { js += text; });
  const diagnostics = formatDiagnostics(
    TSC.getPreEmitDiagnostics(program).concat(emit.diagnostics),
  );
  return { js, diagnostics };
}

function transpileOnly(source) {
  const result = TSC.transpileModule(source, {
    fileName: 'main.ts',
    reportDiagnostics: true,
    compilerOptions: compilerOptions(true),
  });
  const diagnostics = formatDiagnostics(result.diagnostics || []);
  const errors = diagnostics.filter(d => d.severity === 'error');
  return { js: errors.length ? '' : result.outputText, diagnostics };
}

self.onmessage = async (event) => {
  const data = event.data || {};
  const id = data.id;
  try {
    if (data.type === 'boot') {
      self.postMessage({ id, ok: true, version: TSC.version });
      return;
    }
    if (data.type === 'compile') {
      const source = String(data.source ?? '');
      const result = data.transpileOnly
        ? transpileOnly(source)
        : await typeCheck(source, data.strict !== false);
      self.postMessage({ id, ok: true, js: result.js, diagnostics: result.diagnostics });
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown request' });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error?.message || String(error) });
  }
};
