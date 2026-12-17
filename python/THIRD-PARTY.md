# Third party components — py

The code in this folder written for webcompiler.online is licensed under the
GNU Affero General Public License, version 3 or later (see `LICENSE`). That does
not replace the licences of the components below, which keep their own terms and
notices and are redistributed unmodified.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| Pyodide 0.29.3 | MPL-2.0 | Pyodide contributors | `loaded from the jsdelivr CDN at runtime, hash checked` | `engine/THIRD_PARTY.md` |
| CPython 3.13.2 | PSF-2.0 | Python Software Foundation | `inside the Pyodide runtime` | `engine/THIRD_PARTY.md` |
| CodeMirror 6 and Lezer | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD-PARTY.md` |

Nothing in this folder loads from a third party at runtime except the Python
app, which fetches the Pyodide runtime from jsdelivr and verifies it by SHA-256.
