# webcompiler C++

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

A premium browser front end for the PYLAB C++ engine. Real C++ compilation:
Clang + LLD compile to WebAssembly in a Web Worker and the program runs on a
WASI host. Nothing typed here leaves the visitor's browser.

## What you get

- Pro code editor (CodeMirror 6): C++ syntax highlighting, bracket
  matching, code folding, autocomplete, `Ctrl/Cmd + Enter` to run.
- Output console with stdout/stderr, exit codes, diagnostics and timing.
- Live interactive input: while the program runs, an input bar under the
  output feeds std::cin / scanf as the program asks for it, with an EOF
  button for read-until-end loops. Requires cross-origin isolation (below).
  A stdin tab is also there: its text is fed first on every run, and on
  hosts without isolation it is the (preloaded) stdin for the run.
- Interactive runs have no execution deadline; Stop still interrupts.
  Prompts appear live because std::cout flushes on std::cin reads; when
  writing with printf() only, call fflush(stdout) after a prompt.
- Real Clang/LLD diagnostics with file:line:column, warnings and errors.
- Dark and light (warm white) themes, switchable in the header.
- Fully static: no build step, no backend. The compiler toolchain
  downloads once from the same origin and is cached by the browser.

## Files

```
index.html          the app shell
assets/app.css      all styles; every color is a CSS variable
assets/app.js       UI logic around the engine API
assets/editor.bundle.js   vendored CodeMirror (no CDN needed)
engine/             the PYLAB C++ engine distribution (serve unchanged)
```

## Run locally

```
cd webcompiler-cpp
python3 -m http.server 8080
# open http://localhost:8080
```

The engine assets load relative to `engine/`, so serve the folder as-is
over HTTP(S); `file://` does not work.

## Live input needs two response headers

Interactive input uses SharedArrayBuffer, which browsers only expose to
cross-origin isolated pages. Serve the site with:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

The bundled `_headers` file sets both automatically on Cloudflare Pages
and Netlify. For nginx:

```
add_header Cross-Origin-Opener-Policy same-origin always;
add_header Cross-Origin-Embedder-Policy require-corp always;
```

Without these headers the app still works: it falls back to the preloaded
stdin tab and the input bar stays hidden. Live input flows through a 64 KB
shared ring buffer, so paste-heavy input should go in the stdin tab instead.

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

## Deploying

Upload the whole folder as-is to any static host (keep `engine/` intact),
serve the two headers above, and everything works out of the box: editor,
compiler, live input, themes. No build step and no backend.
