// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* R in a Worker. engine/index.js owns the protocol.
   The page talks to this Worker; this Worker hosts webR, which starts its own
   Worker for the R WebAssembly build. */
import { WebR } from './webr.js';

const BASE = new URL('./', import.meta.url).href;
let webR = null;
let booting = null;
let streaming = false; // R prints its banner at startup; only forward output once a run starts

async function boot() {
  if (webR) return webR;
  if (booting) return booting;
  booting = (async () => {
    const instance = new WebR({ baseUrl: BASE });
    await instance.init();
    // Output is streamed as it is produced, so the page can show it while the
    // program is still running and while it waits for a line.
    (async () => {
      for (;;) {
        const msg = await instance.read();
        if (!streaming) continue;
        if (msg.type === 'stdout' && msg.data) self.postMessage({ type: 'out', text: msg.data });
        else if (msg.type === 'stderr' && msg.data) self.postMessage({ type: 'err', text: msg.data });
      }
    })().catch((error) => self.postMessage({ type: 'debug', text: 'output pump stopped: ' + String(error && error.message) }));
    const prelude = await (await fetch(new URL('./prelude.R', import.meta.url).href)).text();
    await instance.evalR(prelude);
    webR = instance;
    return webR;
  })();
  return booting;
}

function describe(error) {
  const raw = String((error && (error.message || error)) || 'R failed');
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
  const message = lines.find((line) => /^Error\b/.test(line)) || lines[0] || 'R error';
  const detail = lines.filter((line) => line !== message).slice(0, 6).join('\n');
  return { message: message.replace(/^Error( in [^:]*)?:\s*/, 'Error: '), detail };
}

self.onmessage = async (event) => {
  const data = event.data || {};
  const id = data.id;
  try {
    if (data.type === 'init') {
      const started = performance.now();
      const instance = await boot();
      self.postMessage({ id, ok: true, bootMs: Math.round(performance.now() - started), version: instance.versionR || 'R' });
      return;
    }
    if (data.type === 'run') {
      const instance = await boot();
      const started = performance.now();
      streaming = true;
      const bytes = new TextEncoder().encode(String(data.source ?? '') + '\n');
      await instance.FS.writeFile('/tmp/webcompiler-script.R', bytes);
      try {
        // captureStreams must be off, or webR collects stdout into the result
        // and the page sees nothing until the program has finished.
        const result = await instance.evalR(
          "source('/tmp/webcompiler-script.R', echo = FALSE, print.eval = TRUE, keep.source = FALSE, local = FALSE)",
          { captureStreams: false }
        );
        try { result.destroy(); } catch { /* not fatal */ }
        self.postMessage({ id, ok: true, durationMs: Math.round(performance.now() - started) });
      } catch (error) {
        const { message, detail } = describe(error);
        self.postMessage({ id, ok: false, error: message, detail });
      }
      return;
    }
    self.postMessage({ id, ok: false, error: 'unknown request' });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String((error && error.message) || error) });
  }
};
