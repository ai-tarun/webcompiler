# webcompiler C

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

A premium browser front end for the PYLAB C engine. Real C compilation:
Clang 20.1 compiles to WebAssembly in a Web Worker and the program runs on a
WASI (wasm32-wasip1) shim. Nothing typed here leaves the visitor's browser.

## What you get

- Pro code editor (CodeMirror 6): C syntax highlighting, bracket
  matching, code folding, autocomplete, `Ctrl/Cmd + Enter` to run.
- Output console with stdout/stderr, exit codes, diagnostics and timing.
- A stdin tab: text there is fed to the program on every run (scanf & co).
  There is no interactive input; the engine reads a fixed stdin per run.
- Real Clang diagnostics with file:line:column, warnings and errors.
- Dark and light (warm white) themes, switchable in the header.
- Fully static: no build step, no backend. The compiler toolchain
  (about 60 MB of pinned, hash-verified assets) downloads once from the
  same origin and is cached by the browser.

## Files

```
index.html          the app shell
assets/app.css      all styles; every color is a CSS variable
assets/app.js       UI logic around the engine API
assets/editor.bundle.js   vendored CodeMirror (no CDN needed)
engine/             the PYLAB C engine distribution (serve unchanged)
```

## Run locally

```
cd webcompiler-c
python3 -m http.server 8080
# open http://localhost:8080
```

The engine assets load relative to `engine/`, so serve the folder as-is
over HTTP(S); `file://` does not work.

Note: this package ships in two zip files because the WASI toolchain
binaries are large. Extract `webcompiler-c-toolchain-part2-…zip` into the
same folder so `lld.wasm` and `sysroot.tar` land in
`engine/runtime/browsercc-0.1.1/` before serving.

## Live interactive input (new)

The app supports live stdin (scanf / getchar / fgets prompt the user while the
program runs, like the Python compiler's input()). This needs the page to be
cross-origin isolated so SharedArrayBuffer is available:

- Cloudflare Pages / Netlify: the included `_headers` file sets COOP/COEP
  automatically. Deploy and it just works.
- nginx: `add_header Cross-Origin-Opener-Policy "same-origin";` and
  `add_header Cross-Origin-Embedder-Policy "require-corp";`
- Any static host that cannot set headers: everything still works, but input
  falls back to the preloaded stdin tab (typed before Run). The app detects
  this automatically; no build change needed.

Interactive runs have no execution time limit (a program may wait for input);
use Stop to end a runaway program. The input ring buffer holds 64 KB; typed
input is echoed in the output, and the EOF button closes stdin.

## Live input and hosting

Input is asked for while the program runs, never before it: the bar stays hidden
until the program asks for a line, opens under the output at that moment, and
closes once it has the line.

That pause needs `SharedArrayBuffer`, which browsers only expose to a
cross-origin isolated page. The bundled `_headers` file sets the two headers it
needs:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

- **Hosts that honour `_headers`:** Cloudflare Pages and Netlify send both
  automatically. On nginx they are two `add_header` lines.
- **Hosts that do not:** GitHub Pages, plain object storage and anything that
  ignores `_headers` cannot send them. There the browser withholds
  `SharedArrayBuffer`, a running program cannot be paused, and the app prints a
  console line naming the two headers and saying the stdin tab is being used
  instead. No silent failure.
- The stdin tab is always optional: it feeds lines first, which is useful for
  pasting a long list of answers, and it is never required before Run.

