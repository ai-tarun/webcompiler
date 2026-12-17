# webcompiler JavaScript

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

A premium browser front end for the PYLAB JavaScript engine. Every run
executes one synchronous ECMAScript script in a fresh QuickJS (WASM)
context inside a Web Worker. Nothing typed here leaves the visitor's browser.

## What you get

- Pro code editor (CodeMirror 6): JavaScript syntax highlighting, bracket
  matching, code folding, autocomplete, `Ctrl/Cmd + Enter` to run.
- Output console with stdout/stderr (console.log / console.warn & co),
  errors with name + message, and timing.
- Live interactive input: programs call `readline(prompt?)` to ask for a
  line. While the program runs, an input bar under the output feeds it, with
  an EOF button for read-until-end loops. Requires cross-origin isolation
  (below). A stdin tab holds preloaded input, fed to readline() first; on
  hosts without isolation it is the program's whole input.
- Output streams live while the program runs. Interactive runs have no
  execution deadline (a program may wait for input); Stop still interrupts.
- Dark and light (warm white) themes, switchable in the header.
- Fully static: no build step, no backend.

Engine notes: each run gets a fresh QuickJS context (no state survives
between runs); scripts are synchronous with a short execution deadline
(interactive runs exempt); there is no DOM, fetch, modules or Node API
inside the sandbox. console.log/info/debug write to stdout,
console.warn/error to stderr. readline() returns the next input line
without the newline, or null at end of input.

## Files

```
index.html          the app shell
assets/app.css      all styles; every color is a CSS variable
assets/app.js       UI logic around the engine API
assets/editor.bundle.js   vendored CodeMirror (no CDN needed)
engine/             the PYLAB JavaScript engine distribution (serve unchanged)
```

## Run locally

```
cd webcompiler-js
python3 -m http.server 8080
# open http://localhost:8080
```

`engine/index.js`, `engine/worker.js` and `engine/emscripten-module.wasm`
must be served together from the same origin; `file://` does not work.

## Live input needs two response headers

Interactive input uses SharedArrayBuffer, which browsers only expose to
cross-origin isolated pages. Serve the site with:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The bundled `_headers` file sets both automatically on Cloudflare Pages
and Netlify. Without these headers the app still works: readline() reads
the preloaded stdin tab and returns null when it is exhausted, and the
input bar stays hidden. Live input flows through a 64 KB shared ring
buffer, so paste-heavy input should go in the stdin tab instead.
