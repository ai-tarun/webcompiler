# webcompiler TypeScript

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

A TypeScript compiler that runs entirely in the browser. The editor holds
`main.ts`; Run type checks and compiles it in a Web Worker, then executes the
emitted JavaScript on a QuickJS WebAssembly runtime in a second Worker. Nothing
typed here leaves the visitor's browser and no request goes to a third party.

## What it is

- Real type checking: `strict` or `loose`, with the pinned TypeScript 5.9.3
  compiler and its `lib.es2020` type libraries served from this folder.
- Diagnostics in a Problems tab with file position, code (`TS2322`) and message,
  click a diagnostic to jump to the line.
- The emitted JavaScript then runs on the same QuickJS engine as the JavaScript
  app, so `readline()` and the stdin tab work the same way.
- Examples menu, output console with stdout and stderr apart, timing, a timeout
  so a runaway loop cannot hang the tab, and Stop to interrupt a run.
- Dark theme Obsidian Gold and a light theme, remembered in `localStorage`.

## Layout

```
index.html                 the app shell
assets/app.css             all styles; every colour is a CSS variable
assets/app.js              UI only: it talks to the engine API and nothing else
assets/editor.bundle.js    vendored CodeMirror 6, no CDN
assets/fonts/              Inter and JetBrains Mono, self hosted
engine/index.js            THE ENGINE API: init, run, feed, eof, stop, dispose
engine/tsc-worker.js       the compile step, in a Worker
engine/typescript.js       the TypeScript 5.9.3 compiler (Apache-2.0)
engine/lib/                lib.es5 … lib.es2020 type definitions plus manifest.json
engine/js/                 the QuickJS engine that runs the emitted JavaScript
_headers                   cross-origin isolation for live input
.nojekyll                  keeps GitHub Pages from dropping folders
```

The engine boundary is deliberate: `assets/app.js` imports only
`engine/index.js` and calls `init`, `run`, `feed`, `eof`, `stop`, `dispose` and
reads `ready` and `info`. Replace the compiler or the runtime inside `engine/`
and the front end does not change.

## Run locally

```
cd webcompiler-typescript
python3 -m http.server 8080
# open http://localhost:8080
```

`file://` does not work: Workers and WebAssembly need HTTP. Any static server
works, including from a subdirectory such as `/ts/`.

## Live input and hosting

Input is asked for while the program runs, never before it. When the program
reaches `readline()`, the run pauses, the prompt appears in the output and the input
bar opens under it; the visitor types, presses Enter and the program continues
with that line. The bar is hidden until the program asks and closes once it has
the line.

That pause works through `SharedArrayBuffer`, which browsers only expose to a
**cross-origin isolated** page. The bundled `_headers` file sets the two headers
it needs:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

- **Hosts that honour `_headers`:** Cloudflare Pages and Netlify send both
  automatically. On nginx they are two `add_header` lines; on any host with a
  headers panel, add them there.
- **Hosts that do not:** GitHub Pages, plain object storage and anything that
  ignores `_headers` cannot send them. There the browser withholds
  `SharedArrayBuffer`, a running program cannot be paused, and the app says so
  in the console instead of failing silently: it prints that live input needs
  the two headers and that the stdin tab is being used instead.
- The stdin tab is always optional. It feeds lines to `readline()` first, which is
  handy for pasting a long list of answers, and it is never required before Run.

## Deploy

Upload this folder as it is to any static host: Cloudflare Pages (framework
preset none, no build command, output directory this folder), GitHub Pages,
Netlify, nginx, an S3 bucket. There is no build step, no server code and no
absolute path: every URL is relative, so the app works at a domain root or in a
subfolder. Keep the folder structure intact.

For live input, serve the page with:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

`_headers` sets both on Cloudflare Pages and Netlify. Without them the app still
works: the input bar hides and the stdin tab, typed before Run, is the whole
input.

## Limits

- Compiler and type libraries are about 9.7 MB, fetched once from this folder
  and then cached by the browser.
- One script per run, no modules: `import` and `export` are reported as errors
  because the runtime executes a single classic script.
- No DOM and no Node API, by design; the type surface is `lib.es2020` plus
  `readline()` and `console`.
- Execution deadline 5 seconds, 32,768 characters of source, 32,768 characters
  of output, 16 MiB guest heap.
- Interactive runs have no deadline, because a program may sit waiting for
  input. Stop still ends them.

## Licence

The front end, the engine glue and the QuickJS wrapper are the project's own
code under the Share-Alike Commercial License (SACL) v1.0, see `engine/LICENSE`.
Third party components keep their own licences, listed in
`engine/THIRD_PARTY_NOTICES.md` and in each engine subfolder.
