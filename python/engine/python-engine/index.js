// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
export { PythonEngine } from './engine.js';
export { ENGINE_CAPABILITIES, ENGINE_PROTOCOL_VERSION, PythonEngineError } from './protocol.js';

import { PythonEngine } from './engine.js';

export function createPythonEngine(options) { return new PythonEngine(options); }
