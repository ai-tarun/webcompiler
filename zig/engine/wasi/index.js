// SPDX-License-Identifier: MIT
// @bjorn3/browser_wasi_shim 0.4.1 — a WASI preview1 implementation in
// JavaScript, MIT licensed, vendored from the published package. The files
// next to this one are unmodified; this index only re-exports the parts the
// engine uses. Upstream: https://github.com/bjorn3/browser_wasi_shim
export { default as WASI, WASIProcExit } from './wasi.js';
export { Fd, Inode } from './fd.js';
export { File, Directory, OpenFile, PreopenDirectory, ConsoleStdout } from './fs_mem.js';
export * as wasi from './wasi_defs.js';
