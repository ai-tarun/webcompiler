// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* Minimal tar reader for the Zig standard library archive.
   The archive is a plain tar stream, gzipped. The browser decompresses it with
   DecompressionStream and this file walks the 512-byte headers. Only regular
   files and GNU long names are handled, which is all the archive contains. */

export async function gunzip(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const decoder = new TextDecoder();

function field(bytes, start, length) {
  let end = start;
  const limit = start + length;
  while (end < limit && bytes[end] !== 0) end += 1;
  return decoder.decode(bytes.subarray(start, end));
}

/* Returns [{ name, data }] for every regular file in the archive. */
export function untar(buffer) {
  const bytes = new Uint8Array(buffer);
  const entries = [];
  let offset = 0;
  let longName = null;

  while (offset + 512 <= bytes.length) {
    const name = field(bytes, offset, 100);
    const size = parseInt(field(bytes, offset + 124, 12).trim() || '0', 8) || 0;
    const type = String.fromCharCode(bytes[offset + 156] || 48);
    const prefix = field(bytes, offset + 345, 155);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;

    if (!name && !longName) break;

    if (type === 'L') {
      // GNU long name: the payload is the name of the next entry.
      longName = decoder.decode(bytes.subarray(dataStart, dataEnd)).replace(/\0+$/, '');
    } else if (type === '0' || type === '\0') {
      const full = longName || (prefix ? `${prefix}/${name}` : name);
      if (full) entries.push({ name: full, data: bytes.subarray(dataStart, dataEnd) });
      longName = null;
    } else {
      longName = null;
    }

    offset = dataStart + Math.ceil(size / 512) * 512;
  }

  return entries;
}
