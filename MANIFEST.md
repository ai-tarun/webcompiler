# webcompiler main: manifest

Snapshot of the site as listed back from Drive on 17 December 2026. Every file
below was read back by name and size after upload, and the four split engines
plus the shared bundle were re-downloaded and checked by SHA-256.

| Folder | Files | Size (bytes) |
| --- | ---: | ---: |
| `assets/` (shared editor bundle, stylesheet, 6 fonts) | 8 | 1,033,977 |
| `c/` | 86 | 78,360,175 |
| `cpp/` | 38 | 60,601,809 |
| `csharp/` | 190 | 41,743,190 |
| `go/` | 121 | 99,809,535 |
| `java/` | 23 | 7,658,053 |
| `javascript/` | 14 | 836,888 |
| `lua/` | 14 | 529,420 |
| `php/` | 13 | 18,915,455 |
| `python/` | 26 | 224,553 |
| `r/` | 108 | 33,437,499 |
| `riscv/` | 11 | 131,610 |
| `ruby/` | 14 | 30,753,858 |
| `sqlite/` | 14 | 884,866 |
| `typescript/` | 67 | 10,449,742 |
| `zig/` | 24 | 7,330,937 |
| `index.html` (site landing page) | 1 | 5,402 |
| **Site total** | **772** | **392,706,969** (374.5 MB) |

Two documents in this folder are not part of the site and are not counted above:
this file, and DEPLOY.md.

## Notes

- This is the complete site: `index.html` at the root, one folder per language,
  and one shared `assets/` folder that every language uses. No archives, nothing
  to unpack.
- The 11 empty `.nojekyll` files (one per folder that needs them) are counted above.
  They stop GitHub Pages from running Jekyll; they are harmless on other hosts.
- Largest single file: `go/engine/assets/compile.wasm.part1` at 24,109,907 bytes.
  Four engines ship as two numbered parts each, joined in the browser before the
  engine starts (see DEPLOY.md):
  - `c/engine/runtime/browsercc-0.1.1/clang.wasm.part1` + `.part2`
  - `cpp/engine/poc/vendor/wasm-clang/clang.part1` + `.part2`
  - `go/engine/assets/compile.wasm.part1` + `.part2`
  - `ruby/engine/ruby+stdlib.wasm.part1` + `.part2`
- Fourteen of the fifteen language folders carry a `_headers` file setting
  `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy`. Python does
  not need them.
- Checks after assembly: all fifteen apps load, run and print a result when the
  tree is served with those headers in place (15/15, no page errors, no failed
  requests). RISC-V, Lua, SQLite and JavaScript were then downloaded back out of
  Drive and run again from those bytes: 4/4 clean, all 61 files byte-identical.