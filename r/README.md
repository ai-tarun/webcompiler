# R 4.6 in the browser

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

A complete R runtime that runs entirely in the visitor's browser. No server, no
build step, no CDN: every file this app needs is in this folder.

## What it is

- R 4.6.0 (webR 0.6.1), the real interpreter built to WebAssembly, running in a
  Web Worker so the page stays responsive.
- CodeMirror 6 editor with R syntax highlighting, bracket matching, folding and
  `Ctrl/Cmd + Enter` to run.
- Console with stdout and stderr kept apart, the value of each top-level
  expression printed the way the R console prints it, and timing per run.
- Input during the run: `readline()`, `scan()` and `readLines(stdin())` pause the
  program and ask for a line in a bar under the output. Nothing is asked for
  before the run starts.
- Five examples, dark and light themes, the editor buffer and the theme kept in
  `localStorage`.

## Layout

    index.html          the page
    assets/             app.css, app.js, editor.bundle.js, fonts
    engine/             the R engine and its runtime files
      index.js          the engine API: init, run, feed, eof, stop, dispose
      r-worker.js       hosts webR in a Worker and streams output
      prelude.R         the input bridge (see below)
      webr.js, webr-worker.js, R.js, R.wasm, libR*.so, vfs/
    README.md, LICENSE, THIRD-PARTY.md, _headers, .nojekyll

The front end talks to `engine/index.js` and to nothing else.

## Live input and hosting

Input during the run needs the page to be cross-origin isolated, which means the
host must send two response headers:

    Cross-Origin-Opener-Policy: same-origin
    Cross-Origin-Embedder-Policy: require-corp

`_headers` ships in this folder and does it on Cloudflare Pages and Netlify. On
nginx they are two `add_header` lines; any host with a headers panel can set
them. Without them the browser withholds the synchronous channel webR needs, so a
program cannot pause for a line: the app then says so plainly in the console and
names the two headers, and the run fails at its first read rather than pretending
to work. The stdin tab in the panel is a scratch pad only.

Why it works this way: R inside webR is not interactive, so `base::readline()`
returns `""` at once. `engine/prelude.R` replaces `readline`, `scan` and
`readLines` for stdin with functions that print the prompt and then park on
`webr::eval_js(..., await = TRUE)`. That call suspends the WebAssembly and resumes
when the page resolves the promise over a `BroadcastChannel` with the line the
visitor typed. Because the request is synchronous, webR only allows it on the
shared-memory channel, which is why the two headers are required.

## What is not in this build

The R documentation database is complete, so `?mean`, `help()` and the built-in
documentation work. Removed to keep the download reasonable: the Rd source
archive, message translations, and the PROJ, GDAL, UDUNITS and PDF font data
that only plotting devices use. R is a text console here: there is no plotting
device and no graphics output.

## Run it locally

Serve the folder with any static server. It needs the two headers above for live
input, so a plain file server will run programs but not pause them.

    python3 -m http.server 8000     # then open http://localhost:8000

## Licence

My own code, the front end and the engine wrapper are AGPL-3.0-or-later: see
LICENSE. webR and R keep their own licences, listed in THIRD-PARTY.md.
