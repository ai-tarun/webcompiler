# Third party components — webcompiler-sql

The code in this folder written for webcompiler.online is licensed under the
GNU Affero General Public License, version 3 or later (see `LICENSE`). That does
not replace the licences of the components below, which keep their own terms and
notices and are redistributed unmodified.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| SQLite 3.54.1 | Public domain | D. Richard Hipp and the SQLite team | `engine/sqljs/sql-wasm.wasm` | `THIRD_PARTY_NOTICES.md` |
| sql.js 1.17.0 | MIT | sql.js authors | `engine/sqljs/sql-wasm.js` | `engine/sqljs/LICENSE` |
| Emscripten runtime | MIT / University of Illinois-NCSA | Emscripten authors | `engine/sqljs/sql-wasm.wasm` | `THIRD_PARTY_NOTICES.md` |
| CodeMirror 6 and Lezer (SQL mode) | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD_PARTY_NOTICES.md` |
| Inter, JetBrains Mono | SIL OFL 1.1 | The Inter Project Authors, JetBrains s.r.o. | `assets/fonts/` | `THIRD_PARTY_NOTICES.md` |

Nothing in this folder loads from a third party at runtime. The WebAssembly
module and the editor are served from this folder.
