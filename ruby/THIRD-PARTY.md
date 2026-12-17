# Third party components — webcompiler-ruby

The code in this folder written for webcompiler.online is licensed under the GNU
Affero General Public License, version 3 or later (see `LICENSE`). That does not
replace the licences below, which keep their own terms and notices.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| ruby.wasm 2.10.1 (Ruby 3.4 build) | MIT | The ruby.wasm authors | `engine/ruby+stdlib.wasm` | `engine/LICENSE-ruby.txt` |
| CRuby 3.4.1 | Ruby licence (BSD-2-Clause style) | Yukihiro Matsumoto and contributors | inside `engine/ruby+stdlib.wasm` | `engine/LICENSE-ruby.txt` |
| @ruby/wasm-wasi 2.10.1 | MIT | The ruby.wasm authors | bundled in `engine/ruby-runtime.js` | `engine/LICENSE-ruby.txt` |
| @bjorn3/browser_wasi_shim | MIT OR Apache-2.0 | bjorn3 and contributors | bundled in `engine/ruby-runtime.js` | `THIRD-PARTY.md` |
| CodeMirror 6 and Lezer (Ruby mode) | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD-PARTY.md` |
| Inter, JetBrains Mono | SIL OFL 1.1 | The Inter Project Authors, JetBrains s.r.o. | `assets/fonts/` | `THIRD-PARTY.md` |

Nothing in this folder loads from a third party at runtime.
