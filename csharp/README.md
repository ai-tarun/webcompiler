# webcompiler C#

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

C# in the browser: Roslyn compiles the program and the .NET runtime executes it,
both compiled to WebAssembly, in a Web Worker. Nothing typed here leaves the
visitor's browser and no request goes to a third party.

## What it is

- Real C#: classes, records, generics, LINQ, pattern matching, local functions,
  exceptions, `List`, `Dictionary`, `StringBuilder`, `Math`, `DateTime`.
- Real Roslyn diagnostics with the visitor's own line and column numbers, so a
  compile error points at `Program.cs(12,9)` in the editor.
- Unhandled exceptions are reported as the exception type and message, with the
  frames the runtime gives, instead of a wall of reflection noise.
- Examples menu, timing, Stop, and a 20 second deadline so a runaway program
  cannot hang the tab.
- Dark theme Obsidian Gold and a light theme, remembered in `localStorage`.
- No build step, no backend, no framework, every path relative: the folder works
  at a domain root and in a subdirectory.

## One deliberate difference: input

Every other compiler app on this site asks for input **during** the run. This one
cannot, and it says so in the app, in the console at the first read, and here.

Type the answers in the **Input** tab before you press Run, one per line, in the
order the program reads them. `Console.ReadLine()` takes them in turn and returns
`null` once they run out, exactly as it would at the end of a real stream. The app
warns in the console when a program reads input while the Input tab is empty.

Why: the .NET runtime compiled for the browser has no console input at all. Its
`System.Console` is trimmed to fifteen members (`Out`, `Error`, `WriteLine`,
`SetOut`, `IsInputRedirected`, `OutputEncoding`) with no `Read`, `ReadLine`, `In`
or `SetIn`, and there is no route from the program to the page that could make a
read wait: no JavaScript interop (`JSHost` and `JSImportAttribute` are absent,
`[DllImport("__Internal")]` throws `DllNotFoundException`), no thread to park on a
shared buffer, and no `await` either (`Task.Delay` compiles only in its
`TimeSpan` form and `async` methods fail with CS0656). A browser-only C# engine
today can run a program, but it cannot pause one for a line. Making it pause
means rebuilding the runtime with a JavaScript-backed stdin, which is a toolchain
project rather than an app.

## What the app adds to a program

Two things are wrapped around the source before Roslyn sees it. Both are visible
here so nothing is hidden from a visitor who reads the console:

1. **The usual implicit usings**: `System`, `System.Collections.Generic`,
   `System.IO`, `System.Linq`, `System.Text`. A one line program compiles with no
   `using` directives at all.
2. **A `Console` shim**, aliased as `Console`. The engine's own `System.Console`
   has no `Write`, `ReadLine`, `Read` or `SetIn`, so without the shim a program
   could not even print a prompt. The shim gives the standard API back on top of
   the engine's one output stream and the Input tab.

Two small adjustments are made to the source as well: a `Main` written without
parameters is given the usual `string[] args` (the runtime always passes one
argument), and a file scoped namespace is turned into a block namespace so the
shim stays outside it.

## Layout

```
index.html                 the app shell
assets/app.css             all styles; every colour is a CSS variable
assets/app.js              UI only: it talks to the engine API and nothing else
assets/editor.bundle.js    vendored CodeMirror 6 with the C# mode, no CDN
assets/fonts/              Inter and JetBrains Mono, self hosted
engine/index.js            THE ENGINE API: init, run, stop, dispose
engine/csharp-worker.js    the Worker: wraps the source, compiles, runs, cleans up
engine/wasmsharp/          WasmSharp 0.10.2: Roslyn and the .NET runtime, Apache-2.0
_headers                   the two cross origin headers the other apps need
.nojekyll                  keeps GitHub Pages from dropping folders
```

`assets/app.js` imports only `engine/index.js`. The engine folder holds the
runtime, the wrapper and the Worker protocol; the front end draws and listens.

## Run locally

```
cd webcompiler-csharp
python3 -m http.server 8080
# open http://localhost:8080
```

`file://` does not work: Workers and WebAssembly need HTTP. Any static server
works, including from a subdirectory.

## Deploy

Upload this folder as it is to any static host.

- **Cloudflare Pages**, direct upload: framework preset none, no build command,
  output directory is the folder where `index.html` sits. Add the custom domain
  under Custom domains.
- **Netlify**: drag the folder in, or point it at the folder with no build
  command.
- **nginx**: serve the folder; no extra configuration is needed for this app.
- **GitHub Pages**: works, and `.nojekyll` keeps folders starting with an
  underscore.

`_headers` ships with the two cross origin headers the other apps need for live
input. This app does not use `SharedArrayBuffer`, so it does not need them; they
are kept so every folder in the family is deployed the same way.

## First load

The engine is Roslyn plus the .NET runtime: about 30 MB of WebAssembly and
assemblies, downloaded once from the same origin and then cached by the browser.
The app shows a progress meter while it loads and keeps Run disabled until the
engine answers, so there is no "Ready" badge and no click that does nothing.

## Limits, stated plainly

- **Input is supplied before the run.** See above. There is no input bar, because
  the runtime cannot pause a program.
- **Output arrives when the program ends.** Roslyn hands the whole console back
  in one piece, so a program that prints in a loop shows nothing until it
  finishes. Stop and the deadline still work: they replace the Worker.
- **The runtime's class library is trimmed**, so a few standard members are
  missing and fail to compile rather than misbehave: `Console.ReadKey` (the
  `ConsoleKeyInfo` type is not in the runtime), file IO such as
  `File.WriteAllText`, `Math.PI`, `Enumerable.Sum()` without a selector,
  `Task.Delay(int)`, and format specifiers or alignment inside interpolated
  strings (`$"{x:0.00}"`, `$"{x,-6}"`). `x.ToString("0.00")`, `string.Format`
  and `PadRight` all work.
- **`async` and `await` do not compile** (CS0656): the runtime does not ship the
  async method builders.
- **`Console.Error` and `Console.Out` are one stream here**, because the engine
  reports a single console to the page.
- **Exception messages arrive as resource keys** (`Arg_NullReferenceException`)
  because the package ships without its resource assemblies. The app translates
  the common ones in the unhandled-exception line; a program that catches and
  prints `ex.Message` prints the key.
- **`Environment.Exit` ends the whole .NET runtime**, not just the program. The
  app reports the exit code and replaces the engine, which takes a few seconds.
- **A program that never finishes is stopped at 20 seconds** by replacing the
  Worker.

## Licence

The front end, the wrapper and the Worker are the project's own code under the
GNU Affero General Public License, version 3 or later: see `LICENSE`. WasmSharp,
Roslyn, the .NET runtime, CodeMirror and the fonts keep their own licences; the
notices travel in `THIRD-PARTY.md` and inside `engine/wasmsharp/`.
