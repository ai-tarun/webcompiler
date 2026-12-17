# Third party components

This app is licensed AGPL-3.0-or-later (see `LICENSE`). The components below keep
their own licences.

## Go toolchain and runtime — BSD-3-Clause

- `engine/assets/compile.wasm` — `cmd/compile` from Go 1.26.6, built with
  `GOOS=js GOARCH=wasm go build -ldflags="-s -w" cmd/compile`.
- `engine/assets/link.wasm` — `cmd/link` from the same toolchain, built the same way.
- `engine/std/*.a` — the Go 1.26.6 standard library, cross-compiled for
  `GOOS=js GOARCH=wasm`, one archive per package.
- `engine/wasm_exec.js` — Go's own `lib/wasm/wasm_exec.js`, unmodified.
- `engine/vfs.js`, `engine/compile-worker.js`, `engine/run-worker.js`,
  `engine/index.js` — written for this app, AGPL-3.0-or-later.

One upstream file is patched and rebuilt: `src/syscall/fs_js.go`, so that a read
on standard input parks the program instead of returning end of input. The change
is confined to that file and adds two JavaScript globals the page calls. Nothing
else in the toolchain or the standard library is modified.

Copyright (c) 2009 The Go Authors. All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.
3. Neither the name of Google Inc. nor the names of its contributors may be used
   to endorse or promote products derived from this software without specific
   prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS
OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN
IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## CodeMirror 6 — MIT

`assets/editor.bundle.js` is a build of CodeMirror 6 (MIT), the same bundle the
other apps in this folder use, with one addition: a Go stream-mode highlighter
written for this app (keywords, types, builtins, strings, runes, raw strings,
numbers, comments). The bundle also carries the JavaScript, TypeScript, SQL, Java,
Lua and RISC-V modes those apps need.

Copyright (C) 2018-2021 by Marijn Haverbeke and others. Permission is hereby
granted, free of charge, to any person obtaining a copy of this software and
associated documentation files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following
conditions: the above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN
AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
