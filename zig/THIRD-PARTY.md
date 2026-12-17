# Third party components — webcompiler-zig

The code in this folder written for webcompiler.online is licensed under the
GNU Affero General Public License, version 3 or later (see `LICENSE`). That does
not replace the licences of the components below, which keep their own terms and
notices.

| Component | Licence | Copyright | Where | Notice |
|---|---|---|---|---|
| Zig 0.17.0 compiler, built for WebAssembly | MIT | Zig contributors | `engine/zig/zig.wasm` | `engine/zig/LICENSE` |
| Zig 0.17.0 standard library | MIT | Zig contributors | `engine/zig/lib.tar.gz` | `engine/zig/LICENSE` |
| Zig compiler runtime object (`compiler_rt.o`) | MIT | Zig contributors | `engine/zig/compiler_rt.o` | `engine/zig/LICENSE` |
| @bjorn3/browser_wasi_shim 0.4.1 | MIT | bjorn3 and contributors | `engine/wasi/` | `engine/wasi/LICENSE` |
| CodeMirror 6 and Lezer | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD-PARTY.md` |
| @ndim/codemirror-lang-zig 0.2.0, @ndim/lezer-zig 0.2.0 | MIT | Joel Gustafson | `assets/editor.bundle.js` | `THIRD-PARTY.md` |
| Inter, JetBrains Mono | SIL OFL 1.1 | The Inter Project Authors, JetBrains s.r.o. | `assets/fonts/` | `THIRD-PARTY.md` |

## Where the WebAssembly build of the compiler comes from

Zig's own releases do not publish a WebAssembly build of the compiler. The
`zig.wasm`, `lib.tar.gz` and `compiler_rt.o` here are the artifacts published by
**zigtools/playground** (MIT, https://github.com/zigtools/playground), which
builds `zig` and `zls` for `wasm32-wasi` from upstream Zig with
`zig build -Drelease`. They are redistributed unmodified and are Zig's own MIT
licensed compiler; the playground project is credited for producing the build.
Their hashes are recorded in `engine/zig/PROVENANCE.json`.

Nothing in this folder loads from a third party at runtime.
