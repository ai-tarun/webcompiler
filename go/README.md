# Go · webcompiler.online

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

A browser Go compiler. The real Go toolchain — `cmd/compile` and `cmd/link`, built
from Go 1.26.6 for `GOOS=js GOARCH=wasm` — compiles your source and links a
WebAssembly module inside the tab, then runs it. Nothing is uploaded, and there is
no server: the folder is a static site.

## What runs

```
index.html                  the app shell
assets/app.css              styles, every colour is a CSS variable
assets/app.js               the front end; it only draws and listens
assets/editor.bundle.js     CodeMirror 6 with the languages these apps need, Go added
engine/index.js             the engine API the front end talks to
engine/compile-worker.js    the compiler Worker: cmd/compile, cmd/link, the build
engine/run-worker.js        the program Worker: one per Run, thrown away after
engine/vfs.js               the in-memory file system the Go runtime writes through
engine/wasm_exec.js         Go's own js/wasm support script, unmodified
engine/assets/compile.wasm  48.2 MB — the Go compiler, WebAssembly
engine/assets/link.wasm     11.1 MB — the Go linker, WebAssembly
engine/std/<pkg>.a          350 standard-library package archives, fetched on demand
engine/std/manifest.json    the package list, with the toolchain version and sizes
```

Engine API: `init()`, `run(source, {stdin})`, `feed(text)`, `eof()`, `stop()`,
`dispose()`, plus `ready`, `busy` and `info`.

## How a Run works

1. `compile -p main -complete -pack -importcfg /work/importcfg -o /work/main.a main.go`
2. `link -importcfg /work/importcfg.link -buildmode=exe -o /work/a.out /work/main.a`
3. the module `a.out` is handed to a fresh Worker, which instantiates it with Go's
   `wasm_exec.js`.

Both tools read and write through the in-memory file system in `engine/vfs.js`.
Standard-library archives are not bundled into the app's first paint: the file
system fetches `/engine/std/<package>.a` the first time the compiler opens it, so
a hello-world program downloads about 22 MB of archives and a program that
imports `net/http` downloads the extra packages it needs. They are cached by the
browser like any other static asset.

A hello-world first Run takes about 4.5 s in Chrome: 1.2 s compiling, 2.9 s
linking, and the module itself about 0.2 s. Later Runs skip the module compile and
any packages already fetched, and land around 4 s, most of it the linker.

## Input during the run

The rule every app in this folder follows: the input bar is hidden until the
program asks for a line, appears under the output, and closes once the line is
taken.

Go's js/wasm runtime has no standard input at all: a read on fd 0 returns end of
input immediately. This build patches one file, `src/syscall/fs_js.go`, so a read
on fd 0 parks the calling goroutine on a channel and exposes two globals,
`__goStdinFeed(line)` and `__goStdinEof()`. When the program blocks, the Go
scheduler hands the thread back to the Worker's event loop, the page opens the
bar, and the line you type is pushed into that channel.

That means live input works with **no `SharedArrayBuffer` and no cross-origin
isolation**, so it works on every static host, GitHub Pages included. `bufio.Scanner`,
`fmt.Scan`, `fmt.Scanln`, `fmt.Fscan` and raw `os.Stdin.Read` all block and resume
correctly; `_headers` is still shipped for hosts that want the isolation headers
for other reasons.

## Hosting

1. Serve the folder as it is over HTTPS. `file://` does not work, because the app
   needs Workers and WebAssembly over HTTP.
2. Cloudflare Pages, direct upload: framework preset none, no build command,
   output directory is the folder root where `index.html` sits.
3. Netlify: drag the folder into the dashboard; `_headers` is honoured.
4. GitHub Pages also works for plain files; add `.nojekyll` so folders starting
   with an underscore are not dropped.
5. Keep `engine/` and its relative paths intact. The Workers and the `.wasm`
   files must be on the same origin.

## Honest limits

- **Standard library only.** No modules, no `go get`: imports resolve against the
  vendored standard library. Anything outside it fails at compile time with a
  normal Go error.
- **No cgo**, because there is no C toolchain in the tab.
- **The program has no real file system.** `engine/vfs.js` gives it an in-memory
  one, so `os.WriteFile` and friends work within a single Run, and nothing
  persists afterwards.
- **No network** from the program: `net` compiles and links, but sockets have no
  host to talk to.
- **One source file**, `main.go`, in package `main`.
- A panic prints the real Go stack trace with line numbers, then the exit status;
  a wasm trap ends the module at once.
- The toolchain is 59 MB of WebAssembly. It is fetched once per visit and cached
  by the browser; the boot note in the output pane says when it is ready.

## Licence

AGPL-3.0-or-later for this app. The Go toolchain, the standard library and
`wasm_exec.js` keep their own licences (BSD-3-Clause); see `THIRD-PARTY.md`.
