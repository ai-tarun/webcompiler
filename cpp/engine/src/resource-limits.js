// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// Keep the duplicated classic-Worker limits in worker/protocol.js in sync.
export const ResourceLimits = Object.freeze({
  files: 256,
  fileChars: 1_048_576,
  totalFileChars: 4_194_304,
  stdinChars: 1_048_576,
  outputChars: 1_048_576,
  diagnostics: 512,
  diagnosticChars: 8_192,
  artifactBytes: 33_554_432
});
