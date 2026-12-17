# Changelog

Version 0.1.0-rc.1 is a release candidate; no package has been published.

## Phase 1 — browser proof

- Pinned Clang/LLD/WASI browser proof and documented tested capabilities and limits.

## Phase 2 — Worker runtime

- Moved compilation, linking and execution into a dedicated Worker with a fresh filesystem per job.

## Phase 3 — public API

- Added CppCompiler lifecycle, compile/run, cancellation, reset and disposal.

## Phase 4 — project model

- Added canonical virtual paths, detached snapshots and deterministic multi-file compilation.

## Phase 5 — result contract

- Verified compile/run results, streams, stdin, exit codes and transferred Wasm artifact ownership.

## Phase 6 — diagnostics and options

- Added structured Clang diagnostics and a limited, validated C++ standard/optimization/warning option set.

## Phase 7 — robustness

- Added Worker watchdogs, resource/capture bounds, stale-generation protection and malformed-response handling.

## Phase 8 — release candidate

- Added a static package build, asset integrity verification, packaged-output browser smoke tests and consumer documentation.
