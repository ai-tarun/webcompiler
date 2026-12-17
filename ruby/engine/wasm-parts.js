// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder.
/* Large engine binaries are split into numbered parts because a single upload
   is capped at 26,214,400 bytes on the route this site is published through.
   Nothing else changes: the parts are fetched in order and joined into one
   Blob, so the runtime sees exactly the same bytes it would from one file.
   This is an artifact of the upload route, not a design choice. */
export const PART_MANIFEST = {
  'ruby+stdlib.wasm': { parts: 2, bytes: 30635497 },
};

export function installPartFetch(target = self) {
  const realFetch = target.fetch.bind(target);
  target.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const name = Object.keys(PART_MANIFEST).find((file) => url.endsWith('/' + file) || url.endsWith(file));
    if (!name) return realFetch(input, init);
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
