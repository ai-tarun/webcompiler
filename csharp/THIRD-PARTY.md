# Third party components — webcompiler-csharp

The code in this folder written for webcompiler.online is licensed under the GNU
Affero General Public License, version 3 or later (see `LICENSE`). That does not
replace the licences of the components below, which keep their own terms and
notices and are redistributed unmodified.

| Component | Version | Licence | Copyright | Where | Notice |
|---|---|---|---|---|---|
| WasmSharp (`@wasmsharp/core`) | 0.10.2 | Apache-2.0 | Jake Yallop | `engine/wasmsharp/` | `engine/wasmsharp/LICENSE` |
| Microsoft Roslyn (C# compiler) | 4.14.0 | MIT | Microsoft Corporation | `engine/wasmsharp/Microsoft.CodeAnalysis*.dll` | `THIRD-PARTY.md` |
| .NET runtime for WebAssembly | 10.0 | MIT | .NET Foundation and contributors | `engine/wasmsharp/dotnet.*`, `System.*.dll` | `THIRD-PARTY.md` |
| Humanizer | 2.x | MIT | Humanizr contributors | `engine/wasmsharp/Humanizer.dll` | `THIRD-PARTY.md` |
| Microsoft.DiaSymReader | 1.x | MIT | .NET Foundation | `engine/wasmsharp/Microsoft.DiaSymReader.dll` | `THIRD-PARTY.md` |
| ICU data (`icudt_*.dat`) | 72 | Unicode-3.0 | Unicode, Inc. | `engine/wasmsharp/` | `THIRD-PARTY.md` |
| Comlink | 4.4.1 | Apache-2.0 | Google LLC | `engine/wasmsharp/comlink.mjs` | `THIRD-PARTY.md` |
| CodeMirror 6 (`codemirror` 6.0.2, `@codemirror/view` 6.44.3, `state` 6.7.6, `language` 6.13.1, `commands` 6.11.2, `autocomplete` 6.20.4, `search` 6.7.3, `legacy-modes` 6.5.5) | see left | MIT | Marijn Haverbeke and contributors | `assets/editor.bundle.js` | `THIRD-PARTY.md` |
| Lezer (`@lezer/highlight` 1.2.5) | 1.2.5 | MIT | Marijn Haverbeke | `assets/editor.bundle.js` | `THIRD-PARTY.md` |
| Inter, JetBrains Mono | — | SIL OFL 1.1 | The Inter Project Authors, JetBrains s.r.o. | `assets/fonts/` | `THIRD-PARTY.md` |

## Changes made to the vendored engine

`engine/wasmsharp/` is the published `@wasmsharp/core` 0.10.2 package, copied in
whole. Three mechanical edits were needed to serve it as plain static files with
no bundler and no CDN, and nothing else was touched:

1. `dotnet.js` imported each assembly as a JavaScript module
   (`import X from "./X.dll"`), which only a bundler can resolve. Each of those
   153 imports is now a plain URL, `const X = new URL("./X.dll", import.meta.url).href`.
2. `WasmCompiler.js` and `worker.js` imported Comlink from `unpkg.com`. That is
   now the vendored `comlink.mjs` next to them, so the app loads nothing from a
   third party at runtime.
3. `worker.js` and `WasmSharpWorker.js` imported `./Compilation` and
   `./initializeWasmSharpModule` without the `.js` extension, which a static
   server cannot resolve. The extensions are added.

The satellite resource folders for languages other than English (`cs`, `de`,
`es`, `fr`, `it`, `ja`, `ko`, `pl`, `pt-BR`, `ru`, `tr`, `zh-Hans`, `zh-Hant`)
are removed to keep the download down. The package's own `README.md`,
`LICENSE` and all assemblies are as published.

Nothing in this folder loads from a third party at runtime.
