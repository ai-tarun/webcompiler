# Third party components in this app

This app bundles the following third party software. Each keeps its own licence;
nothing here is relicensed by the AGPL that covers my own code.

| Component | Version | Licence | Where |
|---|---|---|---|
| webR | 0.6.1 | MIT | `engine/webr.js`, `engine/webr-worker.js` |
| R | 4.6.0 | GPL-2.0-or-later | `engine/R.js`, `engine/R.wasm`, `engine/libRblas.so`, `engine/libRlapack.so`, `engine/vfs/` |
| CodeMirror 6 and its packages | current at build time | MIT | `assets/editor.bundle.js` |
| Inter and JetBrains Mono (woff2 subsets) | current | SIL Open Font License 1.1 | `assets/fonts/` |

## Notes

- webR is bundled unmodified. Its licence text travels with the source it was
  taken from; the version is pinned in the file names above.
- R's own licence is GPL-2.0-or-later. It is bundled as a WebAssembly binary
  built by the webR project, unmodified.
- The editor bundle is a build of CodeMirror 6 with the R legacy mode, produced
  with esbuild from the published npm packages.
- Font files are the same subset woff2 files the other webcompiler apps use.
