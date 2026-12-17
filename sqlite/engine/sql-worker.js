// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
/* ============================================================================
   webcompiler · SQLite worker
   ----------------------------------------------------------------------------
   Owns the one in-memory database. Loads sql.js (SQLite compiled to
   WebAssembly) from ./sqljs/, runs a script statement by statement, and parks
   on a shared ring buffer when a statement needs a parameter value, so the page
   can ask for it while the run is paused.

   Nothing here talks to the DOM. The facade in index.js is the only caller.
   ========================================================================== */

importScripts('./sqljs/sql-wasm.js');

const ROWS_KEPT = 5000;      // rows handed to the grid per result set
const ROWS_COUNTED = 200000; // hard stop when counting the rows past that
const MAX_PAGES = 8192;      // 32 MB at SQLite's default 4 KB page size
const IDB_NAME = 'webcompiler-sqlite';
const IDB_STORE = 'kv';

let SQL = null;
let db = null;
let restored = false;
let savedAt = 0;

/* ---------------- IndexedDB: the database survives a reload ------------- */
function openIdb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet(key) {
  const idb = await openIdb();
  try {
    return await new Promise((resolve, reject) => {
      const request = idb.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { idb.close(); }
}

async function idbSet(key, value) {
  const idb = await openIdb();
  try {
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { idb.close(); }
}

async function idbDelete(key) {
  const idb = await openIdb();
  try {
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally { idb.close(); }
}

/* A save is best effort: a private window or a full quota must not break a run. */
async function save() {
  if (!db) return;
  try {
    const bytes = db.export();
    await idbSet('db', bytes);
    savedAt = Date.now();
  } catch (error) {
    postMessage({ type: 'note', text: `# the database could not be saved in this browser: ${error.message}\n` });
  }
}

function freshDatabase() {
  const next = new SQL.Database();
  next.run(`PRAGMA max_page_count = ${MAX_PAGES};`);
  return next;
}

/* ---------------- statement parameters ---------------- */
/* Reads the parameter list out of a statement without running it. SQLite
   numbers parameters in order of first appearance and gives a repeated :name
   the same slot, so the array built here lines up with an array bind. */
function scanParams(sql) {
  const found = [];
  const seen = new Set();
  let i = 0;
  const push = (label, key) => {
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ label, key });
  };
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === '-' && next === '-') { while (i < sql.length && sql[i] !== '\n') i++; continue; }
    if (ch === '/' && next === '*') { i += 2; while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i++; i += 2; continue; }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch; i++;
      while (i < sql.length) {
        if (sql[i] === quote && sql[i + 1] === quote) { i += 2; continue; }
        if (sql[i] === quote) { i++; break; }
        i++;
      }
      continue;
    }
    if (ch === '[') { while (i < sql.length && sql[i] !== ']') i++; i++; continue; }
    if (ch === ':' || ch === '@' || ch === '$') {
      let j = i + 1;
      while (j < sql.length && /[A-Za-z0-9_$]/.test(sql[j])) j++;
      if (j > i + 1) { push(ch + sql.slice(i + 1, j), ch + sql.slice(i + 1, j)); i = j; continue; }
      i++; continue;
    }
    if (ch === '?') {
      let j = i + 1;
      while (j < sql.length && /[0-9]/.test(sql[j])) j++;
      push(j > i + 1 ? '?' + sql.slice(i + 1, j) : '?', j > i + 1 ? '?' + sql.slice(i + 1, j) : '?#' + found.length);
      i = j; continue;
    }
    i++;
  }
  return found;
}

/* A value typed in the input bar arrives as text. Numbers, booleans and NULL
   are bound as their own types so `WHERE price > :min` compares like SQL. */
function coerce(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw);
  const trimmed = text.trim();
  if (/^null$/i.test(trimmed)) return null;
  if (/^true$/i.test(trimmed)) return 1;
  if (/^false$/i.test(trimmed)) return 0;
  if (/^'[\s\S]*'$/.test(trimmed) || /^"[\s\S]*"$/.test(trimmed)) return trimmed.slice(1, -1);
  if (/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) return Number(trimmed);
  return text;
}

/* ---------------- the pause: wait for a value from the page ------------- */
function waitForValue(buffer, prompt, timeoutMs) {
  const ctrl = new Int32Array(buffer, 0, 4);
  const bytes = new Uint8Array(buffer, 16);
  Atomics.store(ctrl, 0, 0);
  Atomics.store(ctrl, 1, 0);
  Atomics.store(ctrl, 2, 0);
  postMessage({ type: 'ask', ...prompt });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) throw Object.assign(new Error(`no value arrived for ${prompt.label}`), { sqlite: true, quiet: true });
    const seen = Atomics.wait(ctrl, 0, 0, left);
    if (seen === 'timed-out') continue;
    const state = Atomics.load(ctrl, 0);
    Atomics.store(ctrl, 0, 0);
    if (state === 2) return null;                       // NULL was chosen
    const length = Atomics.load(ctrl, 1);
    /* TextDecoder refuses a view on a SharedArrayBuffer, so take a copy. */
    const copy = new Uint8Array(length);
    copy.set(bytes.subarray(0, length));
    return new TextDecoder().decode(copy);
  }
}

/* ---------------- running a script ---------------- */
function schemaSnapshot() {
  const schema = [];
  if (!db) return schema;
  let listing;
  try {
    listing = db.exec("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name;");
  } catch { return schema; }
  if (!listing.length) return schema;
  for (const [name, type] of listing[0].values) {
    const quoted = String(name).replace(/"/g, '""');
    const entry = { name: String(name), type: String(type), columns: [], rows: null };
    try {
      const info = db.exec(`PRAGMA table_info("${quoted}");`);
      if (info.length) {
        entry.columns = info[0].values.map(row => ({
          name: String(row[1]), type: row[2] ? String(row[2]) : '', pk: Number(row[5]) > 0,
        }));
      }
    } catch { /* a view can refuse table_info; the name is still worth listing */ }
    try {
      const count = db.exec(`SELECT count(*) FROM "${quoted}";`);
      if (count.length) entry.rows = Number(count[0].values[0][0]);
    } catch { /* counting a view can fail on its own terms */ }
    schema.push(entry);
  }
  return schema;
}

function cellValue(value) {
  if (value === null || value === undefined) return { kind: 'null', text: 'NULL' };
  if (typeof value === 'number') return { kind: 'num', text: String(value) };
  if (value instanceof Uint8Array) return { kind: 'blob', text: `[blob ${value.byteLength} B]` };
  return { kind: 'text', text: String(value) };
}

function runScript(sql, { params = {}, buffer = null, askTimeoutMs = 60000 } = {}) {
  const results = [];
  let execMs = 0;
  let changes = 0;
  const iterator = db.iterateStatements(sql);
  let step;
  while (!(step = iterator.next()).done) {
    const statement = step.value;
    const text = statement.getSQL();
    if (!text.trim()) { try { statement.free(); } catch {} continue; }
    const label = text.trim().replace(/\s+/g, ' ').slice(0, 96);
    const params_ = scanParams(text);
    const values = [];
    for (let index = 0; index < params_.length; index++) {
      const param = params_[index];
      let raw;
      if (Object.prototype.hasOwnProperty.call(params, param.label) && String(params[param.label]).trim() !== '') {
        raw = params[param.label];
      } else if (Object.prototype.hasOwnProperty.call(params, param.key) && String(params[param.key]).trim() !== '') {
        raw = params[param.key];
      } else if (buffer) {
        raw = waitForValue(buffer, { label: param.label, index, total: params_.length, sql: label }, askTimeoutMs);
      } else {
        raw = null;
        postMessage({ type: 'note', text: `# ${param.label} had no value on this host, bound as NULL\n` });
      }
      values.push(coerce(raw));
    }

    const columns = [];
    const rows = [];
    let counted = 0;
    let truncated = false;
    const stepStart = performance.now();
    try {
      if (values.length) statement.bind(values);
      /* Column names are known once the statement is prepared, so a query that
         returns no rows still gets a grid with its headers. */
      const names = statement.getColumnNames();
      if (names.length) columns.push(...names);
      while (statement.step()) {
        counted++;
        if (rows.length < ROWS_KEPT) rows.push(statement.get().map(cellValue));
        if (counted >= ROWS_COUNTED) { truncated = true; break; }
      }
      if (rows.length && counted > rows.length) truncated = true;
      /* sqlite3_changes is only reset by a DML statement, so a DDL statement
         would otherwise report the count left over from the previous one. */
      const dml = /^\s*(insert|update|delete|replace)\b/i.test(text);
      const modified = dml ? db.getRowsModified() : 0;
      if (!columns.length && modified > 0) changes += modified;
      results.push({
        sql: label,
        columns,
        rows,
        rowCount: counted,
        truncated,
        modified: columns.length ? 0 : Math.max(0, modified),
        lastInsertRowid: columns.length ? null : lastRowid(db),
      });
      postMessage({
        type: 'out',
        text: columns.length
          ? `  ${label}\n    ${counted} row${counted === 1 ? '' : 's'}${truncated ? ' (capped)' : ''}\n`
          : `  ${label}\n    ok${modified > 0 ? `, ${modified} row${modified === 1 ? '' : 's'} changed` : ''}\n`,
      });
    } finally {
      execMs += performance.now() - stepStart;
      try { statement.free(); } catch { /* already freed */ }
    }
  }
  return { results, durationMs: execMs, changes };
}

function lastRowid(database) {
  try {
    const out = database.exec('SELECT last_insert_rowid();');
    return out.length ? Number(out[0].values[0][0]) : 0;
  } catch { return 0; }
}

/* ---------------- message loop ---------------- */
self.onmessage = async (event) => {
  const data = event.data || {};
  try {
    if (data.type === 'init') {
      SQL = await initSqlJs({ locateFile: file => new URL(`./sqljs/${file}`, self.location.href).href });
      const stored = await idbGet('db').catch(() => null);
      if (stored && stored.byteLength) {
        try {
          db = new SQL.Database(new Uint8Array(stored));
          db.run(`PRAGMA max_page_count = ${MAX_PAGES};`);
          restored = true;
        } catch {
          db = freshDatabase();
          restored = false;
        }
      } else {
        db = freshDatabase();
      }
      const version = db.exec('SELECT sqlite_version();')[0].values[0][0];
      postMessage({ id: data.id, ok: true, version, restored, savedAt, schema: schemaSnapshot() });
      return;
    }

    if (data.type === 'run') {
      if (!db) throw new Error('the database is not open');
      const outcome = runScript(data.sql, { params: data.params, buffer: data.buffer, askTimeoutMs: data.askTimeoutMs });
      await save();
      postMessage({
        id: data.id, ok: true, results: outcome.results, durationMs: outcome.durationMs,
        changes: outcome.changes, schema: schemaSnapshot(), savedAt,
      });
      return;
    }

    if (data.type === 'scan') {
      postMessage({ id: data.id, ok: true, params: scanParams(String(data.sql || '')) });
      return;
    }

    if (data.type === 'schema') {
      postMessage({ id: data.id, ok: true, schema: schemaSnapshot() });
      return;
    }

    if (data.type === 'reset') {
      try { db && db.close(); } catch { /* closing twice is fine */ }
      db = freshDatabase();
      await idbDelete('db').catch(() => {});
      savedAt = 0;
      postMessage({ id: data.id, ok: true, schema: schemaSnapshot() });
      return;
    }

    throw new Error(`unknown request ${data.type}`);
  } catch (error) {
    postMessage({
      id: data.id,
      ok: false,
      error: error && error.message ? error.message : String(error),
      code: (error && error.code) || null,
      quiet: Boolean(error && error.quiet),
    });
  }
};
