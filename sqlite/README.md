# webcompiler SQL

> **This folder is one language of the site, not a standalone app.** It needs the
> shared `assets/` folder that sits one level above it: the editor bundle, the
> stylesheet and the fonts live there and are used by every language. Deploy the
> whole tree, or copy `assets/` alongside this folder, and it works.

A SQL console in the browser. Real SQLite 3 compiled to WebAssembly with
sql.js, running in a Web Worker, with a results grid, a schema browser and
query parameters. Nothing typed here leaves the visitor's browser and no
request goes to a third party.

## What it is

- Real SQLite 3.54.1: joins, aggregates, CTEs (including `WITH RECURSIVE`),
  window functions, indexes, views and triggers, exactly as the library ships
  them. A whole script runs statement by statement, and the Messages tab logs
  each one.
- Results in a grid instead of a console: sticky headers, row numbers, numbers
  right aligned, NULL shown as NULL, blobs shown with their size, and a picker
  when a script returns more than one result set.
- A schema browser under the editor lists every table and view with its columns,
  types and row count. Click a table to append a `SELECT` for it.
- Query parameters. A query that names `:city` or `?` pauses while it runs and
  asks for the value in a bar under the results; the Params tab can pre-fill the
  values instead. No stdin, no form before Run.
- The database is saved in IndexedDB, so a reload brings the tables back. Reset
  DB drops everything.
- Examples menu, timing, Stop, and a 5 second deadline so a runaway query cannot
  hang the tab: SQLite is synchronous, so the engine stops it by replacing the
  Worker.
- Dark theme Obsidian Gold and a light theme, remembered in `localStorage`.

## Layout

```
index.html                 the app shell
assets/app.css             all styles; every colour is a CSS variable
assets/app.js              UI only: it talks to the engine API and nothing else
assets/editor.bundle.js    vendored CodeMirror 6, no CDN
assets/fonts/              Inter and JetBrains Mono, self hosted
engine/index.js            THE ENGINE API: init, run, feed, null, stop, reset, schema, params
engine/sql-worker.js       the Worker: owns the database, runs statements, parks on a parameter
engine/sqljs/              SQLite 3.54.1 compiled to WebAssembly (sql.js 1.17.0), MIT
_headers                   cross-origin isolation for live parameters
.nojekyll                  keeps GitHub Pages from dropping folders
```

`assets/app.js` imports only `engine/index.js`. Replace the runtime inside
`engine/` and the front end does not change.

## Run locally

```
cd webcompiler-sql
python3 -m http.server 8080
# open http://localhost:8080
```

`file://` does not work: Workers and WebAssembly need HTTP. Any static server
works, including from a subdirectory.

## Live parameters and hosting

A query with a parameter is asked for **during** the run, never before it. When
SQLite reaches `:city` or `?`, the run pauses, the prompt appears in the results
pane and the input bar opens at the bottom of it; the visitor types, presses
Enter, and the statement continues with that value. The NULL button binds NULL
instead. The bar is hidden until the query asks and closes once it has the value.
Values typed in the Params tab are used first, which is handy for a long list.

That pause works through `SharedArrayBuffer`, which browsers only expose to a
**cross-origin isolated** page. The bundled `_headers` file sets the two headers
it needs:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

- **Hosts that honour `_headers`:** Cloudflare Pages and Netlify send both
  automatically. On nginx they are two `add_header` lines; on any host with a
  headers panel, add them there.
- **Hosts that do not:** GitHub Pages, plain object storage and anything that
  ignores `_headers` cannot send them. There the browser withholds
  `SharedArrayBuffer`, a running query cannot be paused, and the app says so in
  the Messages tab instead of failing silently: it prints that live parameters
  need the two headers and that the Params tab is being used instead. An
  unanswered parameter is then bound as NULL, never guessed.
- The Params tab is always optional. It is never required before Run.

## Deploy

Upload this folder as it is to any static host. No build step, no server code,
every path relative, so a subfolder works as well as a domain root. `_headers`
sets the two cross origin headers on Cloudflare Pages and Netlify; without them
the app still works and the Params tab becomes the whole input.

## Limits

- 688 KB of WebAssembly for SQLite, the second smallest engine on the site.
- Execution deadline 5 seconds per script. A run parked on a parameter value gets
  60 seconds of silence before it is stopped, reset each time a value arrives.
- The grid keeps the first 5,000 rows of a result set and counts up to 200,000
  before it stops reading; the note under the grid says when that happened.
- The database is capped at 8,192 pages, 32 MB.
- One database, in memory, one script at a time. Stop and the deadline replace
  the Worker, so changes from the stopped run are gone and the database comes
  back at the last completed run.
- No file system: `ATTACH`, `VACUUM INTO` and `readfile()` are not available.
  `foreign_keys` stays at SQLite's default, which is off.
- One visitor, one browser: the saved database lives in IndexedDB on this device.

## Licence

The front end and the engine glue are the project's own code under the GNU
Affero General Public License, version 3 or later, see `LICENSE`. SQLite is
public domain and sql.js is MIT, see `engine/sqljs/LICENSE` and
`THIRD-PARTY.md`.
