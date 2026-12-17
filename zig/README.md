# webcompiler Zig

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

The Zig compiler in the browser. Zig 0.17.0, compiled to WebAssembly, runs in a
Web Worker: your source goes in, a WebAssembly program comes out, and that
program runs in a second worker. Nothing typed here leaves the visitor's
browser and no request goes to a third party.

## What it is

- The real compiler, not a subset or an interpreter. `zig build-exe` runs in the
  tab, with the Zig standard library unpacked next to it, so `@import("std")`
  works, formatting works, comptime works.
- The compiled program runs immediately in its own worker: stdout and stderr
  stream into the console, a Zig panic reads as a panic, and a program that
  never finishes is stopped by Stop or by the deadline.
- Live input: a read from stdin (`std.Io.File.stdin()`) pauses the run, the
  prompt appears in the output and the input bar opens under it. The visitor
  types, presses Enter and the same program continues with that line. The stdin
  tab holds input typed before Run and is consumed first.
- Compile errors are the compiler's own messages, `main.zig:12:5: error: …`,
  with the source line and caret, and each error line jumps the editor to that
  line when clicked.
- Examples menu, timing, Stop, dark theme Obsidian Gold and a light theme,
  remembered in `localStorage`.

## Layout

```
index.html                 the app shell
assets/app.css             all styles; every colour is a CSS variable
assets/app.js              UI only: it talks to the engine API and nothing else
assets/editor.bundle.js    vendored CodeMirror 6 with Zig language support, no CDN
assets/fonts/              Inter and JetBrains Mono, self hosted
engine/index.js            THE ENGINE API: init, run, feed, eof, stop, dispose
engine/zig-worker.js       the compile worker: zig.wasm plus the standard library
engine/run-worker.js       the run worker: one per run, WASI host and blocking stdin
engine/wasi/               WASI preview1 in JavaScript (browser_wasi_shim, MIT)
engine/untar.js            unpacks the standard library archive
engine/zig/zig.wasm        the Zig 0.17.0 compiler, 3.4 MB
engine/zig/lib.tar.gz      the Zig standard library, 3.4 MB gzipped
engine/zig/compiler_rt.o   the precompiled compiler runtime object
engine/zig/PROVENANCE.json where those three files came from, with hashes
_headers                   cross-origin isolation for live input
.nojekyll                  keeps GitHub Pages from dropping folders
```

`assets/app.js` imports only `engine/index.js`. Replace the runtime inside
`engine/` and the front end does not change.

## Run locally

```
cd webcompiler-zig
python3 -m http.server 8080
# open http://localhost:8080
```

`file://` does not work: Workers and WebAssembly need HTTP. Any static server
works, including from a subdirectory.

## Live input and hosting

Input is asked for while the program runs, never before it. When the program
reaches a read on stdin, the run pauses, the prompt appears in the output and
the input bar opens under it; the visitor types, presses Enter and the program
continues with that line. The bar is hidden until the program asks and closes
once it has the line.

That pause works through `SharedArrayBuffer`, which browsers only expose to a
**cross-origin isolated** page. The bundled `_headers` file sets the two headers
it needs:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

**Cloudflare Pages and Netlify honour `_headers`.** On nginx they are two
`add_header` lines; any host with a headers panel can set them. **GitHub Pages,
plain object storage and anything else that ignores `_headers` cannot send
them.**

On a host without those headers the browser withholds `SharedArrayBuffer`, so a
running program cannot be paused. The app then says so plainly in the console:
live input needs those two headers, the stdin tab is being used instead, and
this README section is the setup. There is no silent failure and no pre-run
form. The stdin tab is always optional: it feeds lines first, which is useful
for pasting a long list of answers.

The first visit downloads 3.4 MB of compiler and 3.4 MB of standard library.
The compiler is then kept warm in its worker, with Zig's build cache in memory,
so the first Run of a session compiles in about three seconds and later Runs
take well under a second.

## What is not in it, stated honestly

- One file. `main.zig` only: no `@import` of your own modules, no `build.zig`,
  no extra source files. Everything from `std` is available.
- Programs are built in Debug mode, so safety checks are on: an out of bounds
  index is a panic rather than silent memory corruption. There is no switch for
  ReleaseFast.
- A panic prints Zig's message and `Cannot print stack trace: debug info
  unavailable for target`, then the run ends with exit code 134. There are no
  source line numbers in a runtime panic, only in compile errors.
- No C interop, no threads, no files beyond a small in-memory working
  directory, no network from the program. It is a WASI command module.
- Compiling is CPU work on the visitor's machine. A very large program will
  feel slow on a weak laptop, and the tab is doing the work.

## Sizes

| Part | Size |
|---|---|
| `zig.wasm` (the compiler) | 3.4 MB |
| `lib.tar.gz` (standard library) | 3.4 MB |
| `compiler_rt.o` | 212 KB |
| shell, editor bundle, fonts | 470 KB |
| **first visit** | **about 7.5 MB** |
| a compiled hello world | 172 KB in memory |

## Licence

The code in this folder written for webcompiler.online is AGPL-3.0-or-later;
see `LICENSE`. Third party components keep their own licences, which are listed
in `THIRD-PARTY.md` and shipped next to the files they cover.
