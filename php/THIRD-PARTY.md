# Third party components — webcompiler-php

The code in this folder written for webcompiler.online is licensed under the
GNU General Public License, version 2 or later (see `LICENSE`). That does not
replace the licences below, which keep their own terms and notices.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| php-wasm 8.3 (`@php-wasm/web-8-3` 3.1.54, WordPress Playground) | GPL-2.0-or-later | The WordPress contributors | `engine/php_8_3.wasm`, `engine/php_8_3.js`, `engine/php-runtime.js` | `engine/LICENSE-php-wasm.txt` |
| `@php-wasm/universal` (PHP class and runtime loader) | GPL-2.0-or-later | The WordPress contributors | bundled inside `engine/php-runtime.js` | `engine/LICENSE-php-wasm.txt` |
| Emscripten runtime | MIT / University of Illinois-NCSA | Emscripten authors | inside `engine/php_8_3.wasm` | `engine/LICENSE-php-wasm.txt` |
| CodeMirror 6 and Lezer (PHP mode) | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD-PARTY.md` |
| Inter, JetBrains Mono | SIL OFL 1.1 | The Inter Project Authors, JetBrains s.r.o. | `assets/fonts/` | `THIRD-PARTY.md` |

Nothing in this folder loads from a third party at runtime.
