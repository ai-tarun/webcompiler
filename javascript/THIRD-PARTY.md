# Third party components — webcompiler-js

The code in this folder written for webcompiler.online is licensed under the
GNU Affero General Public License, version 3 or later (see `LICENSE`). That does
not replace the licences of the components below, which keep their own terms and
notices and are redistributed unmodified.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| QuickJS (2025-09-13) and quickjs-emscripten 0.32.0 | MIT | Fabrice Bellard, Charlie Gordon, Jake Teton-Landis | `engine/` | `engine/THIRD_PARTY_NOTICES.txt` |
| Emscripten 5.0.1 | MIT / University of Illinois-NCSA | Emscripten authors | `engine/emscripten-module.wasm` | `engine/THIRD_PARTY_NOTICES.txt` |
| CodeMirror 6 and Lezer | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD-PARTY.md` |

Nothing in this folder loads from a third party at runtime except the Python
app, which fetches the Pyodide runtime from jsdelivr and verifies it by SHA-256.
