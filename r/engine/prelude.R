# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Tarun Choudhary
# This file is part of webcompiler.online and is licensed under the GNU Affero
# General Public License, version 3 or (at your option) any later version.
# Full text: LICENSE in this folder.
#
# Input bridge. R inside webR is not interactive, so base::readline() returns
# "" at once. Here every read is parked on a JavaScript promise instead: the
# Worker that runs R suspends at webr::eval_js(..., await = TRUE), the page is
# told a line is wanted, and the promise is resolved with the line the visitor
# types. webR serves the awaited promise with a synchronous request, so the page
# must be cross-origin isolated (COOP + COEP); without them the read throws.

.wc_channel <- "wc-r-stdin"
.wc_eof <- "<<webcompiler-eof-7f3a>>"

.wc_js_string <- function(x) {
  x <- gsub("\\\\", "\\\\\\\\", x)
  x <- gsub('"', '\\\\"', x, fixed = TRUE)
  gsub("[\r\n]", " ", x)
}

.wc_read <- function(prompt = "") {
  if (nzchar(prompt)) { cat(prompt); flush.console() }
  js <- paste0(
    "new Promise(function (resolve) {",
    "  var bc = new BroadcastChannel(\"", .wc_js_string(.wc_channel), "\");",
    "  bc.postMessage({type: \"need\", prompt: \"", .wc_js_string(prompt), "\"});",
    "  bc.onmessage = function (event) {",
    "    var value = event.data;",
    "    try { bc.close(); } catch (e) {}",
    "    resolve(String(value));",
    "  };",
    "})"
  )
  value <- webr::eval_js(js, await = TRUE)
  if (identical(value, .wc_eof)) return("")
  as.character(value)
}

.wc_read_lines <- function(n = -1L) {
  out <- character(0)
  repeat {
    if (n >= 0L && length(out) >= n) break
    line <- .wc_read("")
    if (identical(line, "")) break
    out <- c(out, line)
  }
  out
}

# Shadow base in the global environment so a script's own readline()/scan()/
# readLines() calls reach the bridge. Anything that names a real file or
# connection still goes to base.
readline <- function(prompt = "") .wc_read(prompt)

.wc_base_readLines <- base::readLines
readLines <- function(con = stdin(), n = -1L, ok = TRUE, warn = TRUE, encoding = "unknown") {
  from_stdin <- is.character(con) && length(con) == 1L && identical(con, "")
  if (!from_stdin && !identical(con, stdin())) {
    return(.wc_base_readLines(con, n = n, ok = ok, warn = warn, encoding = encoding))
  }
  .wc_read_lines(n)
}

.wc_base_scan <- base::scan
scan <- function(file = "", what = double(), nmax = -1, n = -1, sep = "",
                 quote = if (identical(sep, "\n")) "" else "'\"", dec = ".",
                 skip = 0, nlines = 0, na.strings = "NA", flush = FALSE,
                 fill = FALSE, strip.white = FALSE, quiet = FALSE, blank.lines.skip = TRUE,
                 multi.line = TRUE, comment.char = "", allowEscapes = FALSE,
                 fileEncoding = "", encoding = "unknown", text, skipNul = FALSE) {
  from_stdin <- missing(text) && is.character(file) && length(file) == 1L &&
    (identical(file, "") || identical(file, "stdin"))
  if (!from_stdin) {
    return(.wc_base_scan(file = file, what = what, nmax = nmax, n = n, sep = sep,
      quote = quote, dec = dec, skip = skip, nlines = nlines, na.strings = na.strings,
      flush = flush, fill = fill, strip.white = strip.white, quiet = quiet,
      blank.lines.skip = blank.lines.skip, multi.line = multi.line,
      comment.char = comment.char, allowEscapes = allowEscapes,
      fileEncoding = fileEncoding, encoding = encoding, skipNul = skipNul))
  }
  wanted <- if (nmax > 0) nmax else if (n > 0) n else -1L
  parse <- function(lines) {
    # base::scan refuses both n and nmax at once, so hand it only the one the
    # caller actually gave us.
    txt <- paste(lines, collapse = "\n")
    if (nmax > 0) {
      .wc_base_scan(text = txt, what = what, nmax = nmax, sep = sep, quote = quote,
        dec = dec, na.strings = na.strings, strip.white = strip.white, quiet = TRUE,
        blank.lines.skip = blank.lines.skip, comment.char = comment.char,
        allowEscapes = allowEscapes)
    } else if (n > 0) {
      .wc_base_scan(text = txt, what = what, n = n, sep = sep, quote = quote,
        dec = dec, na.strings = na.strings, strip.white = strip.white, quiet = TRUE,
        blank.lines.skip = blank.lines.skip, comment.char = comment.char,
        allowEscapes = allowEscapes)
    } else {
      .wc_base_scan(text = txt, what = what, sep = sep, quote = quote, dec = dec,
        na.strings = na.strings, strip.white = strip.white, quiet = TRUE,
        blank.lines.skip = blank.lines.skip, comment.char = comment.char,
        allowEscapes = allowEscapes)
    }
  }
  lines <- character(0)
  value <- what[0]
  repeat {
    line <- .wc_read("")
    if (!nzchar(line)) break
    lines <- c(lines, line)
    value <- parse(lines)
    if (wanted < 0 || length(value) >= wanted) break
  }
  value
}
