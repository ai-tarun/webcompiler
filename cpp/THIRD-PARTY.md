# Third party components — webcompiler-cpp

The code in this folder written for webcompiler.online is licensed under the
GNU Affero General Public License, version 3 or later (see `LICENSE`). That does
not replace the licences of the components below, which keep their own terms and
notices and are redistributed unmodified.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| Clang and LLD (pinned) | Apache-2.0 with LLVM exceptions | LLVM Project | `engine/` | `engine/THIRD_PARTY_NOTICES.txt` |
| WASI sysroot | mixed, see notices | WebAssembly contributors | `engine/` | `engine/THIRD_PARTY_NOTICES.txt` |
| CodeMirror 6 and Lezer | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD-PARTY.md` |

Nothing in this folder loads from a third party at runtime except the Python
app, which fetches the Pyodide runtime from jsdelivr and verifies it by SHA-256.
