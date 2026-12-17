# Third party notices — webcompiler-sql

This app is the project's own code under the GNU Affero General Public License,
version 3 or later, see `LICENSE`. The components below are third party work and
keep their own licences.

## SQLite — `engine/sqljs/sql-wasm.wasm`
- SQLite 3.54.1, public domain. The authors ask for no attribution and give no
  warranty: "The author disclaims copyright to this source code."
- Compiled to WebAssembly with Emscripten by the sql.js project.

## sql.js — `engine/sqljs/sql-wasm.js`
- sql.js 1.17.0, Copyright (c) 2017 sql.js authors, MIT. Full text:
  `engine/sqljs/LICENSE`.
- Used unmodified: the published `dist/sql-wasm.js` and `dist/sql-wasm.wasm`.
  The module is 688,280 bytes; SHA-256
  `6918fd54c1192011b85af0365a819411285bb5579b9ae6a7308778a1750a2765`.

## Emscripten runtime
- Emscripten, MIT and the University of Illinois/NCSA licence, as embedded in
  the sql.js build.

## CodeMirror editor — `assets/editor.bundle.js`
- CodeMirror 6 packages and the Lezer SQL grammar, MIT, Copyright (c) Marijn
  Haverbeke.

## Fonts — `assets/fonts/`
- Inter, SIL Open Font License 1.1. JetBrains Mono, SIL Open Font License 1.1.
- Latin subsets, served from this folder.

## Nothing loads from a third party at runtime
Every byte this app needs is in this folder.
