// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Tarun Choudhary
// This file is part of webcompiler.online and is licensed under the GNU Affero
// General Public License, version 3 or (at your option) any later version.
// Full text: LICENSE in this folder. Third party components keep their own
// licences: see THIRD-PARTY.md.
// webcompiler SQL — the front end.
// This file only draws and listens. Everything about running SQLite lives
// behind engine/index.js: init, run, feed, null, stop, reset, schema, params.
import { SqlEngine } from '../engine/index.js';
import { createEditor } from '../../assets/editor.bundle.js';

const $ = id => document.getElementById(id);
const els = {
  runBtn: $('runBtn'), runLabel: $('runLabel'), stopBtn: $('stopBtn'), resetBtn: $('resetBtn'),
  duration: $('duration'), output: $('output'), bootNote: $('bootNote'), bootMsg: $('bootMsg'),
  themeToggle: $('themeToggle'), snippetSelect: $('snippetSelect'), cursorPos: $('cursorPos'),
  engineInfo: $('engineInfo'), gridMeta: $('gridMeta'), gridScroll: $('gridScroll'),
  resultsTable: $('resultsTable'), gridNote: $('gridNote'), resultsPane: $('pane-results'),
  resultsEmpty: $('resultsEmpty'), inputBar: $('inputBar'), paramInput: $('paramInput'),
  inputLabel: $('inputLabel'), nullBtn: $('nullBtn'), schemaBody: $('schemaBody'),
  schemaList: $('schemaList'), schemaEmpty: $('schemaEmpty'), schemaCount: $('schemaCount'),
  paramsForm: $('paramsForm'), paramsEmpty: $('paramsEmpty'), paramCount: $('paramCount'),
};

const ISOLATED = self.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';

const EXAMPLES = {
  hello: `-- SQLite runs in your browser. Nothing is sent anywhere.
-- Ctrl/Cmd + Enter runs the whole script.

DROP TABLE IF EXISTS albums;

CREATE TABLE albums (
  id      INTEGER PRIMARY KEY,
  title   TEXT    NOT NULL,
  artist  TEXT    NOT NULL,
  year    INTEGER,
  minutes REAL
);

INSERT INTO albums (title, artist, year, minutes) VALUES
  ('Kind of Blue',     'Miles Davis',   1959, 45.4),
  ('The Koln Concert', 'Keith Jarrett', 1975, 66.0),
  ('Blue Train',       'John Coltrane', 1958, 42.6),
  ('Bitches Brew',     'Miles Davis',   1970, 93.8);

SELECT artist, count(*) AS albums, round(sum(minutes), 1) AS minutes
FROM albums
GROUP BY artist
ORDER BY minutes DESC;
`,
  create: `DROP TABLE IF EXISTS notes;

CREATE TABLE notes (
  id    INTEGER PRIMARY KEY,
  body  TEXT    NOT NULL,
  tag   TEXT,
  done  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO notes (body, tag) VALUES
  ('read the SQLite docs', 'study'),
  ('write a recursive CTE', 'study'),
  ('buy coffee', 'errand');

UPDATE notes SET done = 1 WHERE tag = 'errand';

SELECT id, body, tag, done FROM notes ORDER BY done, id;
`,
  aggregate: `DROP TABLE IF EXISTS readings;

CREATE TABLE readings (
  site    TEXT    NOT NULL,
  taken   TEXT    NOT NULL,
  celsius REAL    NOT NULL
);

INSERT INTO readings (site, taken, celsius) VALUES
  ('north', '2026-12-01', 4.5),
  ('north', '2026-12-02', 6.25),
  ('south', '2026-12-01', 11.0),
  ('south', '2026-12-02', 12.75),
  ('south', '2026-12-03', 9.5),
  ('east',  '2026-12-01', -2.0);

SELECT site,
       count(*)          AS days,
       round(avg(celsius), 2) AS mean,
       min(celsius)      AS coldest,
       max(celsius)      AS warmest
FROM readings
WHERE celsius > -10
GROUP BY site
HAVING count(*) >= 1
ORDER BY mean DESC;
`,
  join: `DROP TABLE IF EXISTS members;
DROP TABLE IF EXISTS loans;

CREATE TABLE members (
  id    INTEGER PRIMARY KEY,
  name  TEXT NOT NULL,
  city  TEXT NOT NULL
);

CREATE TABLE loans (
  id         INTEGER PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id),
  title      TEXT    NOT NULL,
  days_late  INTEGER NOT NULL DEFAULT 0
);

INSERT INTO members (name, city) VALUES
  ('Ada', 'Riverton'), ('Ben', 'Ashford'), ('Cy', 'Riverton'), ('Dee', 'Fairview');

INSERT INTO loans (member_id, title, days_late) VALUES
  (1, 'Dune', 0), (1, 'Solaris', 4), (2, 'Piranesi', 0), (3, 'The Dispossessed', 11);

SELECT m.name,
       m.city,
       count(l.id)               AS loans,
       coalesce(sum(l.days_late), 0) AS late_days
FROM members m
LEFT JOIN loans l ON l.member_id = m.id
GROUP BY m.id
ORDER BY late_days DESC, m.name;
`,
  params: `DROP TABLE IF EXISTS orders;

CREATE TABLE orders (
  id       INTEGER PRIMARY KEY,
  customer TEXT NOT NULL,
  city     TEXT NOT NULL,
  total    REAL NOT NULL
);

INSERT INTO orders (customer, city, total) VALUES
  ('Ada', 'Riverton', 240.00),
  ('Ben', 'Ashford', 1150.50),
  ('Cy',  'Riverton', 890.25),
  ('Dee', 'Fairview', 60.00),
  ('Eli', 'Ashford', 430.75);

-- Two parameters. The run pauses and asks for each value in the bar
-- under the results; the Params tab can pre-fill them instead.
SELECT customer, city, total
FROM orders
WHERE city = :city AND total >= :min_total
ORDER BY total DESC;
`,
  cte: `-- A recursive CTE builds rows from nothing: squares and Fibonacci.
WITH RECURSIVE series(n, square, prev, curr) AS (
  SELECT 1, 1, 0, 1
  UNION ALL
  SELECT n + 1, (n + 1) * (n + 1), curr, prev + curr
  FROM series
  WHERE n < 12
)
SELECT n, square, prev AS fib FROM series;
`,
  window: `DROP TABLE IF EXISTS scores;

CREATE TABLE scores (
  player TEXT    NOT NULL,
  round  INTEGER NOT NULL,
  points INTEGER NOT NULL
);

INSERT INTO scores (player, round, points) VALUES
  ('Ada', 1, 12), ('Ada', 2, 18), ('Ada', 3, 7),
  ('Ben', 1, 20), ('Ben', 2, 5),  ('Ben', 3, 15),
  ('Cy',  1, 9),  ('Cy',  2, 9),  ('Cy',  3, 9);

SELECT player,
       round,
       points,
       sum(points) OVER (PARTITION BY player ORDER BY round) AS running,
       rank() OVER (PARTITION BY round ORDER BY points DESC)  AS rank_in_round
FROM scores
ORDER BY player, round;
`,
  error: `DROP TABLE IF EXISTS readings;
CREATE TABLE readings (
  id    INTEGER PRIMARY KEY,
  value REAL NOT NULL
);

INSERT INTO readings (value) VALUES (12.5), (NULL);

SELECT * FROM readings;
`,
};

const DOC_KEY = 'wc-doc-sql';
const PARAM_KEY = 'wc-params-sql';

/* ---------------- theme ---------------- */
const rootEl = document.documentElement;
let dark = localStorage.getItem('wc-theme') !== 'light';
function applyTheme() {
  rootEl.dataset.theme = dark ? 'dark' : 'light';
  editor?.setDark(dark);
  localStorage.setItem('wc-theme', dark ? 'dark' : 'light');
}
els.themeToggle.addEventListener('click', () => { dark = !dark; applyTheme(); });

/* ---------------- editor ---------------- */
const editor = createEditor({
  parent: $('editor'),
  doc: localStorage.getItem(DOC_KEY) || EXAMPLES.hello,
  language: 'sql',
  dark,
  onChange: text => {
    localStorage.setItem(DOC_KEY, text);
    queueParamScan();
  },
  onCursor: ({ line, col }) => { els.cursorPos.textContent = `Ln ${line}, Col ${col}`; },
  onRun: () => runCode(),
});
applyTheme();

els.snippetSelect.addEventListener('change', () => {
  const key = els.snippetSelect.value;
  if (key && EXAMPLES[key]) editor.setDoc(EXAMPLES[key]);
  els.snippetSelect.value = '';
  queueParamScan(true);
});

/* ---------------- panes ---------------- */
document.querySelectorAll('.ptab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ptab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + tab.dataset.pane));
  });
});
function showPane(name) {
  document.querySelector(`.ptab[data-pane="${name}"]`)?.click();
}

/* ---------------- messages ---------------- */
function appendOutput(text, cls) {
  const span = document.createElement('span');
  if (cls) span.className = 'out-' + cls;
  span.textContent = text;
  els.output.appendChild(span);
  els.output.scrollTop = els.output.scrollHeight;
}
function clearOutput() { els.output.textContent = ''; }

/* A 0.4 ms query should not read as "0 ms". */
const fmtMs = ms => (ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`);

/* ---------------- live parameter input ---------------- */
let liveActive = false;
function showInputBar(show, label) {
  liveActive = show;
  els.inputBar.hidden = !show;
  if (show) {
    if (label) els.inputLabel.textContent = label;
    els.paramInput.value = '';
    els.paramInput.focus();
  }
}

function noteInputSupport() {
  if (ISOLATED) return;
  appendOutput(
    '# this page is not cross-origin isolated: it did not receive\n' +
    '# Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp.\n' +
    '# Without them a running query cannot pause to ask for a parameter, so the Params tab\n' +
    '# supplies the values. The site has to send those two headers for live parameters.\n',
    'warn',
  );
}

/* With no value in the Params tab every parameter would be bound as NULL, which
   is a query that runs and answers the wrong question. Stop before it runs. */
function refuseWithoutParams() {
  appendOutput(
    '# the script was not run: it asks for parameters, the page is not cross-origin\n' +
    '# isolated, and the Params tab has no values, so every parameter would have been NULL.\n' +
    '# Fill the Params tab, or have the site send the two headers so the query can ask.\n',
    'warn',
  );
}

els.inputBar.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!liveActive) return;
  const value = els.paramInput.value;
  if (engine.feed(value)) {
    appendOutput(`> ${value}\n`, 'stdin');
    showInputBar(false);
  } else {
    appendOutput('# the value was not sent: the run is no longer waiting\n', 'warn');
    showInputBar(false);
  }
});

els.nullBtn.addEventListener('click', () => {
  engine.null();
  appendOutput('> NULL\n', 'stdin');
  showInputBar(false);
});

/* ---------------- engine ---------------- */
const engine = new SqlEngine({
  onOutput: (text, channel) => appendOutput(text, channel === 'meta' ? 'meta' : 'stdout'),
  onAsk: (ask) => {
    const label = `${ask.label} (${ask.index + 1} of ${ask.total})`;
    appendOutput(`\n? waiting for ${label}\n`, 'meta');
    els.resultsPane.dataset.empty = 'true';
    els.resultsEmpty.textContent = `Paused. Waiting for ${ask.label}, ${ask.index + 1} of ${ask.total}.`;
    showInputBar(true, ask.label);
  },
});

let ready = false;
let busy = false;
function renderStatus() {
  els.runBtn.disabled = !ready || busy;
  els.stopBtn.disabled = !busy;
  els.resetBtn.disabled = busy;
}
function setBusy(next) { busy = next; renderStatus(); }

async function boot() {
  els.runLabel.textContent = 'Loading…';
  els.runBtn.classList.add('loading');
  try {
    const schema = await engine.init();
    ready = true;
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Run';
    renderStatus();
    els.bootNote.style.display = 'none';
    els.engineInfo.textContent = `engine: webcompiler SQL · runtime: ${engine.info.engine} / WASM`;
    appendOutput(`# engine ready: ${engine.info.engine} on WebAssembly\n`, 'meta');
    if (engine.info.restored) {
      appendOutput('# the database from your last visit is back, saved in this browser\n', 'meta');
    }
    appendOutput('# Run, or Ctrl+Enter. A query with :parameters asks for them as it runs.\n\n', 'meta');
    renderSchema(schema);
    els.resultsPane.dataset.empty = 'true';
  } catch (error) {
    els.runBtn.classList.remove('loading');
    els.runLabel.textContent = 'Failed';
    els.runBtn.disabled = true;
    els.bootMsg.innerHTML = '<strong>Engine failed to start</strong>';
    const detail = document.createElement('div');
    detail.textContent = error.message;
    els.bootMsg.appendChild(detail);
    els.bootNote.querySelector('.spinner').style.display = 'none';
  }
}

/* ---------------- schema browser ---------------- */
let schemaCache = [];

function renderSchema(schema) {
  schemaCache = Array.isArray(schema) ? schema : [];
  const tables = schemaCache.filter(entry => entry.type === 'table');
  const views = schemaCache.filter(entry => entry.type === 'view');
  els.schemaList.textContent = '';
  els.schemaEmpty.hidden = tables.length + views.length > 0;
  els.schemaCount.textContent = tables.length + views.length
    ? `${tables.length} table${tables.length === 1 ? '' : 's'}${views.length ? `, ${views.length} view${views.length === 1 ? '' : 's'}` : ''}`
    : 'empty database';

  for (const entry of [...tables, ...views]) {
    const box = document.createElement('div');
    box.className = 'schema-table clickable';
    box.title = `Append a SELECT for ${entry.name}`;
    const head = document.createElement('div');
    head.className = 'tname';
    head.textContent = entry.name;
    const meta = document.createElement('span');
    meta.textContent = ` ${entry.type}${entry.rows === null ? '' : ` · ${entry.rows} row${entry.rows === 1 ? '' : 's'}`}`;
    head.appendChild(meta);
    box.appendChild(head);
    if (entry.columns.length) {
      const list = document.createElement('ul');
      for (const column of entry.columns) {
        const item = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = column.name;
        item.appendChild(name);
        if (column.type) {
          const type = document.createElement('b');
          type.textContent = column.type;
          item.appendChild(type);
        }
        if (column.pk) {
          const pk = document.createElement('b');
          pk.textContent = 'PK';
          item.appendChild(pk);
        }
        list.appendChild(item);
      }
      box.appendChild(list);
    }
    box.addEventListener('click', () => {
      const current = editor.getDoc().trimEnd();
      editor.setDoc(`${current}${current ? '\n\n' : ''}SELECT * FROM "${entry.name}" LIMIT 100;\n`);
    });
    els.schemaList.appendChild(box);
  }
}

/* ---------------- parameters ---------------- */
let paramTimer = null;
let scannedParams = [];

function queueParamScan(now) {
  clearTimeout(paramTimer);
  paramTimer = setTimeout(scanParams, now ? 0 : 350);
}

async function scanParams() {
  if (!ready) return;
  try {
    const list = await engine.params(editor.getDoc());
    scannedParams = list;
    renderParamsPane();
  } catch { /* a scan cannot fail on a string; ignore */ }
}

function storedParams() {
  try { return JSON.parse(localStorage.getItem(PARAM_KEY) || '{}'); } catch { return {}; }
}
function saveParam(key, value) {
  const all = storedParams();
  if (value === '') delete all[key];
  else all[key] = value;
  localStorage.setItem(PARAM_KEY, JSON.stringify(all));
}

function renderParamsPane() {
  els.paramCount.textContent = scannedParams.length ? String(scannedParams.length) : '';
  els.paramsEmpty.hidden = scannedParams.length > 0;
  const stored = storedParams();
  const focused = document.activeElement;
  const keep = focused && focused.dataset && focused.dataset.param ? focused.dataset.param : null;
  const keepValue = keep ? focused.value : null;
  const caret = keep ? focused.selectionStart : null;
  els.paramsForm.textContent = '';

  scannedParams.forEach((param, index) => {
    const row = document.createElement('div');
    row.className = 'param-row';
    const label = document.createElement('label');
    label.textContent = param.label === '?' ? `? ${index + 1}` : param.label;
    label.title = 'Values typed here are used before the run asks for them';
    const input = document.createElement('input');
    input.type = 'text';
    input.dataset.param = param.key;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = 'empty: ask me while it runs';
    input.value = keep === param.key ? keepValue : (stored[param.key] || '');
    input.addEventListener('input', () => saveParam(param.key, input.value));
    label.htmlFor = input.id = `param-${index}`;
    row.append(label, input);
    els.paramsForm.appendChild(row);
  });

  if (keep) {
    const again = els.paramsForm.querySelector(`[data-param="${CSS.escape(keep)}"]`);
    if (again) { again.focus(); again.setSelectionRange(caret, caret); }
  }
}

function paramsForRun() {
  const stored = storedParams();
  const out = {};
  for (const param of scannedParams) {
    if (stored[param.key] !== undefined) out[param.key] = stored[param.key];
  }
  return out;
}

/* ---------------- results grid ---------------- */
let gridResults = [];
let gridIndex = 0;

function renderGrid(result) {
  gridResults = (result.results || []).filter(entry => entry.columns.length > 0);
  gridIndex = gridResults.length ? gridResults.length - 1 : 0;
  paintGrid();
}

function paintGrid() {
  const sets = gridResults;
  els.gridMeta.textContent = '';
  if (!sets.length) {
    els.gridScroll.hidden = true;
    els.gridNote.textContent = '';
    els.resultsPane.dataset.empty = 'true';
    els.resultsEmpty.innerHTML = 'This script returned no rows.<br/>The Messages tab has the statement log.';
    return;
  }
  els.resultsPane.dataset.empty = 'false';
  els.gridScroll.hidden = false;

  const active = sets[gridIndex];
  const rowsPill = document.createElement('span');
  rowsPill.className = 'pill';
  rowsPill.textContent = `${active.rowCount} row${active.rowCount === 1 ? '' : 's'}`;
  const colPill = document.createElement('span');
  colPill.className = 'pill';
  colPill.textContent = `${active.columns.length} col${active.columns.length === 1 ? '' : 's'}`;
  els.gridMeta.append(rowsPill, colPill);

  if (sets.length > 1) {
    const picker = document.createElement('span');
    picker.className = 'toolbar-group';
    sets.forEach((set, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mini-btn' + (index === gridIndex ? ' active' : '');
      button.textContent = `${index + 1} · ${set.rowCount} row${set.rowCount === 1 ? '' : 's'}`;
      button.addEventListener('click', () => { gridIndex = index; paintGrid(); });
      picker.appendChild(button);
    });
    els.gridMeta.appendChild(picker);
  }

  const table = els.resultsTable;
  table.textContent = '';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const corner = document.createElement('th');
  corner.className = 'rowno';
  corner.textContent = '#';
  headRow.appendChild(corner);
  for (const column of active.columns) {
    const th = document.createElement('th');
    th.textContent = column;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  active.rows.forEach((row, rowIndex) => {
    const tr = document.createElement('tr');
    const rowno = document.createElement('td');
    rowno.className = 'rowno';
    rowno.textContent = String(rowIndex + 1);
    tr.appendChild(rowno);
    for (const cell of row) {
      const td = document.createElement('td');
      td.textContent = cell.text;
      if (cell.kind === 'null') td.className = 'null';
      else if (cell.kind === 'num') td.className = 'num';
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);

  els.gridNote.textContent = active.truncated
    ? `Showing the first ${active.rows.length.toLocaleString()} of ${active.rowCount.toLocaleString()} rows: the grid keeps 5,000.`
    : '';
}

/* ---------------- run ---------------- */
async function runCode() {
  if (!ready || busy) {
    if (!ready) appendOutput('# the engine is still starting\n', 'meta');
    else appendOutput('# a query is still running: press Stop first\n', 'warn');
    return;
  }
  const source = editor.getDoc();
  clearOutput();
  els.duration.textContent = '';
  setBusy(true);
  showPane('results');
  showInputBar(false);
  gridResults = [];
  els.gridMeta.textContent = '';
  els.gridNote.textContent = '';
  els.gridScroll.hidden = true;
  els.resultsTable.textContent = '';
  els.resultsPane.dataset.empty = 'true';
  els.resultsEmpty.textContent = 'Running…';

  try { await scanParams(); } catch { /* keep the previous list */ }
  const params = paramsForRun();
  if (!ISOLATED && scannedParams.length) {
    noteInputSupport();
    if (!Object.keys(params).length) {
      refuseWithoutParams();
      els.resultsEmpty.textContent = 'Not started.';
      setBusy(false);
      return;
    }
  }
  appendOutput(`# running ${scannedParams.length ? 'a script with parameters' : 'a script'}\n`, 'meta');

  try {
    const result = await engine.run(source, { params, live: ISOLATED });
    els.duration.textContent = fmtMs(result.durationMs);
    if (result.status === 'ok') {
      renderGrid(result);
      renderSchema(result.schema);
      const sets = (result.results || []).filter(entry => entry.columns.length > 0);
      const rows = sets.reduce((total, set) => total + set.rowCount, 0);
      appendOutput(
        `\n✓ done · ${sets.length} result set${sets.length === 1 ? '' : 's'} · ${rows} row${rows === 1 ? '' : 's'} · ${fmtMs(result.durationMs)}\n`,
        'ok',
      );
    } else if (result.status === 'stopped') {
      appendOutput('\n# stopped. The database is back at the last completed run.\n', 'meta');
      els.gridNote.textContent = '';
      els.resultsPane.dataset.empty = 'true';
      els.resultsEmpty.textContent = 'Stopped.';
    } else if (result.status === 'timeout') {
      appendOutput(`\n⏱ ${result.error.message}\n`, 'warn');
      els.gridNote.textContent = '';
      showPane('messages');
    } else {
      appendOutput(`\n✗ ${result.error.message}\n`, 'err');
      if (result.error.code) appendOutput(`  code: ${result.error.code}\n`, 'meta');
      els.gridNote.textContent = '';
      els.gridMeta.textContent = '';
      els.gridScroll.hidden = true;
      els.resultsPane.dataset.empty = 'true';
      els.resultsEmpty.innerHTML = 'The script stopped on an error.<br/>The Messages tab has the SQLite message.';
      showPane('messages');
      await scanParams();
    }
  } catch (error) {
    appendOutput(`\n[engine] ${error.message}\n`, 'warn');
  } finally {
    showInputBar(false);
    setBusy(false);
  }
}

els.runBtn.addEventListener('click', runCode);

els.stopBtn.addEventListener('click', async () => {
  appendOutput('\n# stopping: the SQLite worker is replaced and the database comes back from the last save\n', 'meta');
  ready = false;
  renderStatus();
  els.runLabel.textContent = 'Restarting…';
  els.runBtn.classList.add('loading');
  const ok = await engine.stop();
  ready = ok;
  els.runBtn.classList.remove('loading');
  els.runLabel.textContent = ok ? 'Run' : 'Failed';
  renderStatus();
  if (ok) {
    const { schema } = await engine.schema();
    renderSchema(schema);
  }
});

els.resetBtn.addEventListener('click', async () => {
  if (!ready || busy) return;
  const tables = schemaCache.length;
  const question = tables
    ? `Drop all ${tables} table${tables === 1 ? '' : 's'} and start from an empty database?`
    : 'Start from an empty database?';
  if (!window.confirm(question)) return;
  const { schema } = await engine.reset();
  renderSchema(schema);
  gridResults = [];
  els.gridMeta.textContent = '';
  els.gridScroll.hidden = true;
  els.gridNote.textContent = '';
  els.resultsPane.dataset.empty = 'true';
  els.resultsEmpty.innerHTML = 'Empty database.<br/>Run a query and its rows land here.';
  appendOutput('# database reset: every table dropped, the saved copy deleted\n', 'meta');
});

boot();
