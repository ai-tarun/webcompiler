# webcompiler.online

Fifteen compilers and interpreters that run entirely in the visitor's browser.
There is no server doing the work and no account to create: each page loads a real
toolchain compiled to WebAssembly, runs the code you type, and prints the result.
Your code and your input never leave the machine you are on.

## Languages

| Language | Engine |
| --- | --- |
| **Python 3.13** | Pyodide, CPython compiled to WebAssembly |
| **C** | Clang and LLD on a WASI sysroot |
| **C++** | Clang and LLD on a WASI sysroot |
| **JavaScript** | QuickJS |
| **TypeScript** | `tsc` in a Worker, QuickJS to run the output |
| **Lua 5.4** | wasmoon |
| **SQLite** | sql.js; the app pauses for query parameters rather than stdin |
| **RISC-V** | the project's own RV32IM assembler and simulator, no third-party engine |
| **Java 21** | javac compiled to WebAssembly by TeaVM |
| **PHP 8.3** | php-wasm; input is typed before the run |
| **Ruby 3.4** | ruby.wasm |
| **Zig 0.17** | the Zig compiler built for wasm32-wasi |
| **C#** | Roslyn and .NET on WebAssembly; input is typed before the run |
| **Go 1.26** | `cmd/compile` and `cmd/link` on WebAssembly |
| **R 4.6** | webR |

Thirteen of the fifteen pause the program for input while it runs: the prompt
stays in the output and an input bar opens under it. PHP and C# are the two
exceptions, because their engines take a request or a compilation in one go, so
their input is typed before the run.

## How it is built

```
index.html          landing page
assets/             shared by every app: editor bundle, stylesheet, fonts
c/ cpp/ ...         one folder per language: index.html, engine/, its own README
```

No build step, nothing to install, no bundler. Every app is plain files: an
`index.html`, a worker script or two, and its engine in an `engine/` folder. Each
app reads `../assets/app.css` and `../../assets/editor.bundle.js` by relative
path, so `assets/` has to stay one level above the language folders; copy a single
language folder out on its own and it will not work.

Everything is served from this tree, with one exception: the Python app fetches
the Pyodide runtime from jsdelivr and checks it by SHA-256. The other fourteen
apps load nothing from anywhere else.

Four engines are larger than the 26,214,400-byte limit of the upload route this
tree is published through, so they ship as two numbered parts that the app joins
into one Blob before starting: C, C++, Go and Ruby. It is an artifact of the
upload route, not a design choice, and DEPLOY.md says how to put the single file
back if your host takes files that size.

## Running it locally

```
python3 serve.py
```

then open http://localhost:8000/. `serve.py` is a standard-library static server
that sends the two headers fourteen of the apps need,
`Cross-Origin-Opener-Policy: same-origin` and
`Cross-Origin-Embedder-Policy: require-corp`. A plain file server without them
will show the pages but the engines will not start. Any static server that sends
those headers works just as well.

## Deploying

Upload the tree as it is to a static host; there is nothing to compile first. The
headers, MIME types, caching and the split files are all in [DEPLOY.md](DEPLOY.md).

## Licence

The site's own code is AGPL-3.0-or-later. The engines and libraries it ships keep
their own licences, which are listed in [THIRD-PARTY.md](THIRD-PARTY.md). The full
licence text is [LICENSE.md](LICENSE.md).
