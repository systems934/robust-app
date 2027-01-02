// Runs apps-script/Code.gs in Node with made-up Google Sheets.
// Everything here is invented: people are Pera to Perf, emails are a@x.com to f@x.com, the admin is boss@x.com.
require('./clock');
const fs = require('fs'),
  path = require('path'),
  vm = require('vm'),
  zlib = require('zlib'),
  assert = require('assert');

const CODE = path.join(__dirname, '../../apps-script/Code.gs');
const BOSS = 'boss@x.com';
const P = ['a', 'b', 'c', 'd', 'e', 'f'].map((x, i) => ({ n: 'Per' + x + (i % 2 ? ' Mam' : ''), e: x + '@x.com', id: 'REM' + i }));

const p2 = x => String(x).padStart(2, '0');
/** A time some days from today */
const D = (days, h = 0, m = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(h, m, 0, 0);
  return d;
};
/** yyyy-mm-dd of a Date */
const ymd = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
/** yyyy-mm-dd some days from today */
const day = n => ymd(D(n));

/** The made-up sheets: T.<book>.<tab> = rows. Always the same, because the random numbers have a fixed start. */
function tables() {
  let seed = 7;
  const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const T = {};
  const M = [['Name', 'Email of Person Accountable', 'Department', 'Task ID', 'Freq', 'Task', 'Planned', 'Actual', 'Status', 'Email', 'Buddy Email', 'Task Status']];
  let id = 100;
  P.forEach(p =>
    ['Attendance - LOG IN', 'Attendance - LOG OUT', 'Stock', 'Track'].forEach((t, k) => {
      for (let d = -60; d < 330; d++) {
        const ac = d <= 0 && R() < (d ? 0.8 : 0.4) ? D(d + (R() < 0.2 ? 1 : 0), 12, 5) : '';
        M.push([p.n, p.e, 'Team', id++, 'D', t, D(d, 9 + k * 3, 50), ac, '', k === 2 ? '' : p.e, '', '']);
      }
    })
  );
  // "Actual" in Master follows from the rows of Consolidated, as in the real sheet
  T.chk = {
    Master: M,
    Consolidated: [
      ['Task ID', 'When'],
      ...M.slice(1)
        .filter(r => r[7])
        .map(r => [r[3], r[7]])
    ],
    'Doer List': [['Name', 'Department', 'Email Address'], ...P.map(p => [p.n, 'Team', p.e])]
  };

  const A = [['Timestamp', 'Date', 'Time', 'Employee ID', 'Name', 'Type', 'Latitude', 'Longitude', 'Accuracy', 'Selfie link', 'Map link']];
  for (let d = -50; d <= 0; d++)
    P.forEach((p, i) => {
      if (R() < 0.8) {
        const t = D(d, 9, 30 + i * 10);
        A.push([t, ymd(t), '09:' + (30 + i * 10 > 59 ? '59' : 30 + i * 10) + ':00', p.id, p.n, 'IN', 1, 2, 3, '', 'm']);
      }
    });
  T.att = {
    Attendance: A,
    Employees: [['Employee ID', 'Name', 'Active', 'X', 'Email'], ...P.map(p => [p.id, p.n, 'Y', '', p.e])],
    Settings: [
      ['LateAfter', '10:00'],
      ['AutoCheckoutTime', '20:00']
    ]
  };

  const G = [['Task ID', 'Name', 'Task', 'First Date', 'Revision 1', 'Revision 2', 'Latest Revision', 'Total Revisions', 'Status']];
  for (let i = 0; i < 300; i++) {
    const d = D(Math.floor(R() * 60) - 50);
    G.push(['t' + i, P[i % 6].n + ' ', 'do ' + i, d, '', '', d, i % 3 ? 0 : 1, R() < 0.7 ? 'Completed' : 'Pending']);
  }
  T.del = { Master: G, 'Doer List': [['Name', 'Email'], ...P.map(p => [p.n + ' ', p.e])] };

  const b = () => Array(57).fill(''),
    F = [b(), b(), b(), b(), b(), b()],
    st = [8, 12, 16, 20, 25];
  st.forEach((c, i) => {
    F[0][c] = 'S' + (i + 1);
    F[1][c - 1] = 'Step' + i;
    F[3][c - 1] = 'how';
  });
  ['Timestamp', 'Customer Name', 'Payment Terms', 'Delivery Zone', 'Committed Dispatch Date', 'Dispatch Mode', 'Unique - ID'].forEach((h, i) => (F[5][i] = h));
  for (let i = 0; i < 1900; i++) {
    const r = b();
    if (i < 165) {
      const d = -Math.floor(R() * 40);
      Object.assign(r, [D(d), 'Cust' + i, 'Credit', 'Z', D(d + 3), 'Courier', 'ORD-' + i]);
      const k = Math.floor(R() * 7);
      st.forEach((c, j) => {
        if (j <= k) r[c - 1] = D(d + j, 10, j);
        if (j < k) r[c] = D(d + j + (R() < 0.3 ? 1 : 0), 9);
      });
    }
    F.push(r);
  }
  T.o2d = {
    FMS: F,
    Data: [['a', 'b', 'c', 'd', 'e', 'f']],
    'Doer Emails': [['Step Name', 'Doer Name', 'Doer Email'], ...st.map((c, i) => ['Step' + i, P[i].n, P[i].e])]
  };
  return T;
}

/**
 * Starts the backend on made-up sheets.
 * o.config   more settings for CONFIG (o.sheets: more books for CONFIG.SHEETS)
 * o.tables   T => {} changes or adds sheets
 * o.view     (book, tab, T) => rows, for a tab made of formulas
 * o.formula  tab => text of a cell's formula (default: every cell has one)
 * o.onSet    (tab, row, col, value, many) => {} may throw, like a protected sheet
 * o.onFlush  () => {} what the formulas of the sheets do after a save
 * o.context  x => {} more Google services
 * o.unquote  true: a text starting with ' is stored without it, like Google Sheets does
 */
function load(o = {}) {
  const T = tables(),
    n = { cells: 0, calls: 0, opens: 0, tabs: {} },
    cache = {},
    props = {},
    metas = {};
  if (o.tables) o.tables(T);
  const plain = x => (o.unquote && typeof x === 'string' ? x.replace(/^'/, '') : x);
  const meta = (book, tab) => (metas[book + '/' + tab] = metas[book + '/' + tab] || { notes: {}, formulas: {}, formats: {} });

  const sheet = (book, tab) => {
    const v = (o.view && o.view(book, tab, T)) || (T[book] || {})[tab];
    if (!v) return null;
    const mt = meta(book, tab),
      width = () => Math.max(...v.slice(0, 8).map(r => r.length));
    const put = (r, c, x, many) => {
      if (o.onSet) o.onSet(tab, r, c, x, many);
      (v[r - 1] = v[r - 1] || [])[c - 1] = plain(x);
    };
    const range = (r, c, h = 1, k = 1) => ({
      getValues() {
        n.calls++;
        n.cells += h * k;
        n.tabs[book + '/' + tab] = true;
        return Array.from({ length: h }, (_, i) => Array.from({ length: k }, (_, j) => (v[r - 1 + i] || [])[c - 1 + j] ?? ''));
      },
      getDisplayValues() {
        return this.getValues().map(x => x.map(String));
      },
      getValue() {
        return this.getValues()[0][0];
      },
      setValue(x) {
        put(r, c, x, false);
        return this;
      },
      setValues(x) {
        x.forEach((q, i) => q.forEach((y, j) => put(r + i, c + j, y, true)));
        return this;
      },
      clearContent() {
        for (let i = 0; i < h; i++) for (let j = 0; j < k; j++) if (v[r - 1 + i]) v[r - 1 + i][c - 1 + j] = '';
        return this;
      },
      getNotes() {
        return Array.from({ length: h }, (_, i) => [mt.notes[r + i + ',' + c] || '']);
      },
      setNote(x) {
        mt.notes[r + ',' + c] = x;
        return this;
      },
      getFormula() {
        return mt.formulas[r + ',' + c] || (o.formula ? o.formula(tab) : '=x');
      },
      setFormula(f) {
        mt.formulas[r + ',' + c] = f;
        v[r - 1][c - 1] = 1;
        return this;
      },
      setNumberFormat(f) {
        mt.formats[r + ',' + c] = f;
        return this;
      },
      setFontWeight() {
        return this;
      },
      createTextFinder(q) {
        return {
          matchEntireCell() {
            return this;
          },
          findAll() {
            n.calls++;
            const f = [];
            for (let i = 0; i < h; i++) if (String((v[r - 1 + i] || [])[c - 1]) === q) f.push({ getRow: () => r + i });
            return f;
          }
        };
      }
    });
    return {
      getRange: range,
      getDataRange: () => range(1, 1, v.length, width()),
      getLastRow: () => v.length,
      getLastColumn: width,
      getMaxRows: () => 1005,
      insertRowsAfter() {},
      getMaxColumns: () => 17,
      insertColumnsAfter() {},
      setFrozenRows() {},
      deleteRow(r) {
        v.splice(r - 1, 1);
      },
      appendRow(x) {
        v.push(x.map(plain));
        if (tab === 'Consolidated') {
          const m = T.chk.Master.find(r => String(r[3]) === String(x[0]));
          if (m) m[7] = x[1];
        }
        if (book === 'o2d' && tab === 'Data') {
          const F = T.o2d.FMS,
            r = F.find(r => r[6] === x[0]);
          if (r) r[F[0].indexOf(x[1])] = x[2];
        }
      }
    };
  };
  const book = b => {
    n.opens++;
    return {
      getSheetByName: s => sheet(b, s),
      insertSheet: s => {
        T[b][s] = [[]];
        return sheet(b, s);
      },
      getSpreadsheetTimeZone: () => 'Asia/Kolkata'
    };
  };

  // Google refuses a saved copy above 100,000 characters and a property above 9 KB
  const cs = {
    get: k => cache[k] ?? null,
    put: (k, v) => {
      assert(String(v).length <= 100000, 'cache value too big ' + k);
      cache[k] = String(v);
    },
    putAll: x => Object.entries(x).forEach(([k, v]) => cs.put(k, v)),
    getAll: ks => Object.fromEntries(ks.filter(k => k in cache).map(k => [k, cache[k]])),
    remove: k => delete cache[k],
    removeAll: ks => ks.forEach(k => delete cache[k])
  };
  const properties = {
    getProperty: k => props[k] ?? null,
    getProperties: () => ({ ...props }),
    deleteProperty: k => {
      delete props[k];
    },
    setProperty: (k, v) => {
      assert(Buffer.byteLength(String(v)) <= 9216, 'property too big ' + k);
      props[k] = String(v);
    }
  };
  const config = {
    ADMIN_EMAILS: [BOSS],
    ATTENDANCE_PAGES: { admin: 'ADM', staff: 'STF' },
    ATTENDANCE_TICKS_CHECKLIST: false,
    CHECKLIST_PENDING_DAYS: 30,
    ATTENDANCE_TASK_IN: 'Attendance - LOG IN',
    ATTENDANCE_TASK_OUT: 'Attendance - LOG OUT',
    ...o.config,
    SHEETS: { attendance: 'att', checklist: 'chk', delegation: 'del', o2d: 'o2d', ...o.sheets }
  };
  const script = new vm.Script('const CONFIG=' + JSON.stringify(config) + ';' + fs.readFileSync(CODE, 'utf8'), { filename: 'Code.gs' });

  /** Every request starts the script again, as Google does */
  const start = () => {
    const x = {
      console,
      Date,
      JSON,
      Math,
      Logger: { log() {} },
      SpreadsheetApp: {
        flush() {
          if (o.onFlush) o.onFlush(T);
        },
        openById: book
      },
      CacheService: { getScriptCache: () => cs },
      PropertiesService: { getScriptProperties: () => properties },
      LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
      Session: { getScriptTimeZone: () => 'Asia/Kolkata' },
      ContentService: { MimeType: {}, createTextOutput: t => ({ t, setMimeType: () => t }) },
      Utilities: {
        getUuid: () => Math.random() + '',
        parseDate: d => new Date(d + 'T00:00:00'),
        base64EncodeWebSafe: s => Buffer.from(s).toString('base64url'),
        base64Encode: b => Buffer.from(b).toString('base64'),
        base64Decode: s => Buffer.from(s, 'base64'),
        newBlob: d => ({
          d,
          getBytes() {
            return Buffer.from(this.d);
          },
          getDataAsString() {
            return this.d.toString();
          }
        }),
        gzip: b => ({ getBytes: () => zlib.gzipSync(b.d) }),
        ungzip: b => ({ getDataAsString: () => zlib.gunzipSync(b.d).toString() }),
        formatDate: (d, z, f) =>
          f
            .replace('yyyy', d.getFullYear())
            .replace('MM', p2(d.getMonth() + 1))
            .replace('dd', p2(d.getDate()))
            .replace('HH', p2(d.getHours()))
            .replace('mm', p2(d.getMinutes()))
            .replace('ss', p2(d.getSeconds()))
      }
    };
    if (o.context) o.context(x);
    vm.createContext(x);
    script.runInContext(x);
    return x;
  };
  const zero = () => {
    n.cells = n.calls = n.opens = 0;
    n.tabs = {};
  };
  [BOSS, ...P.map(p => p.e)].forEach(e => (props['s_' + e] = JSON.stringify({ e, t: Date.now() })));

  return {
    T,
    n,
    cs,
    props,
    meta,
    keys: () => Object.keys(cache),
    /** What a phone does: action, payload, email of the person. The answer is {ok, data} or {ok:false, error} */
    call(action, payload, email) {
      zero();
      const r = JSON.parse(start().doPost({ postData: { contents: JSON.stringify({ action, payload: payload || {}, auth: { token: email } }) } }));
      delete r.ms;
      return r;
    },
    /** One function without an answer, like the timer does */
    run(f) {
      zero();
      start()[f]();
    },
    raw: code => vm.runInContext(code, start())
  };
}

module.exports = { load, D, P, BOSS, day, ymd, assert, CODE };
