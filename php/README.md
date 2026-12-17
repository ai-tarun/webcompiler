# webcompiler PHP

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

PHP 8.3 in the browser. WordPress Playground's php-wasm runs PHP compiled to
WebAssembly inside a Web Worker. Nothing typed here leaves the visitor's
browser and no request goes to a third party.

## One deliberate difference: input

Every other app on this site asks for input **while the program runs**. This one
cannot, and that is a documented exception, not a bug.

php-wasm runs PHP as a web request: the `STDIN` constant does not exist in that
SAPI, and the engine's stdin callback reports end-of-input instead of waiting, so
a running program cannot be paused for a line. Instead the program's input is
supplied **before** the run, from the stdin tab, and delivered to the program as
its standard input. The console, the stdin tab and this README all say so, and
`fgets(STDIN)` works normally on that text, one line per call.

Why it is not worked around: pausing needs the interpreter to suspend inside the
read and wake when a line arrives. The engines that do it here (QuickJS, Lua,
the WASI programs) suspend through a shared buffer or a host-controlled syscall.
PHP's browser builds do neither. See `Compilers/PHP/PHP.md` in the vault.

## What it is

- Real PHP 8.3: arrays, closures, classes and interfaces, `preg_*`, `date`,
  `json_*`, `str_*`, `usort` with arrow functions, the standard library as the
  runtime ships it.
- Console with stdout and stderr kept apart, exit code, timing.
- Examples menu, a 20 second deadline so a runaway loop cannot hang the tab, and
  Stop, which replaces the Worker because PHP is synchronous inside it.
- Dark theme Obsidian Gold and a light theme, remembered in `localStorage`.

## Layout

```
index.html                 the app shell
assets/app.css             all styles; every colour is a CSS variable
assets/app.js              UI only: it talks to the engine API and nothing else
assets/editor.bundle.js    vendored CodeMirror 6, no CDN
assets/fonts/              Inter and JetBrains Mono, self hosted
engine/index.js            THE ENGINE API: init, run, stop, dispose
engine/php-worker.js       the Worker: writes the script, runs it, returns output
engine/php-runtime.js      the bundled php-wasm runtime (273 KB)
engine/php_8_3.wasm        PHP 8.3 compiled to WebAssembly, 18.3 MB
engine/LICENSE-php-wasm.txt  php-wasm's own GPL-2.0 text
_headers                   the cross origin headers the other apps use
.nojekyll                  keeps GitHub Pages from dropping folders
```

`assets/app.js` imports only `engine/index.js`. Replace the runtime inside
`engine/` and the front end does not change.

## Run locally

```
cd webcompiler-php
python3 -m http.server 8080
# open http://localhost:8080
```

`file://` does not work: Workers and WebAssembly need HTTP. Any static server
works, including from a subdirectory.

## Deploy

Upload this folder as it is to any static host. No build step, no server code,
every path relative, so a subfolder works as well as a domain root. PHP does not
need the COOP/COEP headers the other apps need, because it never pauses a
running program; `_headers` ships anyway so the folder matches the rest.

## Limits

- 18.3 MB of WebAssembly, loaded once and cached by the browser.
- One script per run; the program sees a small in-memory filesystem with
  `/index.php` and nothing else. `include` of your own extra files is not
  available.
- No network access from inside PHP, no sessions, no database extensions.
- 20 second deadline; Stop replaces the runtime.
- Input: before the run only, see above.

## Licence

This app is licensed under the **GNU General Public License, version 2 or later**
(see `LICENSE`), because its engine is: php-wasm from WordPress Playground is
GPL-2.0-or-later, and a GPLv2-only work cannot be relicensed under the AGPL the
other apps use. This is a deliberate, temporary divergence recorded in
`Compilers/Licence` in the vault. Third party components keep their own licences,
listed in `THIRD-PARTY.md`.
