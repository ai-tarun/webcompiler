# webcompiler Ruby

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

Ruby 3.4 in the browser. CRuby compiled to WebAssembly (ruby.wasm) runs inside a
Web Worker, and `gets`, `readline`, `$stdin.read` and `each_line` ask for a line
while the program runs. Nothing typed here leaves the visitor's browser and no
request goes to a third party.

## What it is

- Real Ruby 3.4.1 with the standard library: classes, modules, blocks, Enumerable,
  `format`, `printf`, string and array methods.
- **Input during the run**, without any special headers: `$stdin` is a small Ruby
  object whose reads park on a JavaScript promise, and the Worker resolves that
  promise when a line arrives in the bar under the output. `gets`, `readline`,
  `$stdin.gets`, `STDIN.gets`, `$stdin.read`, `$stdin.readlines` and `each_line`
  all work; the EOF button ends input for good.
- Console with stdout and stderr kept apart, errors with the Ruby message and
  backtrace, timing, a 15 second idle deadline and Stop, which replaces the
  Worker.
- Examples menu, dark theme Obsidian Gold and a light theme, remembered in
  `localStorage`.

## Layout

```
index.html                 the app shell
assets/app.css             all styles; every colour is a CSS variable
assets/app.js              UI only: it talks to the engine API and nothing else
assets/editor.bundle.js    vendored CodeMirror 6, no CDN
assets/fonts/              Inter and JetBrains Mono, self hosted
engine/index.js            THE ENGINE API: init, run, feed, eof, stop, dispose
engine/ruby-worker.js      the Worker: boots the VM, pumps output, resolves reads
engine/prelude.rb          the Ruby shim: $stdin, $stdout, $stderr, Kernel methods
engine/ruby-runtime.js     the bundled ruby.wasm browser runtime (48 KB)
engine/ruby+stdlib.wasm    CRuby 3.4.1 with the standard library, 30.6 MB
_headers                   ships for consistency; this app does not need it
.nojekyll                  keeps GitHub Pages from dropping folders
```

`assets/app.js` imports only `engine/index.js`. Replace the runtime inside
`engine/` and the front end does not change.

## Input and hosting

Input is asked for while the program runs: the bar is hidden until the program
reads, it opens under the output at that moment, and it stays for the rest of the
run so EOF and later reads are always reachable.

This app does **not** need `SharedArrayBuffer`, so it does not need the two
cross-origin headers the C, C++, JavaScript and TypeScript apps need: the pause
travels through a promise inside the Worker instead. It therefore works on every
static host, including GitHub Pages and plain object storage. `_headers` ships
anyway so the folder matches the rest of the site.

## Run locally

```
cd webcompiler-ruby
python3 -m http.server 8080
# open http://localhost:8080
```

`file://` does not work: Workers and WebAssembly need HTTP. Any static server
works, including from a subdirectory.

## Deploy

Upload this folder as it is to any static host. No build step, no server code,
every path relative, so a subfolder works as well as a domain root.

## Limits

- 30.6 MB of WebAssembly, loaded once and cached by the browser.
- One script per run in one long-lived VM: local variables do not survive between
  runs, but constants and classes defined by a program stay defined until Stop
  replaces the Worker.
- No `require` of gems beyond the bundled standard library; no network, no files.
- 15 second idle deadline, reset on output and on every line sent. Stop replaces
  the runtime.
- Output is drained from the page on a 40 ms timer, so a program that prints in a
  tight loop without ever yielding still reports when it finishes.

## Licence

The front end and the engine glue are the project's own code under the GNU
Affero General Public License, version 3 or later (see `LICENSE`). ruby.wasm and
CRuby keep their own licences, listed in `THIRD-PARTY.md`.
