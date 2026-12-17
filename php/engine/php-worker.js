// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU General
// Public License, version 2 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* PHP 8.3 in a Worker. engine/index.js owns the protocol.
   The runtime is WordPress Playground's php-wasm, vendored in this folder. */
import { createPHP } from './php-runtime.js';

/* php-wasm's web SAPI has no STDIN constant, so the app supplies input as the
   request body and this wrapper gives the program a STDIN stream to read. */
const WRAPPER = `<?php
if (!defined('STDIN')) { define('STDIN', fopen('php://input', 'r')); }
if (!defined('STDOUT')) { define('STDOUT', fopen('php://stdout', 'w')); }
if (!defined('STDERR')) { define('STDERR', fopen('php://stderr', 'w')); }
require '/index.php';
`;

let php = null;

async function boot() {
  if (php) return;
  php = await createPHP();
}

self.onmessage = async (event) => {
  const data = event.data || {};
  const id = data.id;
  try {
    if (data.type === 'init') {
      const started = performance.now();
      await boot();
      self.postMessage({ id, ok: true, bootMs: Math.round(performance.now() - started), version: '8.3' });
      return;
    }
    if (data.type === 'run') {
      await boot();
      php.writeFile('/index.php', String(data.source ?? ''));
      php.writeFile('/run.php', WRAPPER);
      const result = await php.run({ scriptPath: '/run.php', body: String(data.stdin ?? '') });
      self.postMessage({
        id, ok: true,
        stdout: result.text || '',
        stderr: result.errors || '',
        exitCode: result.exitCode ?? 0,
      });
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown request' });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String((error && error.message) || error) });
  }
};
