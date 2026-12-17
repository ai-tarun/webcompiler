// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder.
/* The engine binary is split into numbered parts because a single upload on the
   publishing route is capped at 26,214,400 bytes. The parts are fetched in
   order and joined into one Blob, so the runtime sees exactly the bytes it
   would have seen from one file. An artifact of the upload route, not a design
   choice. */
export const PART_MANIFEST = { 'clang.wasm': { parts: 2, bytes: 42553880 } };

export function installPartFetch(target = self) {
  if (target.__wcPartFetch) return;
  target.__wcPartFetch = true;
  const realFetch = target.fetch.bind(target);
  console.log('[parts] installed in', target.constructor && target.constructor.name, Object.keys(PART_MANIFEST));
  target.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const name = Object.keys(PART_MANIFEST).find((file) => url === file || url.endsWith('/' + file));
    if (!name) { if (/wasm|\.tar|clang|lld/.test(url)) console.log('[parts] passthrough', url.split('/').pop()); return realFetch(input, init); }
    console.log('[parts] joining', url.split('/').pop());
    const { parts, bytes } = PART_MANIFEST[name];
    const chunks = [];
    for (let i = 1; i <= parts; i++) {
      const response = await realFetch(`${url}.part${i}`);
      if (!response.ok) throw new Error(`${name}.part${i} failed: ${response.status}`);
      chunks.push(await response.arrayBuffer());
    }
    const blob = new Blob(chunks, { type: 'application/wasm' });
    if (blob.size !== bytes) throw new Error(`${name} reassembled to ${blob.size} bytes, expected ${bytes}`);
    return new Response(blob, { headers: { 'Content-Type': 'application/wasm', 'Content-Length': String(bytes) } });
  };
}
