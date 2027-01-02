/**
 * ROBUST Work App — backend (Google Apps Script)
 *
 * Connects the phone app to the sheets ROBUST already runs:
 *   - Attendance   -> Robust_Attendance_Sheet  (tab "Attendance", "Employees", "Settings")
 *   - Checklist    -> Checklist Running        (tab "Master", done = row in "Consolidated")
 *   - Tasks        -> Delegation Sheet         (tab "Master", "Doer List")
 *   - FMS          -> Final_O2D                (tab "FMS", done = row in "Data", "Doer Emails")
 *
 * Sheet IDs, admin emails and links are in Config.gs.
 * Nothing here edits a formula: "done" is written to the same input tabs your scripts/forms use.
 */

// ---------------- Entry points ----------------
const APP_VERSION = '2027-01-02d';   // date + letter, always going up. Shown at the backend link and sent with every answer; the app's BACKEND_V must be the same
function doGet(e) {
  if (e && e.parameter && e.parameter.speed) return ContentService.createTextOutput(speedText_());
  QUICK_ = true;
  const stk = stockOn_() ? stockBase_() : null;
  const n = (CONFIG.REPORTS || []).filter(r => r && r.url).length;
  return ContentService.createTextOutput('ROBUST Work App API is running. Version ' + APP_VERSION + ' · reports: ' + n + ' · 5-minute timer: ' + (cache_().get('warm_at') ? 'on' : 'not seen') +
    ' · stock out: ' + (!stk ? 'not set' : stk.error ? 'cannot open its sheet' : stk.items.length + ' materials, ' + stk.admins.length + ' room emails' + (stk.errors.length ? ', ' + stk.errors.length + ' sheet problem' : '')) +
    (expOn_() ? ' · expense: ' + expState_() : '') +
    ' · office location: ' + (attSettings_().office ? 'set, ' + attSettings_().radius + ' m' : 'not set') +
    ' · notifications: ' + (props_().getProperty('push_pub') ? 'on for ' + pushPhones_() + ' phones, last answer ' + (cache_().get('push_last') || '-') : 'off (run warmUp once)'));
}

function doPost(e) {
  let res;
  const t0 = Date.now();
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    res = api(body.action, body.payload, body.auth);
  } catch (err) {
    res = { ok: false, error: 'Bad request: ' + err.message };
  }
  try { noteScan_(); } catch (e) {}
  pushSend_();                // after the save, and after the lock
  res.version = APP_VERSION;  // the app tells admin when this code is older than the app needs
  res.ms = Date.now() - t0;   // how long the sheets took (shown in the app under your profile)
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

const WRITE_ACTIONS = ['register', 'purLink', 'punch', 'tickChecklist', 'doneDelegation', 'reviseDelegation', 'addDelegation', 'fmsDone', 'custIssue', 'stockOut', 'stockIn', 'stockCancel', 'stockMaster', 'stockApprove', 'expAdd',
  'eaAdd', 'eaRevise', 'eaDoer', 'eaRemark', 'eaDone', 'eaDelete', 'eaRestore'];
const ADMIN_ACTIONS = ['dashboard', 'person', 'fmsBoard', 'purPdf', 'stockMaster', 'stockApprove'];  // the Data Studio report itself is for everyone

function api(action, payload, auth) {
  try {
    payload = payload || {};
    // Quick: answer from the shared snapshots, no waiting for a sheet. The app then asks once more in the background (live).
    QUICK_ = action === 'home' || action === 'stock' || action === 'exp' ? !!payload.quick : ['batch', 'punch', 'requestCode', 'stockCancel', 'stockMaster', 'stockApprove'].concat(BATCH_ACTIONS).indexOf(action) >= 0;
    if (action === 'requestCode') return { ok: true, data: requestCode_(payload) };
    if (action === 'verifyCode') return { ok: true, data: verifyCode_(payload) };
    const user = session_(auth);
    if (action === 'logout') { PropertiesService.getScriptProperties().deleteProperty('s_' + auth.token); return { ok: true, data: true }; }
    if (action === 'batch') return { ok: true, data: batch_(user, payload) };
    const fn = ACTIONS[action];
    if (!fn) throw new Error('Unknown action: ' + action);
    if (ADMIN_ACTIONS.indexOf(action) >= 0 && user.role !== 'admin') throw new Error('Only admin can see this');
    eaMay_(user, action); EA_ = /^ea[A-Z]/.test(action);
    if (user.isNew && action !== 'home' && action !== 'register') throw new Error('Enter your name first');
    let lock = null;
    if (WRITE_ACTIONS.indexOf(action) >= 0) { lock = LockService.getScriptLock(); lock.waitLock(25000); }
    try {
      // The phone sends the same id when it tries again after a lost reply: do not save twice
      const rid = lock && payload.rid ? 'rid_' + String(payload.rid).slice(0, 60) : '';
      if (rid && CacheService.getScriptCache().get(rid)) return { ok: true, data: /^exp/.test(action) ? exp_(user) : /^stock/.test(action) ? stock_(user) : /^ea[A-Z]/.test(action) ? eaTasks_(user) : home_(user) };
      const data = fn(user, payload);
      if (rid) CacheService.getScriptCache().put(rid, '1', 21600);
      if (lock && !/^stock/.test(action)) snapSaved_('dash');
      return { ok: true, data: data };
    } finally {
      if (lock) lock.releaseLock();
    }
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** Several saves from one phone in one go (quick taps, or work done offline). Each answers on its own. */
const EA_WRITES = ['eaAdd', 'eaRevise', 'eaDoer', 'eaRemark', 'eaDone', 'eaDelete', 'eaRestore'];
const BATCH_ACTIONS = ['tickChecklist', 'doneDelegation', 'reviseDelegation', 'addDelegation', 'fmsDone', 'custIssue', 'stockOut', 'stockIn', 'expAdd'].concat(EA_WRITES);
/** Delegation tasks: the EA gives, changes and completes them. Admin can look, give a task and delete one that admin gave. An employee sees and completes only the tasks that admin gave. */
const EA_ACTIONS = EA_WRITES.concat(['doneDelegation', 'reviseDelegation', 'addDelegation']);
function eaMay_(user, action) {
  if (user.role === 'admin' ? action === 'eaAdd' || action === 'eaDelete' : action === 'doneDelegation') return;      // doneDelegation_ and eaDelete_ check whose task it is
  if (!user.ea && (EA_ACTIONS.indexOf(action) >= 0 || (/^ea[A-Z]/.test(action) && user.role !== 'admin'))) throw new Error('Only the EA can do this');
}
function batch_(user, p) {
  if (user.isNew) throw new Error('Enter your name first');
  NO_HOME_ = true;
  const lock = LockService.getScriptLock(), results = [];
  lock.waitLock(25000);
  try {
    (p.items || []).slice(0, 50).forEach(it => {
      const q = it.payload || {}, rid = q.rid ? 'rid_' + String(q.rid).slice(0, 60) : '';
      try {
        if (BATCH_ACTIONS.indexOf(it.action) < 0) throw new Error('Unknown action: ' + it.action);
        eaMay_(user, it.action);
        if (!(rid && cache_().get(rid))) { ACTIONS[it.action](user, q); if (rid) cache_().put(rid, '1', 21600); }
        results.push({ ok: true });
      } catch (e) { results.push({ ok: false, error: e.message }); }
    });
    SpreadsheetApp.flush();
    snapSaved_('dash');
  } finally { lock.releaseLock(); }
  NO_HOME_ = false;
  return { results: results, home: home_(user) };      // after the lock, so nobody else waits for this
}

const ACTIONS = {
  home: (u, p) => { FRESH_ = !!p.fresh; return home_(u); },
  register: register_,
  punch: punch_,
  tickChecklist: tickChecklist_,
  doneDelegation: doneDelegation_,
  reviseDelegation: reviseDelegation_,
  addDelegation: addDelegation_,
  eaTasks: eaTasks_, eaWork: eaWork_, eaAdd: eaAdd_, eaRevise: eaRevise_, eaDoer: eaDoer_, eaRemark: eaRemark_, eaDone: eaDone_, eaDelete: eaDelete_, eaRestore: eaRestore_,
  fmsDone: fmsDone_,
  purItems: purItems_,
  custIssue: custIssue_,
  stock: (u, p) => { FRESH_ = !!p.fresh; return stock_(u); },
  stockFind: stockFind2_,
  exp: (u, p) => { FRESH_ = !!p.fresh; return exp_(u); },
  expAdd: expAdd_,
  person: person_,
  translate: (u, p) => hindi_((Array.isArray(p.list) ? p.list : []).slice(0, 40)),
  pushOn: pushOn_, pushOff: pushOff_, pushTest: pushTest_,
  stockOut: stockOut_,
  stockIn: (u, p) => stockOut_(u, p, 'In'),
  stockCancel: stockCancel_,
  stockMaster: stockMaster_,
  stockApprove: stockApprove_,
  fmsBoard: (u, p) => { FRESH_ = !!p.fresh; return Object.assign(fmsBoard_(), purOn_() ? { pur: purBoard_() } : {}); },
  purPdf: purPdf_, purLink: purLink_, orderPast: orderPast_,
  dashboard: (u, p) => { FRESH_ = !!p.fresh; return p.ranges ? snap_('dash', () => dashAll_(u, p.ranges)) : dashboard_(u, p); }
};

// ---------------- Small helpers ----------------
function tz_() { return Session.getScriptTimeZone() || 'Asia/Kolkata'; }
function str_(v) { return String(v === null || v === undefined ? '' : v).trim(); }
function low_(v) { return str_(v).toLowerCase(); }
function first_(v) { return low_(v).replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/)[0] || ''; }
// Script time zone = JavaScript time zone, so dates are formatted here (Utilities.formatDate is slow for thousands of rows)
function p2_(n) { return n < 10 ? '0' + n : String(n); }
function ymd_(d) { return d.getFullYear() + '-' + p2_(d.getMonth() + 1) + '-' + p2_(d.getDate()); }
function day_(v) {
  if (v instanceof Date) return ymd_(v);
  const s = str_(v); let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return s.slice(0, 10);
}
function dt_(v) { return v instanceof Date ? ymd_(v) + ' ' + p2_(v.getHours()) + ':' + p2_(v.getMinutes()) : str_(v); }
function hm_(v) { return v instanceof Date ? Utilities.formatDate(v, tz_(), 'HH:mm') : str_(v).slice(0, 5); }
function asDate_(v) {
  if (v instanceof Date) return v;
  const s = str_(v); if (!s) return null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  const x = new Date(s.replace(' ', 'T')); return isNaN(x) ? null : x;
}
function parseDay_(s) { const p = String(s).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
function today_() { return day_(new Date()); }
/** Time of an action: phone time for actions saved offline (max 72 h back), otherwise now */
function when_(p) {
  const now = new Date();
  if (!p || !p.at) return now;
  const t = new Date(p.at);
  if (isNaN(t) || t > new Date(now.getTime() + 5 * 60000) || now - t > 72 * 36e5) return now;
  return t;
}
function isAttTask_(name) { return low_(name).indexOf('attendance') === 0; }

// ---------------- Sheet access (cached per request) ----------------
const BOOKS_ = {}, TABLES_ = {};
function book_(key) {
  if (!BOOKS_[key]) {
    const id = CONFIG.SHEETS[key];
    if (!id) throw new Error('Sheet ID for "' + key + '" is missing in Config.gs');
    BOOKS_[key] = SpreadsheetApp.openById(id);
  }
  return BOOKS_[key];
}
function tab_(key, name) {
  const s = book_(key).getSheetByName(name);
  if (!s) throw new Error('Tab "' + name + '" not found in the ' + key + ' sheet');
  return s;
}
/** Reads a tab whose row 1 is the header. Returns {sheet, head, rows, c(name)} */
function table_(key, name, headerRow) {
  const k = key + '|' + name;
  if (TABLES_[k]) return TABLES_[k];
  const sheet = tab_(key, name);
  const values = sheet.getDataRange().getValues();
  const hr = (headerRow || 1) - 1;
  const head = (values[hr] || []).map(str_);
  const rows = [];
  for (let i = hr + 1; i < values.length; i++) { const r = values[i]; r._row = i + 1; rows.push(r); }
  const t = {
    sheet: sheet, head: head, rows: rows,
    c: function () { for (let i = 0; i < arguments.length; i++) { const x = head.findIndex(h => low_(h) === low_(arguments[i])); if (x >= 0) return x; } return -1; }
  };
  TABLES_[k] = t;
  return t;
}
function forget_(key, name) { delete TABLES_[key + '|' + name]; }

// ---------------- Speed: shared snapshots ----------------
// The big tabs are read once, cut down to what the app needs, and kept for a few minutes for EVERYONE.
// An action in the app changes the snapshot too, so it shows at once. "Refresh" in the app reads the sheets again.
const SNAP_SECONDS = 360;
let FRESH_ = false, NO_HOME_ = false, QUICK_ = false, EA_ = false;
const KEEP_SECONDS = 21600;            // an older picture is still kept this long, so nobody has to wait for a sheet
const SNAP_AGE = { cht: 1800, att: 60, del: 60, als: 600, sth: 120, dash: 120, attset: 600, stk: 60, stl: 20, exp: 60 };   // seconds; others SNAP_SECONDS (checklist and FMS also check for new entries every time)
function snapAge_(name) { return (SNAP_AGE[name] || SNAP_SECONDS) * 1000; }
const MEM_ = {};
function cache_() { return CacheService.getScriptCache(); }
/** True for one request at a time: the others use the picture they have instead of reading the same big tab together */
function mine_(name) { const k = 'bl_' + name; if (cache_().get(k)) return false; cache_().put(k, '1', 45); return true; }
/** Looked at this sheet for changes less than 25 s ago (by anyone)? Then no need to look again */
function looked_(name) { return !!cache_().get('lc_' + name); }
function look_(name) { cache_().put('lc_' + name, '1', 25); }
function snap_(name, build, changed) {
  const k = 'sp_' + name + '_' + today_();
  if (MEM_[k] && !changed) return MEM_[k].data;
  if (!FRESH_) {
    const c = MEM_[k] || snapGet_(k);
    if (c && ((!changed && (QUICK_ || Date.now() - c.at < snapAge_(name))) || !mine_(name))) { MEM_[k] = c; return c.data; }
  }
  const v = cache_().get('snv_' + name), at = Date.now();
  MEM_[k] = { at: at, data: build() };
  cache_().remove('bl_' + name);
  if (cache_().get('snv_' + name) === v) snapPut_(k, MEM_[k]);      // someone saved while we were reading: do not keep the older picture
  return MEM_[k].data;
}
/** Loads several snapshots with two cache reads instead of two each */
function snapPreload_(names) {
  if (FRESH_) return;
  try {
    const day = today_(), ks = names.map(n => 'sp_' + n + '_' + day), metas = cache_().getAll(ks), want = [];
    const ok = ks.map((k, i) => { const m = metas[k] && !MEM_[k] ? JSON.parse(metas[k]) : null; return m && (QUICK_ || Date.now() - m.at < snapAge_(names[i])) ? m : null; });
    ok.forEach(m => { if (m) for (let i = 0; i < m.n; i++) want.push(m.id + i); });
    const got = want.length ? cache_().getAll(want) : {};
    ok.forEach((m, j) => { if (!m) return; const d = snapRead_(m, got); if (d) MEM_[ks[j]] = d; });
  } catch (e) {}
}
function snapRead_(m, got) {
  let b = '';
  for (let i = 0; i < m.n; i++) { if (!got[m.id + i]) return null; b += got[m.id + i]; }
  return { at: m.at, data: JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(b), 'application/x-gzip')).getDataAsString('UTF-8')) };
}
function snapGet_(k) {
  try {
    const m = JSON.parse(cache_().get(k) || 'null'); if (!m) return null;
    const keys = []; for (let i = 0; i < m.n; i++) keys.push(m.id + i);
    return snapRead_(m, cache_().getAll(keys));
  } catch (e) { return null; }
}
function snapPut_(k, x) {
  try {
    const b = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(x.data), 'application/json')).getBytes());
    const id = k + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '_', o = {}; let n = 0;
    for (let i = 0; i < b.length; i += 90000) o[id + (n++)] = b.slice(i, i + 90000);
    cache_().putAll(o, KEEP_SECONDS);
    cache_().put(k, JSON.stringify({ at: x.at, n: n, id: id }), KEEP_SECONDS - 60);
  } catch (e) {}
}
/** After a save: keep the changed snapshot for everyone (keep=true), or read that sheet again next time */
function snapSaved_(name, keep) {
  const k = 'sp_' + name + '_' + today_();
  cache_().put('snv_' + name, Utilities.getUuid(), 21600);
  cache_().remove('lc_' + name);
  if (keep && MEM_[k]) snapPut_(k, MEM_[k]);
  else { cache_().remove(k); if (!keep) delete MEM_[k]; }
}
/** Optional: add a time trigger for this (every 5 minutes) so the data is always ready before someone opens the app */
function warmUp() {
  TIMER_ = true; try { chkMaster_(); } catch (e) { Logger.log('Checklist: ' + e.message); }      // also at night, so the first person in the morning does not wait
  const h = new Date().getHours(); if (h < 7 || h > 21) return;
  cache_().put('warm_at', String(Date.now()), 1200);
  FRESH_ = true;
  directory_(); chkSnap_(); fmsSnap_(); purOpen_(); delOpen_(); attSettings_(); attToday_();
  if (stockOn_()) { stockBase_(); stockLog_(); }
  try { pushKeys_(); noteScan_(); noteDay_(); noteAtt_(); pushSend_(); } catch (e) { Logger.log('Notifications: ' + e.message); }
  snap_('dash', () => dashAll_(null, dashRanges_()));
}
/** Backend link + ?speed=1 : how long each sheet takes, in seconds. Only times, no data. At most once a minute. */
function speedText_() {
  const old = cache_().get('speed_v1'); if (old) return old;
  cache_().put('speed_v1', 'Measuring now. Open this again in one minute.', 60);
  const out = ['Version ' + APP_VERSION], step = (n, f) => { const t = Date.now(); let e = ''; try { f(); } catch (x) { e = ' (error)'; } out.push(n + ': ' + ((Date.now() - t) / 1000).toFixed(1) + ' s' + e); };
  const names = ['att', 'attset', 'chk', 'del', 'fms'], day = today_();
  const have = cache_().getAll(names.map(n => 'sp_' + n + '_' + day));
  out.push('Ready pictures: ' + (names.filter(n => have['sp_' + n + '_' + day]).join(', ') || 'none'));
  QUICK_ = true;
  step('Quick answer (what a phone waits for)', () => { directory_(); snapPreload_(names); chkSnap_(); fmsSnap_(); delOpen_(); attSettings_(); attToday_(); });
  QUICK_ = false;
  step('Look for new checklist ticks', () => tab_('checklist', 'Consolidated').getLastRow());
  step('Look for new FMS steps', () => tab_('o2d', 'Data').getLastRow());
  FRESH_ = true; Object.keys(MEM_).forEach(k => delete MEM_[k]); CHK_LIVE_ = null; CHT_ = null; FMS_LIVE_ = null; PUR_LIVE_ = null; DIR_ = null;
  step('Read people', directory_); step('Read the big checklist tab (only the timer does this)', () => { CHM_ = null; chkMaster_(true); }); step('Read checklist ticks', chkTicks_); step('Read checklist', chkSnap_); step('Read FMS', fmsSnap_); if (purOn_()) step('Read Purchase FMS', purSnap_); step('Read delegation', delOpen_); step('Read attendance', attToday_);
  if (stockOn_()) { step('Read materials', stockBase_); step('Read stock out list', stockLog_); }
  step('Read admin scores', () => snap_('dash', () => dashAll_(null, dashRanges_())));
  const t = out.join('\n'); cache_().put('speed_v1', t, 60); return t;
}
/** Run from the editor to see how long each sheet takes (View > Logs) */
function testSpeed() {
  FRESH_ = true;
  [['People', () => masterPeople_()], ['Checklist', chkSnap_], ['Attendance', attToday_], ['Delegation', delOpen_], ['FMS', fmsSnap_], ['Admin dashboard, all periods', () => dashAll_(null, dashRanges_())]].forEach(x => {
    const t = Date.now(); x[1](); Logger.log(x[0] + ': ' + (Date.now() - t) / 1000 + ' s');
  });
}

// ---------------- People directory (email -> person) ----------------
let DIR_ = null;
const DIR_CACHE_ = 'dir_v3';
/**
 * One person with two emails: tab "Same Person" of the Stock Out sheet (Name, Main Email, Other Email).
 * Every email read from a sheet, or used to log in, is changed to the main one, so all work shows in both logins.
 * An admin email is never joined to another one this way.
 */
let ALIAS_ = null;
function main_(email) {
  const e = low_(email); if (!e || !stockOn_()) return e;
  if (!ALIAS_) ALIAS_ = snap_('als', () => {
    const o = {}, adm = (CONFIG.ADMIN_EMAILS || []).map(low_);
    try {
      const sh = book_('stock').getSheetByName('Same Person'); if (!sh) return o;
      sh.getDataRange().getValues().slice(1).forEach(r => {
        const a = low_(r[1]), b = low_(r[2]);
        if (a.indexOf('@') > 0 && b.indexOf('@') > 0 && a !== b && adm.indexOf(a) < 0 && adm.indexOf(b) < 0) o[b] = a;
      });
    } catch (x) {}
    return o;
  });
  return Object.prototype.hasOwnProperty.call(ALIAS_, e) ? ALIAS_[e] : e;
}
function directory_() {
  if (DIR_) return DIR_;
  // Speed: who-is-who is read again every 10 minutes, by a background request; a quick answer uses the list it has (max 1 hour old)
  if (!FRESH_) try {
    const c = JSON.parse(cache_().get(DIR_CACHE_) || 'null');
    if (c && (QUICK_ || Date.now() - c.at < 600000 || !mine_('dir'))) { DIR_ = c.d; return DIR_; }
  } catch (e) {}
  const dir = {};
  const put = (email, data) => {
    const e = main_(email); if (!e || e.indexOf('@') < 0) return;
    const p = dir[e] || (dir[e] = { email: e });
    Object.keys(data).forEach(k => { if (data[k] && !p[k]) p[k] = data[k]; });
  };
  // Attendance employees (needs an "Email" column)
  const emp = table_('attendance', 'Employees');
  const eId = emp.c('Employee ID'), eName = emp.c('Name'), eAct = emp.c('Active'), eMail = emp.c('Email', 'Email ID', 'Email Address');
  const attList = [];
  emp.rows.forEach(r => {
    if (eId < 0 || !str_(r[eId])) return;
    const active = eAct < 0 || ['n', 'no', 'false', 'inactive'].indexOf(low_(r[eAct])) < 0;
    const rec = { id: str_(r[eId]), name: str_(r[eName]), active: active };
    attList.push(rec);
    if (active && eMail >= 0) put(r[eMail], { name: rec.name, attId: rec.id, attName: rec.name, sheet: 1 });
  });
  // Checklist doers
  const cd = table_('checklist', 'Doer List');
  const cdN = cd.c('Name'), cdD = cd.c('Department'), cdE = cd.c('Email Address', 'Email');
  cd.rows.forEach(r => put(r[cdE], { name: str_(r[cdN]), dept: str_(r[cdD]), chkName: str_(r[cdN]), sheet: 1 }));
  // Everyone who has a task in the checklist Master (same emails the Data Studio report uses),
  // even if they are missing from the Doer List
  masterPeople_().forEach(x => put(x[0], { name: x[1], dept: x[2], chkName: x[1], sheet: 1 }));
  // FMS doers
  const fd = table_('o2d', 'Doer Emails');
  fd.rows.forEach(r => put(r[fd.c('Doer Email')], { name: str_(r[fd.c('Doer Name')]), sheet: 1 }));
  // Delegation doers
  const dd = table_('delegation', 'Doer List');
  const ddN = dd.c('Name'), ddE = dd.c('Email');
  const delNames = dd.rows.map(r => String(r[ddN] || '')).filter(n => str_(n));
  dd.rows.forEach(r => put(r[ddE], { delName: String(r[ddN] || ''), sheet: 1 }));
  // Admins
  (CONFIG.ADMIN_EMAILS || []).forEach(e => put(e, { name: 'Admin', sheet: 1 }));
  // People who joined from the app with a new email (tab "App Users", made by the app).
  // MIS can write "Blocked" in its Status column to stop someone using the app.
  const blocked = {};
  const au = appUsersTab_(false);
  if (au) au.getDataRange().getValues().slice(1).forEach(r => {
    const e = low_(r[0]); if (!e) return;
    if (low_(r[4]) === 'blocked') { blocked[e] = true; return; }
    put(e, { name: str_(r[1]), dept: str_(r[2]), appUser: 1 });
  });
  // Fill missing links by first name (e.g. "Preeti Mam" -> "Preeti ")
  Object.keys(dir).forEach(e => {
    const p = dir[e];
    const fn = first_(p.attName || p.chkName || p.name);
    if (!p.delName && fn && p.sheet) { const m = delNames.filter(n => first_(n) === fn); if (m.length === 1) p.delName = m[0]; }
    p.role = (CONFIG.ADMIN_EMAILS || []).map(low_).indexOf(e) >= 0 ? 'admin' : 'staff';
    p.dept = p.dept || 'Team ROBUST';
  });
  DIR_ = { byEmail: dir, attList: attList, delNames: delNames, blocked: blocked };
  try { cache_().put(DIR_CACHE_, JSON.stringify({ at: Date.now(), d: DIR_ }), 3600); cache_().remove('bl_dir'); } catch (e) {}
  return DIR_;
}
/** [email, name, department] of everyone in the checklist Master. The tab is long, so this is kept for 6 hours. */
function masterPeople_() { return chkMaster_().people; }
function profile_(email) {
  const p = directory_().byEmail[main_(email)];
  if (!p) return null;
  return { email: p.email, name: p.attName || p.chkName || p.name || p.email.split('@')[0], dept: p.dept, role: p.role, ea: (CONFIG.EA_EMAILS || []).some(x => main_(x) === p.email), attId: p.attId || '', delName: p.delName || '',
    inSheets: !!p.sheet, appUser: !!p.appUser, chkName: str_(p.chkName) };
}
/** A new email that is not in any ROBUST sheet yet: can log in, then gives a name */
function newUsersOk_(email) {
  if (CONFIG.NEW_USERS === false) return false;
  const doms = (CONFIG.NEW_USER_DOMAINS || []).map(d => low_(d).replace(/^@/, ''));
  return !doms.length || doms.indexOf(low_(email).split('@')[1]) >= 0;
}
function newUser_(email) {
  return { email: low_(email), name: '', dept: '', role: 'staff', attId: '', delName: '', inSheets: false, appUser: false, isNew: true };
}
function isBlocked_(email) { return !!directory_().blocked[low_(email)] || !!directory_().blocked[main_(email)]; }
function appUsersTab_(create) {
  const b = book_(CONFIG.APP_USERS_SHEET || 'checklist');
  let s = b.getSheetByName('App Users');
  if (!s && create) {
    s = b.insertSheet('App Users');
    s.getRange(1, 1, 1, 5).setValues([['Email', 'Name', 'Department', 'Joined On', 'Status']]).setFontWeight('bold');
    s.setFrozenRows(1);
  }
  return s;
}
/** New person gives their name (an app-only person can also fix it later) */
function register_(u, p) {
  const name = str_(p.name).replace(/\s+/g, ' ').slice(0, 60), dept = str_(p.dept).slice(0, 60);
  if (name.length < 2) throw new Error('Enter your full name');
  if (u.inSheets) throw new Error('Your name comes from the ROBUST sheets. Ask MIS to change it.');
  const s = appUsersTab_(true);
  const v = s.getDataRange().getValues();
  const i = v.findIndex((r, k) => k > 0 && low_(r[0]) === u.email);
  if (i > 0) s.getRange(i + 1, 2, 1, 2).setValues([[name, dept]]);
  else s.appendRow([u.email, name, dept, new Date(), 'Active']);
  DIR_ = null; cache_().remove(DIR_CACHE_);
  return home_(profile_(u.email) || newUser_(u.email));
}

// ---------------- Login: email + one-time code ----------------
function requestCode_(p) {
  const email = low_(p.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Enter a valid email');
  if (isBlocked_(email)) throw new Error('This email is blocked from the app. Ask MIS.');
  let prof = profile_(email);
  if (!prof) { DIR_ = null; cache_().remove(DIR_CACHE_); prof = profile_(email); }     // maybe just added to the sheets: look again
  if (!prof && !newUsersOk_(email)) throw new Error(CONFIG.NEW_USERS === false
    ? 'This email is not in the ROBUST sheets. Ask MIS to add it.'
    : 'Use your company email (' + (CONFIG.NEW_USER_DOMAINS || []).join(', ') + ')');
  if (CONFIG.LOGIN_OTP === false) return { token: newSession_(email) };
  const cache = CacheService.getScriptCache();
  const sent = Number(cache.get('otpn_' + email) || 0);
  if (sent >= 5) throw new Error('Too many codes requested. Try again in an hour.');
  const code = String(Math.floor(100000 + Math.random() * 900000));
  cache.put('otp_' + email, code, 600);
  cache.put('otpt_' + email, '0', 600);
  cache.put('otpn_' + email, String(sent + 1), 3600);
  MailApp.sendEmail({
    to: email,
    subject: (CONFIG.APP_NAME || 'ROBUST') + ' app login code: ' + code,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:15px">Hi ' + (prof ? prof.name : 'there') + ',<br><br>Your login code for the ' +
      (CONFIG.APP_NAME || 'ROBUST') + ' Work App is<br><div style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:14px 0">' + code +
      '</div>It works for 10 minutes. If you did not ask for it, ignore this email.</div>',
    name: (CONFIG.APP_NAME || 'ROBUST') + ' Work App'
  });
  return { sent: true, name: prof ? prof.name : '', isNew: !prof };
}
function verifyCode_(p) {
  const email = low_(p.email), code = str_(p.code);
  const cache = CacheService.getScriptCache();
  const tries = Number(cache.get('otpt_' + email) || 0);
  const real = cache.get('otp_' + email);
  if (!real) throw new Error('Code expired. Ask for a new code.');
  if (tries >= 5) throw new Error('Too many wrong tries. Ask for a new code.');
  if (code !== real) { cache.put('otpt_' + email, String(tries + 1), 600); throw new Error('Wrong code. Check the latest email.'); }
  cache.remove('otp_' + email);
  return { token: newSession_(email) };
}
function newSession_(email) {
  const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('s_' + token, JSON.stringify({ e: low_(email), t: Date.now() }));
  return token;
}
function session_(auth) {
  if (!auth || !auth.token) throw new Error('LOGIN: Please log in');
  const raw = PropertiesService.getScriptProperties().getProperty('s_' + auth.token);
  if (!raw) throw new Error('LOGIN: Please log in again');
  const s = JSON.parse(raw);
  if (Date.now() - s.t > (CONFIG.SESSION_DAYS || 180) * 864e5) throw new Error('LOGIN: Session expired. Please log in again');
  if (isBlocked_(s.e)) throw new Error('LOGIN: This email is blocked from the app. Ask MIS.');
  const prof = profile_(s.e);
  if (prof) return prof;
  if (newUsersOk_(s.e)) return newUser_(s.e);
  throw new Error('LOGIN: Your email was removed from the sheets');
}

/** Run after changing the sheets by hand if the app must show it at once (else it shows within 6 to 10 minutes) */
function clearCaches_() { try { cache_().removeAll([DIR_CACHE_, 'sp_chm']); } catch (e) {} }
function clearAppCache() { clearCaches_(); ['chk', 'cht', 'att', 'attset', 'del', 'fms', 'dash', 'stk', 'stl'].forEach(n => snapSaved_(n)); Logger.log('App cache cleared'); }

// ---------------- Home ----------------
/** The new-order form: only for the emails in the list and admin (no list = everyone) */
function orderForm_(u, url, by) { return url && (u.role === 'admin' || !by || !by.length || by.some(e => main_(e) === u.email)) ? url : ''; }
function home_(u) {
  if (NO_HOME_ || EA_) return null;                                  // inside a batch: the screen data is made once at the end
  snapPreload_(['att', 'attset', 'chk', 'del', 'fms', 'stk', 'stl'].concat(purOn_() ? ['pur'] : [], QUICK_ ? [] : ['cht']));
  const now = new Date();
  // {email} / {name} in a report link = this person's email / checklist name (pre-sets the report's filter)
  const fill = x => String(x || '').replace(/\{email\}/g, encodeURIComponent(u.email)).replace(/\{name\}/g, encodeURIComponent(u.chkName || u.name));
  const mine = x => x && x.url && (u.role === 'admin' || (!x.admin && (!x.only || x.only.some(e => main_(e) === u.email))));     // only: [emails] = just these people (and admin)
  // Admins see the whole report: the person filter (?params=...) is taken off their link, or adminUrl is used
  const full = x => x.adminUrl || String(x.url).replace(/[?&]params=[^&#]*/, '').replace(/[?&]$/, '');
  const reports = (CONFIG.REPORTS || []).filter(mine).sort((a, b) => u.role === 'admin' ? 0 : (b.only ? 1 : 0) - (a.only ? 1 : 0)).map(x => ({ name: x.name, url: u.role === 'admin' ? full(x) : fill(x.url) }));
  if (!reports.length && CONFIG.REPORT_URL) reports.push({ name: 'My report', url: fill(CONFIG.REPORT_URL) });
  const links = (CONFIG.LINKS || []).filter(mine).map(x => ({ name: x.name, url: fill(x.url) }));
  // The company's own attendance page: a different one for admin and staff (empty = no button)
  const pages = CONFIG.ATTENDANCE_PAGES || {}, attUrl = str_(u.role === 'admin' ? pages.admin : pages.staff);
  const cfg = { attendanceUrl: attUrl, reports: reports, links: links, reportUrl: reports.length ? reports[0].url : '', selfie: CONFIG.ATTENDANCE_SELFIE === true, orderFormUrl: orderForm_(u, CONFIG.ORDER_FORM_URL, CONFIG.ORDER_FORM_BY), stepFields: stepFields_(), past: 1, ...(purOn_() ? { pur: 1, ...(stockOn_() ? { purStk: 1 } : {}), purFields: PUR_FIELDS_, purFormUrl: orderForm_(u, CONFIG.PURCHASE_FORM_URL, CONFIG.PURCHASE_FORM_BY) } : {}), ci: 1, pushKey: props_().getProperty('push_pub') || '' };
  // New email: ask the name first
  if (u.isNew) return { user: u, today: today_(), config: cfg, attendance: { linked: false }, checklist: [], delegations: [], fms: [], people: [] };
  return {
    user: u, quick: QUICK_,
    today: today_(),
    config: cfg,
    attendance: attendanceFor_(u, now),
    checklist: checklistFor_(u, now),
    week: weekFor_(u),
    delegations: delegationsFor_(u),
    fms: allPending_().filter(x => low_(x.doerEmail) === u.email),
    stock: stockInfo_(u),
    ...(expRole_(u) ? { expense: { edit: expRole_(u) === 'edit' } } : {}),
    notes: notes_(u.email),
    people: directory_().delNames.map(n => str_(n)).filter(String)
  };
}

// ---------------- Attendance ----------------
function attSettings_() { const s = snap_('attset', attSettingsRead_); return s.office === undefined ? snap_('attset', attSettingsRead_, true) : s; }
function attSettingsRead_() {
  const t = tab_('attendance', 'Settings').getDataRange().getValues();
  const s = {}; t.forEach(r => s[str_(r[0])] = r[1]);
  return { lateAfter: hm_(s.LateAfter) || '10:30', autoOut: hm_(s.AutoCheckoutTime) || '20:00', folder: str_(s.PhotoFolderID),
    office: latLng_(s.OfficeLocation), radius: Number(s.OfficeRadius) > 0 ? Number(s.OfficeRadius) : 150 };
}
/** "12.3456, 65.4321" -> [lat, lng]; anything else -> null (then the place is not checked) */
function latLng_(x) {
  const m = str_(x).match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  return m && Math.abs(m[1]) <= 90 && Math.abs(m[2]) <= 180 ? [Number(m[1]), Number(m[2])] : null;
}
/** Metres from the office (Settings tab: OfficeLocation), or null when it cannot be known */
function officeFar_(lat, lng) {
  const o = attSettings_().office; if (!o || str_(lat) === '' || str_(lng) === '' || !isFinite(lat) || !isFinite(lng)) return null;
  const r = Math.PI / 180, a = Math.pow(Math.sin((lat - o[0]) * r / 2), 2) + Math.cos(o[0] * r) * Math.cos(lat * r) * Math.pow(Math.sin((lng - o[1]) * r / 2), 2);
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
}
/** Inside OfficeRadius? GPS is never exact, so its own error (at most 100 m) is allowed on top */
function atOffice_(lat, lng, acc) {
  const d = officeFar_(lat, lng);
  return d === null || d - Math.min(100, Math.max(0, Number(acc) || 0)) <= attSettings_().radius;
}
const isSunday_ = key => new Date(key + 'T12:00:00Z').getUTCDay() === 0;   // key = yyyy-MM-dd
/** Does this check IN count as a day in office? Not on Sunday (weekly off), not from outside the office */
function dayCounts_(key, r, at) { return !isSunday_(key) && atOffice_(r[at.c('Latitude')], r[at.c('Longitude')], r[at.c('Accuracy')]); }
/** Today's punches. New ones are always at the bottom, so only the last rows are read. */
function attToday_() {
  return snap_('att', () => {
    const sh = tab_('attendance', 'Attendance'), last = sh.getLastRow(), w = sh.getLastColumn();
    if (last < 2) return [];
    const head = sh.getRange(1, 1, 1, w).getValues()[0].map(str_), from = Math.max(2, last - 399);
    const c = n => head.findIndex(h => low_(h) === low_(n)), key = today_();
    const cD = c('Date'), cT = c('Time'), cId = c('Employee ID'), cN = c('Name'), cTy = c('Type'), cS = c('Selfie link'), cM = c('Map link'), cTs = c('Timestamp');
    return sh.getRange(from, 1, last - from + 1, w).getValues().filter(r => day_(r[cD] || r[cTs]) === key).map(r => {
      const ts = asDate_(r[cTs]);
      return { id: str_(r[cId]), name: str_(r[cN]), type: str_(r[cTy]).toUpperCase(),
        time: r[cT] instanceof Date ? Utilities.formatDate(r[cT], tz_(), 'HH:mm') : str_(r[cT]).slice(0, 5) || hm_(r[cTs]),
        ts: ts ? ts.getTime() : null, selfie: str_(r[cS]), map: str_(r[cM]) };
    }).sort((a, b) => (a.ts || 0) - (b.ts || 0));
  });
}
function summarise_(entries, lateAfter) {
  let state = 'out', mins = 0, lastIn = null, auto = false;
  entries.forEach(e => {
    if (e.type === 'IN') { if (state !== 'in') { state = 'in'; lastIn = e.ts; } }
    else { if (e.type.indexOf('AUTO') >= 0) auto = true; if (state === 'in' && lastIn && e.ts) mins += (e.ts - lastIn) / 60000; state = 'out'; }
  });
  if (state === 'in' && lastIn) mins += (new Date() - lastIn) / 60000;
  const ins = entries.filter(e => e.type === 'IN'), outs = entries.filter(e => e.type !== 'IN');
  const firstIn = ins.length ? ins[0].time : '';
  return {
    state: state, firstIn: firstIn, lastOut: outs.length ? outs[outs.length - 1].time : '',
    hours: Math.round(mins / 60 * 10) / 10, late: !!firstIn && firstIn > lateAfter, auto: auto,
    selfieIn: ins.length ? ins[0].selfie : '', mapIn: ins.length ? ins[0].map : '',
    entries: entries.map(e => ({ type: e.type, time: e.time }))
  };
}
function attendanceFor_(u, now) {
  if (!u.attId) return { linked: false };
  const sm = summarise_(attToday_().filter(e => same_(e.id, u.attId)), attSettings_().lateAfter);
  delete sm.late; // staff see no late message (as per the attendance brief)
  sm.linked = true;
  return sm;
}
function same_(a, b) { return low_(a) === low_(b); }
function punch_(u, p) {
  if (!u.attId) throw new Error('Your email is not linked to an attendance ID. Ask MIS to add your email in the Employees tab.');
  if (p.lat === undefined || p.lat === null || p.lat === '') throw new Error('Turn on location to mark attendance');
  if (CONFIG.ATTENDANCE_SELFIE === true && !p.photo) throw new Error('Take a selfie to mark attendance');
  const now = new Date(); // server time only
  const key = day_(now);
  snapSaved_('att');                                         // a punch always checks the sheet itself first
  const sm = summarise_(attToday_().filter(e => same_(e.id, u.attId)), '99:99');
  const type = sm.state === 'in' ? 'OUT' : 'IN';
  if (p.type && p.type !== type) throw new Error('You are already checked ' + (type === 'IN' ? 'out' : 'in') + '. Refresh and try again.');
  const set = attSettings_();
  if (type === 'IN' && !atOffice_(p.lat, p.lng, p.acc)) {
    const d = officeFar_(p.lat, p.lng);
    throw new Error('You are ' + (d < 1000 ? Math.round(d / 10) * 10 + ' m' : (d / 1000).toFixed(1) + ' km') + ' from the office. Check IN works only at the office.');
  }
  // Selfie (only when ATTENDANCE_SELFIE is on) -> the same Drive folder the attendance system uses
  let link = '';
  if (p.photo) {
    const name = u.attId + '_' + type + '_' + Utilities.formatDate(now, tz_(), 'yyyyMMdd_HHmmss') + '.jpg';
    const blob = Utilities.newBlob(Utilities.base64Decode(String(p.photo).replace(/^data:image\/\w+;base64,/, '')), 'image/jpeg', name);
    const folder = set.folder ? DriveApp.getFolderById(set.folder) : DriveApp.getRootFolder();
    link = folder.createFile(blob).getUrl();
  }
  const lat = Number(p.lat), lng = Number(p.lng);
  const sh = tab_('attendance', 'Attendance');
  const r = sh.getLastRow() + 1;
  sh.getRange(r, 2, 1, 2).setNumberFormat('@');
  sh.getRange(r, 1, 1, 11).setValues([[
    now, key, Utilities.formatDate(now, tz_(), 'HH:mm:ss'), u.attId, attName_(u), type,
    lat, lng, Math.round(Number(p.acc) || 0), link, 'https://www.google.com/maps?q=' + lat + ',' + lng
  ]]);
  attToday_().push({ id: str_(u.attId), name: attName_(u), type: type, time: p2_(now.getHours()) + ':' + p2_(now.getMinutes()), ts: now.getTime(),
    selfie: link, map: 'https://www.google.com/maps?q=' + lat + ',' + lng });
  snapSaved_('att', true);
  if (CONFIG.ATTENDANCE_TICKS_CHECKLIST) tickAttendanceTask_(u, type, now);
  return home_(u);
}
function attName_(u) {
  const rec = directory_().attList.find(a => same_(a.id, u.attId));
  return rec ? rec.name : u.name;
}
/** IN ticks today's "Attendance - LOG IN"; OUT ticks "LOG OUT" only near its planned time (not lunch breaks) */
function tickAttendanceTask_(u, type, now) {
  const want = low_(type === 'IN' ? CONFIG.ATTENDANCE_TASK_IN : CONFIG.ATTENDANCE_TASK_OUT);
  const key = day_(now);
  const x = chkSnap_().find(r => low_(r.t) === want && r.e === u.email && r.d === key && !r.a);
  if (!x) return;
  if (type === 'OUT') { const pl = asDate_(x.p); if (pl && now < new Date(pl.getTime() - 60 * 60000)) return; }
  markChecklist_(x.id, now);
}

// ---------------- Checklist (Checklist Running) ----------------
function chkHead_() {
  if (TABLES_._chk) return TABLES_._chk;
  const sh = tab_('checklist', 'Master'), w = sh.getLastColumn();
  const head = sh.getRange(1, 1, 1, w).getValues()[0].map(low_), c = n => head.indexOf(low_(n));
  TABLES_._chk = { sheet: sh, width: w, last: sh.getLastRow(), c: { name: c('Name'), acc: c('Email of Person Accountable'), dept: c('Department'), id: c('Task ID'),
    freq: c('Freq'), task: c('Task'), planned: c('Planned'), actual: c('Actual'), status: c('Status'), email: c('Email') } };
  return TABLES_._chk;
}
function chkEmail_(c, r) { return main_((c.email >= 0 && r[c.email]) || r[c.acc]); }
/** The big Master tab (over 11,000 rows with formulas) takes 20 to 40 seconds to read. So only the 5-minute timer reads it: every 25 minutes,
 *  or at once when rows were added or deleted. Everybody else uses this copy. "Actual" is not taken from it: it comes from the ticks (chkTicks_).
 *  rows = [email, name, task id, freq, task, planned (ms), planned day] */
let CHM_ = null, TIMER_ = false, CHT_ = null;
const CHK_C_ = { email: 0, name: 1, id: 2, freq: 3, task: 4, planned: 5, actual: 6 };
function chkFrom_() { const R = dashRanges_(), d = new Date(); d.setDate(d.getDate() - 6); return [day_(new Date(Date.now() - (CONFIG.CHECKLIST_PENDING_DAYS || 365) * 864e5)), day_(d)].concat(Object.keys(R).map(k => R[k].from)).sort()[0]; }
function chkRead_(from, to) {
  const m = chkHead_(), c = m.c, n = m.last - 1, rows = [], people = [], seen = {}, mail = {}, used = Object.keys(c).map(k => c[k]);
  const v = n < 1 ? [] : m.sheet.getRange(2, 1, n, Math.max.apply(null, used) + 1).getValues(), nm = r => c.name < 0 ? '' : str_(r[c.name]);
  v.forEach(r => {
    const e = chkEmail_(c, r); if (!e) return;
    if (nm(r) && !mail[low_(nm(r))]) mail[low_(nm(r))] = e;
    if (!seen[e]) { seen[e] = 1; people.push([e, nm(r), c.dept < 0 ? '' : str_(r[c.dept])]); }
  });
  v.forEach(r => {
    const p = asDate_(r[c.planned]), d = p ? day_(p) : ''; if (!d || d < from || d > to) return;
    rows.push([chkEmail_(c, r) || mail[low_(nm(r))] || '', nm(r), str_(r[c.id]), str_(r[c.freq]), str_(r[c.task]), p.getTime(), d]);      // a row without email: the email this name has in other rows
  });
  return { last: m.last, from: from, to: to, rows: rows, people: people };
}
function chkMaster_(force) {
  if (CHM_ && !force) return CHM_;
  const k = 'sp_chm', from = chkFrom_(), end = weekSpan_().end, h = new Date().getHours(), c = force ? null : snapGet_(k), age = c ? (Date.now() - c.at) / 1000 : 0;
  if (c && c.data.from <= from && c.data.to >= end) {
    const fine = TIMER_ ? age < (h < 7 || h > 21 ? 15000 : 1500) && chkHead_().last === c.data.last : age < 14400;
    if (fine || (!TIMER_ && !mine_('chm'))) return CHM_ = c.data;
  }
  const at = Date.now(), t = new Date(); t.setDate(t.getDate() + 28);
  CHM_ = chkRead_(from, day_(t)); snapPut_(k, { at: at, data: CHM_ }); cache_().remove('bl_chm');
  return CHM_;
}
/** Every tick: rows in "Consolidated" (from this app or the Data Studio links). m = {task id: time}. Read again only when the number of rows changed. */
function chkTicks_() {
  if (CHT_) return CHT_;
  let con = null, n = 0;
  const count = () => { con = tab_('checklist', 'Consolidated'); n = con.getLastRow(); };
  const build = () => {
    if (!con) count();
    const o = {}; if (n) con.getRange(1, 1, n, 2).getValues().forEach(r => { const id = str_(r[0]); if (id && o[id] === undefined && str_(r[1])) o[id] = r[1] instanceof Date ? r[1].getTime() : str_(r[1]); });
    return { last: n, m: o };
  };
  let s = snap_('cht', build);
  if (!con && !QUICK_ && (FRESH_ || !looked_('chk'))) {
    count();
    if (n !== s.last) s = snap_('cht', build, true);
    look_('chk');
  }
  return CHT_ = s;
}
/** Checklist rows planned from..to, each with its planned time and its tick. Columns: CHK_C_ */
function chkRows_(from, to) {
  const c = chkMaster_(), M = c.from <= from && c.to >= to ? c : chkRead_(from, to), T = chkTicks_().m;
  return M.rows.filter(r => r[6] >= from && r[6] <= to).map(r => { const a = T[r[2]]; return [r[0], r[1], r[2], r[3], r[4], new Date(r[5]), a === undefined ? '' : typeof a === 'number' ? new Date(a) : a]; });
}
/** Everyone's tasks for today + unfinished ones of the last days.
 *  Made from the copy of Master and the ticks, so no phone waits for the big Master tab. */
let CHK_LIVE_ = null, CHK_WEEK_ = [];
/** Planned time. Weekly work has only a date (00:00): then it is due by the end of that day, not at midnight */
function chkPlan_(v) { const s = dt_(v); return s.slice(10) === ' 00:00' ? s.slice(0, 10) : s; }
/** Monday and Sunday of this week, and how far ahead weekly work is read */
function weekSpan_() { const n = new Date(), k = -((n.getDay() + 6) % 7), f = i => ymd_(new Date(n.getFullYear(), n.getMonth(), n.getDate() + i)); return { mon: f(k), sun: f(k + 6), end: f(k + 13) }; }
function chkSnap_() {
  if (CHK_LIVE_) return CHK_LIVE_;
  const build = () => {
    const key = today_(), from = day_(new Date(Date.now() - (CONFIG.CHECKLIST_PENDING_DAYS || 365) * 864e5)), c = CHK_C_, n = chkTicks_().last;
    const w = weekSpan_(), all = chkRows_(from, w.end).map(r => ({ e: r[c.email], id: r[c.id], t: r[c.task], f: freqName_(r[c.freq]), p: chkPlan_(r[c.planned]), d: day_(r[c.planned]),
      a: str_(r[c.actual]) ? hm_(r[c.actual]) || '-' : '', b: str_(r[c.actual]) ? dt_(r[c.actual]) : '' }));
    return { last: n, rows: all.filter(x => x.d <= key && (x.d === key || !x.a || x.b.slice(0, 10) === key)),
      week: all.filter(x => x.d >= w.mon && x.f && x.f !== 'Daily') };                  // weekly, monthly... work of this week and the next
  };
  let s = snap_('chk', build);
  if (!QUICK_ && s.last !== chkTicks_().last) s = snap_('chk', build, true);              // new ticks, or rows were deleted
  CHK_LIVE_ = s.rows; CHK_WEEK_ = s.week || [];
  return CHK_LIVE_;
}
/** Weekly (monthly...) work of this week and its next dates: a person's own; admin sees everybody's */
function weekFor_(u) {
  chkSnap_(); const adm = u.role === 'admin', D = adm ? directory_().byEmail : null;
  return CHK_WEEK_.filter(x => adm || x.e === u.email).sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0).slice(0, 80).map(x => {
    const o = { id: x.id, t: x.t, f: x.f, d: x.d, done: !!x.a }; if (adm) { const p = D[x.e]; o.n = p ? (p.attName || p.chkName || p.name) : x.e; } return o; });
}
function checklistFor_(u, now) {
  const key = day_(now), hideAtt = !!CONFIG.ATTENDANCE_TICKS_CHECKLIST && !!u.attId, out = [];
  chkSnap_().forEach(x => {
    if (x.e !== u.email) return;
    // Attendance tasks are ticked by the Check IN / OUT button: show today's, marked "auto"; skip older ones
    const auto = hideAtt && isAttTask_(x.t), done = !!x.a;
    if (x.d < key && (auto || (done && str_(x.b).slice(0, 10) !== key))) return;      // an old task done today stays till the day ends
    out.push({ id: x.id, task: x.t, freq: x.f, planned: x.p, day: x.d, done: done, doneAt: x.a === '-' ? '' : x.a, doneOn: x.b || '', overdue: !done && x.d < key, auto: auto });
  });
  return out.sort((a, b) => (a.done - b.done) || (a.planned < b.planned ? -1 : 1));
}
function freqName_(f) { return ({ D: 'Daily', W: 'Weekly', M: 'Monthly', F: 'Fortnightly', Q: 'Quarterly', Y: 'Yearly' })[str_(f).toUpperCase()] || str_(f); }
/** The row of one task in Master, found by its Task ID (rows can move when the sheet is sorted) */
function chkFind_(taskId) {
  const m = chkHead_(), id = str_(taskId);
  if (!id || m.last < 2) return null;
  const hits = m.sheet.getRange(2, m.c.id + 1, m.last - 1, 1).createTextFinder(id).matchEntireCell(true).findAll();
  if (!hits.length) return null;
  const n = hits[0].getRow();
  return { n: n, r: m.sheet.getRange(n, 1, 1, m.width).getValues()[0], c: m.c, sheet: m.sheet };
}
function markChecklist_(taskId, when) {
  const list = chkSnap_(); chkTicks_(); const id = /^\d+$/.test(str_(taskId)) ? Number(taskId) : str_(taskId);
  tab_('checklist', 'Consolidated').appendRow([id, when]);   // "Actual", "Task Status" and Data Studio follow from this row
  const T = chkTicks_(), M = MEM_['sp_chk_' + today_()]; if (T.m[str_(taskId)] === undefined) T.m[str_(taskId)] = when.getTime();
  if (M && M.data.last === T.last) M.data.last++;
  T.last++; snapSaved_('cht', true);                          // our own row is counted, so nobody reads the ticks again for it
  list.concat(CHK_WEEK_).forEach(r => { if (r.id === str_(taskId) && !r.a) { r.a = p2_(when.getHours()) + ':' + p2_(when.getMinutes()); r.b = dt_(when); } });
  snapSaved_('chk', true);                                 
}
function tickChecklist_(u, p) {
  const id = str_(p.taskId);
  let x = chkSnap_().find(r => r.id === id);
  if (!x) {                                                   // not in today's / pending list: look in the whole tab
    const f = chkFind_(id);
    if (!f) throw new Error('Task not found');
    x = { e: chkEmail_(f.c, f.r), a: str_(f.r[f.c.actual]) };
  }
  if (x.e !== u.email && u.role !== 'admin') throw new Error('This task is not yours');
  if (x.a) throw new Error('Already done');
  markChecklist_(id, when_(p));
  return home_(u);
}

// ---------------- Delegation (Delegation Sheet) ----------------
function delOut_(t, r) {
  const due = day_(r[t.c('Latest Revision')] || r[t.c('First Date')]);
  const st = str_(r[t.c('Status')]) || 'Pending';
  return { id: str_(r[t.c('Task ID')]), name: str_(r[t.c('Name')]), task: str_(r[t.c('Task')]), due: due, status: st,
    revisions: Number(r[t.c('Total Revisions')]) || 0, overdue: low_(st) !== 'completed' && !!due && due < today_(), remark: t.c('Remarks') < 0 ? '' : str_(r[t.c('Remarks')]), by: t.c('Given By') < 0 ? '' : str_(r[t.c('Given By')]) };
}
/** "Week Shifted" = the same task stands in a newer row, so the old row is not open any more */
function delIsOpen_(st) { return low_(st) !== 'completed' && low_(st).indexOf('shifted') < 0; }
function delOpen_() {
  return snap_('del', () => { const t = table_('delegation', 'Master');
    return t.rows.filter(r => delIsOpen_(r[t.c('Status')]) && str_(r[t.c('Task ID')])).map(r => delOut_(t, r)); });
}
function delegationsFor_(u) {
  if (!u.delName) return [];
  return delOpen_().filter(x => same_(x.name, u.delName) && (u.ea || byAdmin_(x.by))).sort((a, b) => a.due < b.due ? -1 : 1);
}
function delRow_(u, taskId) {
  const t = table_('delegation', 'Master');
  const row = t.rows.find(r => str_(r[t.c('Task ID')]) === str_(taskId));
  if (!row) throw new Error('Task not found');
  if (!same_(row[t.c('Name')], u.delName) && u.role !== 'admin' && !u.ea) throw new Error('This task is not yours');
  return { t: t, row: row };
}
function doneDelegation_(u, p) {
  const x = delRow_(u, p.taskId);
  const t = x.t;
  if (!u.ea && !byAdmin_(x.row[t.c('Given By')])) throw new Error('Only the EA can do this');
  if (low_(x.row[t.c('Status')]) === 'completed') throw new Error('Already completed');
  t.sheet.getRange(x.row._row, t.c('Status') + 1).setValue('Completed');
  let cOn = t.c('Completed On');
  if (cOn < 0) { cOn = t.head.filter(String).length; t.sheet.getRange(1, cOn + 1).setValue('Completed On'); }
  t.sheet.getRange(x.row._row, cOn + 1).setValue(when_(p));
  const list = delOpen_(), at = list.findIndex(d => d.id === str_(p.taskId)); if (at >= 0) list.splice(at, 1);
  forget_('delegation', 'Master'); snapSaved_('del', true);
  return home_(u);
}
function reviseDelegation_(u, p) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str_(p.date))) throw new Error('Pick the new date');
  if (p.date < today_()) throw new Error('New date cannot be in the past');
  const x = delRow_(u, p.taskId), t = x.t, r = x.row, sh = t.sheet, d = parseDay_(p.date);
  const c1 = t.c('Revision 1'), c2 = t.c('Revision 2');
  const target = !str_(r[c1]) ? c1 : c2;
  sh.getRange(r._row, target + 1).setValue(d);
  sh.getRange(r._row, t.c('Latest Revision') + 1).setValue(d);
  sh.getRange(r._row, t.c('Total Revisions') + 1).setValue((Number(r[t.c('Total Revisions')]) || 0) + 1);
  forget_('delegation', 'Master'); snapSaved_('del');
  return home_(u);
}
/** Who gave a task, as every phone shows it */
function giver_(u) { return u.role !== 'admin' ? u.name || u.email : !u.name || u.name === 'Admin' ? 'Admin (' + u.email.split('@')[0] + ')' : u.name + ' (Admin)'; }
function byAdmin_(by) { return /^Admin \(|\(Admin\)$/.test(str_(by)); }           // as giver_ writes it
/** Column of the tab Master; made after the last heading when it is not there yet */
function delCol_(t, name) {
  let c = t.c(name);
  if (c < 0) { c = t.head.reduce((m, h, i) => h ? i + 1 : m, 0); t.sheet.getRange(1, c + 1).setValue(name); t.head[c] = name; }
  return c;
}
function addDelegation_(u, p) {
  if (!u.inSheets) throw new Error('Only people in the ROBUST sheets can assign tasks. Ask MIS to add you to the Doer List.');
  const task = str_(p.task), date = str_(p.date);
  const name = directory_().delNames.find(n => same_(n, p.name));
  if (!task) throw new Error('Write the task');
  if (!name) throw new Error('Pick a person');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Pick a date');
  const t = table_('delegation', 'Master'), d = parseDay_(date);
  const by = delCol_(t, 'Given By'), row = new Array(Math.max(9, t.head.length)).fill('');
  row[t.c('Task ID')] = /^a[a-z0-9]{6}$/.test(str_(p.id)) && !t.rows.some(r => str_(r[t.c('Task ID')]) === p.id) ? p.id : 'a' + (Math.random().toString(36) + '000000').slice(2, 8);      // starts with a letter, so the sheet never reads it as a number
  row[t.c('Name')] = name; row[t.c('Task')] = plain_(task); row[by] = plain_(giver_(u));
  row[t.c('First Date')] = d; row[t.c('Latest Revision')] = d;
  row[t.c('Total Revisions')] = 0; row[t.c('Status')] = 'Pending';
  t.sheet.appendRow(row);
  forget_('delegation', 'Master'); snapSaved_('del');
  return home_(u);
}

// ---------------- EA desk: all delegation tasks (CONFIG.EA_EMAILS) ----------------
/** Every change of the EA is written in the tab "Task History" of the app's own sheet. A deleted task is kept there and can come back. */
const HIST_ = { at: 0, act: 1, id: 2, doer: 3, task: 4, old: 5, now: 6, note: 7, by: 8, row: 9 };
function histTab_(create) {
  const b = book_(stockOn_() ? 'stock' : 'delegation');
  let s = b.getSheetByName('Task History');
  if (!s && create) {
    s = b.insertSheet('Task History');
    s.getRange(1, 1, 1, 10).setValues([['When', 'Action', 'Task ID', 'Doer', 'Task', 'Old', 'New', 'Remark', 'By', 'Copy of the row (do not change)']]).setFontWeight('bold');
    s.setFrozenRows(1);
  }
  return s;
}
function eaLog_(u, act, id, doer, task, old, now, note, row) {
  histTab_(true).appendRow([new Date(), act, "'" + id, plain_(doer), plain_(task), plain_(old), plain_(now), plain_(note), plain_(giver_(u)), row || '']);
}
function eaTasks_(u) {
  const t = table_('delegation', 'Master'), cOn = t.c('Completed On'), c1 = t.c('Revision 1'), c2 = t.c('Revision 2'), hist = {}, gone = {};
  const h = histTab_(false), last = h ? h.getLastRow() : 0, from = Math.max(2, last - 1499);
  if (last > 1) h.getRange(from, 1, last - from + 1, 10).getValues().forEach(r => {
    const id = str_(r[HIST_.id]), act = str_(r[HIST_.act]); if (!id) return;
    (hist[id] || (hist[id] = [])).push({ at: dt_(asDate_(r[HIST_.at])), act: act, old: str_(r[HIST_.old] instanceof Date ? day_(r[HIST_.old]) : r[HIST_.old]), now: str_(r[HIST_.now] instanceof Date ? day_(r[HIST_.now]) : r[HIST_.now]), note: str_(r[HIST_.note]), by: str_(r[HIST_.by]) });
    if (act === 'Deleted') gone[id] = { id: id, name: str_(r[HIST_.doer]), task: str_(r[HIST_.task]), at: dt_(asDate_(r[HIST_.at])), by: str_(r[HIST_.by]), note: str_(r[HIST_.note]) };
  });
  const open = [], done = [];
  t.rows.forEach(r => {
    const id = str_(r[t.c('Task ID')]); if (!id) return;
    delete gone[id];
    if (low_(r[t.c('Status')]).indexOf('shifted') >= 0) return;
    const x = delOut_(t, r), on = cOn >= 0 ? asDate_(r[cOn]) : null;
    x.first = day_(r[t.c('First Date')]); x.r1 = str_(r[c1]) ? day_(r[c1]) : ''; x.r2 = str_(r[c2]) ? day_(r[c2]) : '';
    x.done = low_(x.status) === 'completed'; x.doneOn = x.done && on ? dt_(on) : ''; x.hist = hist[id] || [];
    (x.done ? done : open).push(x);
  });
  return { today: today_(), me: giver_(u), tasks: open.sort((a, b) => a.due < b.due ? -1 : 1).concat(done.reverse().slice(0, 300)), gone: Object.keys(gone).map(k => gone[k]).sort((a, b) => a.at < b.at ? 1 : -1).slice(0, 50), people: directory_().delNames.map(n => str_(n)).filter(String) };
}
/** Open work of every employee: checklist, tasks and FMS steps */
function eaWork_() { const w = workPeople_(); return { work: Object.keys(w).map(k => w[k]) }; }
function eaEnd_(u) { forget_('delegation', 'Master'); snapSaved_('del'); return NO_HOME_ ? null : eaTasks_(u); }
/** The task's row, read again now, so a row that moved is never changed by mistake */
function eaRow_(u, p) {
  forget_('delegation', 'Master');
  const x = delRow_(u, p.taskId); x.d = delOut_(x.t, x.row);
  if (low_(x.d.status).indexOf('shifted') >= 0) throw new Error('This task was moved to another week. Change the newer one.');
  return x;
}
function eaSetRemark_(x, text) {
  const c = delCol_(x.t, 'Remarks');
  x.t.sheet.getRange(x.row._row, c + 1).setValue(plain_(text));
}
function eaNote_(p) { return str_(p.remark).slice(0, 500); }
function eaAdd_(u, p) {
  const ids = {}; table_('delegation', 'Master').rows.forEach(r => { ids[str_(r[0])] = 1; });
  addDelegation_(u, p); forget_('delegation', 'Master');
  const t = table_('delegation', 'Master'), row = t.rows.slice().reverse().find(r => str_(r[t.c('Task ID')]) && !ids[str_(r[t.c('Task ID')])]);
  if (row) {
    if (eaNote_(p)) eaSetRemark_({ t: t, row: row }, eaNote_(p));
    eaLog_(u, 'Given', str_(row[t.c('Task ID')]), str_(p.name), str_(p.task), '', str_(p.date), eaNote_(p));
    if (u.role === 'admin') noteTask_(u, p.name, p.task, p.date, giver_(u));
  }
  return eaEnd_(u);
}
function eaRevise_(u, p) {
  const x = eaRow_(u, p), n = eaNote_(p);
  if (low_(x.d.status) === 'completed') throw new Error('This task is already completed');
  if (x.d.due === str_(p.date)) throw new Error('This is already the date. Pick a new one');
  reviseDelegation_(u, p);
  if (n) eaSetRemark_(x, n);
  eaLog_(u, 'Date changed', x.d.id, x.d.name, x.d.task, x.d.due, str_(p.date), n);
  return eaEnd_(u);
}
function eaDoer_(u, p) {
  const x = eaRow_(u, p), name = directory_().delNames.find(n => same_(n, p.name)), n = eaNote_(p);
  if (!name) throw new Error('Pick a person');
  if (low_(x.d.status) === 'completed') throw new Error('This task is already completed');
  if (same_(name, x.d.name)) throw new Error('This task is already with ' + x.d.name);
  x.t.sheet.getRange(x.row._row, x.t.c('Name') + 1).setValue(name);
  if (n) eaSetRemark_(x, n);
  eaLog_(u, 'Doer changed', x.d.id, str_(name), x.d.task, x.d.name, str_(name), n);
  if (byAdmin_(x.d.by)) noteTask_(u, name, x.d.task, x.d.due, x.d.by);
  return eaEnd_(u);
}
function eaRemark_(u, p) {
  const x = eaRow_(u, p), n = eaNote_(p);
  eaSetRemark_(x, n);
  eaLog_(u, 'Remark', x.d.id, x.d.name, x.d.task, x.d.remark, n, n);
  return eaEnd_(u);
}
function eaDone_(u, p) {
  const x = eaRow_(u, p);
  doneDelegation_(u, p);
  eaLog_(u, 'Completed', x.d.id, x.d.name, x.d.task, x.d.status, 'Completed', '');
  return eaEnd_(u);
}
function eaDelete_(u, p) {
  const x = eaRow_(u, p), sh = x.t.sheet;
  if (!u.ea && !byAdmin_(x.d.by)) throw new Error('Only the EA can do this. Admin can delete only tasks given by admin.');
  // first the copy, then the row
  eaLog_(u, 'Deleted', x.d.id, x.d.name, x.d.task, x.d.due, '', eaNote_(p), JSON.stringify(x.t.head.map((h, i) => [h, x.row[i] instanceof Date ? { d: x.row[i].getTime() } : x.row[i]]).filter(z => z[0])));
  if (str_(sh.getRange(x.row._row, x.t.c('Task ID') + 1).getValue()) !== x.d.id) throw new Error('The sheet changed just now. Try again');
  sh.deleteRow(x.row._row);
  return eaEnd_(u);
}
function eaRestore_(u, p) {
  const id = str_(p.taskId), h = histTab_(false), t = table_('delegation', 'Master');
  if (t.rows.some(r => str_(r[t.c('Task ID')]) === id)) throw new Error('This task is already in the sheet');
  const r = h && h.getDataRange().getValues().reverse().find(z => str_(z[HIST_.id]) === id && str_(z[HIST_.act]) === 'Deleted');
  if (!r) throw new Error('No copy of this task was found');
  const row = new Array(t.head.reduce((m, z, i) => z ? i + 1 : m, 0)).fill('');
  JSON.parse(r[HIST_.row]).forEach(z => { const c = t.c(z[0]); if (c >= 0) row[c] = z[1] && z[1].d ? new Date(z[1].d) : typeof z[1] === 'string' && z[1] ? "'" + z[1] : z[1]; });      // text stays text
  t.sheet.appendRow(row);
  eaLog_(u, 'Restored', id, str_(r[HIST_.doer]), str_(r[HIST_.task]), '', '', '');
  return eaEnd_(u);
}

// ---------------- FMS (Final_O2D) ----------------
function fmsModel_() {
  if (TABLES_._fms) return TABLES_._fms;
  const sh = tab_('o2d', 'FMS'), w = sh.getLastColumn(), v = sh.getRange(1, 1, 6, w).getValues();
  const r1 = v[0], r2 = v[1], r4 = v[3], head = v[5].map(str_);
  const col = n => head.findIndex(h => low_(h).indexOf(low_(n)) === 0);
  const doers = table_('o2d', 'Doer Emails');
  const steps = [];
  r1.forEach((x, c) => {
    const code = str_(x);
    if (!/^S\d+$/i.test(code) || c < 1) return;
    const name = str_(r2[c - 1]) || code;
    const d = doers.rows.find(r => same_(r[doers.c('Step Name')], name)) || [];
    const ans = /yes/i.test(head[c + 1] || '') ? c + 1 : 0;                  // the "Yes / No" column of Payment and Stock Check
    steps.push({ code: code.toUpperCase(), name: name, how: str_(r4[c - 1]), planned: c - 1, actual: c, ans: ans, stk: !!ans && /stock/i.test(name),
      doerEmail: main_(d[doers.c('Doer Email')]), doerName: str_(d[doers.c('Doer Name')]) });
  });
  const C = { id: col('Unique'), cust: col('Customer'), terms: col('Payment'), zone: col('Delivery Zone'), cdd: col('Committed'), mode: col('Dispatch Mode'), ts: 0 };
  // The tab has many empty prepared rows: read only down to the last order
  const last = sh.getLastRow(); let end = 0;
  if (last > 6) sh.getRange(7, C.id + 1, last - 6, 1).getValues().forEach((r, i) => { if (str_(r[0])) end = i + 1; });
  const all = end ? sh.getRange(7, 1, end, w).getValues() : [];
  all.forEach((r, i) => { r._row = i + 7; });
  const orders = all.filter(r => str_(r[C.id]));
  const ci = custIssues_(); orders.forEach(r => { r._ci = ci[str_(r[C.id]).toUpperCase()] || null; });
  TABLES_._fms = { steps: steps, orders: orders, C: C };
  return TABLES_._fms;
}
/** Orders where the customer asked to stop the dispatch: tab "Customer Issue" of the FMS sheet. They are not counted in OTD %.
 *  An Order ID typed there by hand counts too; Status "Removed" = counted in OTD again. */
const CI_TAB_ = 'Customer Issue', CI_HEAD_ = ['Order ID', 'Customer', 'Reason', 'Marked By', 'Marked On', 'Promised Date', 'Status'];
function custTab_(create) {
  const b = book_('o2d'); let s = b.getSheetByName(CI_TAB_);
  if (!s && create) { s = b.insertSheet(CI_TAB_); s.getRange(1, 1, 1, 7).setValues([CI_HEAD_]).setFontWeight('bold'); s.setFrozenRows(1); }
  return s;
}
function custIssues_() {
  const s = custTab_(false), n = s ? s.getLastRow() - 1 : 0, o = {}; if (n < 1) return o;
  s.getRange(2, 1, n, 7).getValues().forEach(r => { const id = str_(r[0]).toUpperCase(); if (id && low_(r[6]) !== 'removed') o[id] = { r: str_(r[2]), by: str_(r[3]), at: dt_(asDate_(r[4]) || '') }; });
  return o;
}
/** Only admin marks an order as customer issue, or takes the mark off; the doer of the dispatch is told */
function custIssue_(u, p) {
  const id = str_(p.orderId), s = fmsSnap_(), x = s.open.find(z => z.orderId === id);
  const tell = (t, b) => { try { if (x.doerEmail && x.doerEmail !== u.email) note_(x.doerEmail, 'f', t, b); } catch (e) { Logger.log('note: ' + e.message); } };
  if (u.role !== 'admin') throw new Error('Only admin can mark a customer issue');
  if (p.undo) {
    const sh = custTab_(false), n = sh ? sh.getLastRow() - 1 : 0; let k = 0;
    if (n > 0) sh.getRange(2, 1, n, 7).getValues().forEach((r, i) => { if (same_(r[0], id) && low_(r[6]) !== 'removed') { sh.getRange(i + 2, 7).setValue('Removed'); k++; } });
    if (!k) throw new Error('Already removed');
    if (x) { delete x.ci; tell('Dispatch again: ' + x.customer, id + ' is no longer on hold for the customer. Now you have to do: ' + x.step + '.'); }
  } else {
    if (!x || !x.ds) throw new Error('Customer issue can be marked only when the order is at dispatch');
    if (x.ci || custIssues_()[id.toUpperCase()]) throw new Error('Already marked as customer issue');
    const why = text_(p.reason, 200), at = when_(p), by = giver_(u); if (!why) throw new Error('Write the reason');
    custTab_(true).appendRow([id, text_(x.customer, 120), why, text_(by, 60), at, asDate_(x.cdd + ' 00:00') || x.cdd, 'Customer issue']);
    x.ci = { r: why, by: by, at: dt_(at) };
    tell('Do not dispatch now: ' + x.customer, id + ' is on hold for the customer. Reason: ' + why);
  }
  (s.otd || []).forEach(o => { if (o.i === id) { if (p.undo) delete o.x; else o.x = x.ci; } });
  snapSaved_('fms', true);
  return home_(u);
}
/** Every open step of every order */
let FMS_LIVE_ = null;
function fmsSnap_() {
  if (FMS_LIVE_) return FMS_LIVE_;
  // A new row in "Data" (a step done anywhere) or a new order form: read the FMS tab again, else use the snapshot
  let sig = '';
  const count = () => { const f = book_('o2d').getSheetByName('Form Responses 1'); sig = tab_('o2d', 'Data').getLastRow() + '/' + (f ? f.getLastRow() : 0) + '/' + (custTab_(false) ? custTab_(false).getLastRow() : 0) + '/5'; };
  const build = () => { if (!sig) count(); return fmsRead_(sig); };
  let s = snap_('fms', build);
  if (!sig && !QUICK_ && (FRESH_ || !looked_('fms'))) {
    count();
    if (s.sig !== sig) { delete TABLES_._fms; s = snap_('fms', build, true); }
    if (s.sig === sig) look_('fms');
  }
  FMS_LIVE_ = s;
  return s;
}
/** The same questions as the Google Form that fills the tab "Data". Lead time and product are asked only when stock is "No". */
const FORM_FIELDS_ = {
  S2: [{ col: 'D', label: 'If Credit then Yes', options: ['Yes', 'No'], required: true }],
  S3: [{ col: 'E', label: 'Stock available?', options: ['Yes', 'No'], required: true },
       { col: 'F', label: 'Lead Time To Prepare Stock (days)', type: 'number', on: 'No' },
       { col: 'G', label: 'Product Name', on: 'No' }]
};
function stepFields_() {
  const o = Object.assign({}, CONFIG.FMS_STEP_FIELDS || {});
  Object.keys(FORM_FIELDS_).forEach(k => { if (o[k]) o[k] = FORM_FIELDS_[k]; });
  return o;
}
/** Products written with "stock No", by order */
function stockNeed_() {
  const sh = tab_('o2d', 'Data'), n = sh.getLastRow() - 1, o = {}; if (n < 1) return o;
  sh.getRange(2, 1, n, 7).getValues().forEach(r => { if (str_(r[6])) o[str_(r[0])] = { product: str_(r[6]), lead: str_(r[5]) }; });
  return o;
}
function needText_(x) { return x ? 'Stock is No' + (x.product ? ': ' + x.product : '') + (x.lead ? ', lead time ' + x.lead + (x.lead === '1' ? ' day' : ' days') : '') + '.' : ''; }
function fmsRead_(sig) {
    const m = fmsModel_(), out = [], isNo = (r, s) => !!s && !!s.ans && low_(r[s.ans]) === 'no';
    const si = m.steps.findIndex(s => s.stk), need = si >= 0 && m.orders.some(r => isNo(r, m.steps[si])) ? stockNeed_() : {};
    m.orders.forEach(r => {
      const id = str_(r[m.C.id]); if (isNo(r, m.steps[si])) r._need = Object.assign({ product: '', lead: '' }, need[id]);
      // One order waits at one step only: the next step opens after this one is done
      const t = turn_(r, m.steps); if (t.end || (t.wait && !t.no)) return;
      const i = t.i, s = m.steps[i], pl = asDate_(r[s.planned]);
      const x = { orderId: id, customer: str_(r[m.C.cust]), terms: str_(r[m.C.terms]), zone: str_(r[m.C.zone]),
        cdd: day_(r[m.C.cdd]), mode: str_(r[m.C.mode]), stepCode: s.code, step: s.name, how: s.how,
        doerEmail: s.doerEmail, doerName: s.doerName, planned: dt_(pl), _pl: pl.getTime(), _row: r._row, _id: m.C.id, _ac: s.actual, _yn: s.ans, _stk: s.stk };
      // The whole story of the order: every step with its doer, planned and actual time, and the Yes / No answer
      x.ts = dt_(asDate_(r[m.C.ts]) || ''); x.h = steps_(r, m.steps);
      if (i === m.steps.length - 1) { x.ds = 1; if (r._ci) x.ci = r._ci; }                  // at dispatch
      if (t.no) x.ans = 'No';
      if (r._need && i > si) x.need = i === si + 1 ? r._need : Object.assign({ past: true }, r._need);        // the planned dates in the sheet already have the lead time
      out.push(x);
    });
    out.sort((a, b) => a.planned < b.planned ? -1 : 1);
    FMS_NEW_ = { steps: m.steps, orders: m.orders.map(r => { const t = turn_(r, m.steps); return { id: str_(r[m.C.id]), cust: str_(r[m.C.cust]), t: t, need: t.last === si ? r._need : null }; }) };
    return { sig: sig, steps: m.steps.map(s => ({ code: s.code, name: s.name, doerName: s.doerName, doerEmail: s.doerEmail, planned: s.planned, actual: s.actual, stk: s.stk })), orders: m.orders.length, open: out,
      otd: m.orders.map(r => { const o = { i: str_(r[m.C.id]), c: str_(r[m.C.cust]), d: day_(r[m.C.cdd]), a: day_(r[m.steps[m.steps.length - 1].actual]) }; if (r._ci) o.x = r._ci; return o; }).filter(o => o.d),
      more: m.orders.filter(r => !day_(r[m.C.cdd]) && str_(r[m.steps[m.steps.length - 1].actual])).map(r => ({ i: str_(r[m.C.id]), c: str_(r[m.C.cust]), d: '', a: day_(r[m.steps[m.steps.length - 1].actual]) })) };      // dispatched, but no dispatch date in the sheet: not in OTD, only in the list of finished orders
}
/** Every step of one order with its doer, planned and actual time, and the Yes / No answer */
function steps_(r, steps) { return steps.map(s => ({ c: s.code, n: s.name, w: s.doerName, p: dt_(asDate_(r[s.planned]) || ''), a: dt_(asDate_(r[s.actual]) || r[s.actual]), y: s.ans ? str_(r[s.ans]) : '' })); }
/** Admin: the whole history of one order, also of a finished one, straight from its row in the FMS sheet. p = {f: 'P' for purchase, orderId} */
function orderPast_(u, p) {
  if (u.role !== 'admin') throw new Error('Only the admin can do this');
  const pur = str_(p.f) === 'P'; if (pur && !purOn_()) throw new Error('Purchase FMS is not set up yet');
  const m = pur ? purModel_() : fmsModel_(), C = m.C, g = k => C[k] >= 0 ? r[C[k]] : '', r = m.orders.find(x => str_(x[C.id]) === str_(p.orderId)); if (!r) throw new Error('Order not found. Refresh and try again.');
  const x = { orderId: str_(g('id')), customer: str_(g('cust')), ts: dt_(asDate_(g('ts')) || ''), cdd: day_(g(pur ? 'exp' : 'cdd')), h: steps_(r, pur ? r._st : m.steps), end: !!turn_(r, m.steps).end };
  if (pur) { Object.assign(x, { f: 'P', po: str_(g('po')), qty: str_(g('qty')), owner: str_(g('owner')), inc: str_(g('inc')) }); const red = purGrn_(r, C); if (red) x.red = red; }
  else { Object.assign(x, { terms: str_(g('terms')), zone: str_(g('zone')), mode: str_(g('mode')) }); if (r._ci) x.ci = r._ci; }
  return x;
}
function fmsPending_() { return lateList_(fmsSnap_().open); }
function fmsAgain_() { snapSaved_('fms'); delete TABLES_._fms; FMS_LIVE_ = null; }      // the sheet changed: read it again
function text_(v, n) { return str_(v).replace(/\s+/g, ' ').slice(0, n).replace(/^[=+\-@]+/, ''); }      // never a formula
/** An answer cell where somebody typed over the formula gets the answer too */
function answer_(item, val) { if (!item._yn || !item._row) return; const c = tab_('o2d', 'FMS').getRange(item._row, item._yn + 1); if (!c.getFormula()) c.setValue(val); }
function fmsDone_(u, p) {
  if (str_(p.f) === 'P') return purDone_(u, p);
  const find = () => fmsSnap_().open.find(x => x.orderId === str_(p.orderId) && x.stepCode === str_(p.stepCode));
  let item = find(), line = null;
  const stillOpen = x => { if (!x) return false; line = tab_('o2d', 'FMS').getRange(x._row, 1, 1, Math.max(x._id, x._ac) + 2).getValues()[0];
    return str_(line[x._id]) === x.orderId && (!str_(line[x._ac]) || (x.ans === 'No' && low_(line[x._yn]) === 'no')); };
  if (!stillOpen(item)) { fmsAgain_(); item = find(); if (item && !stillOpen(item)) item = null; }
  if (!item) throw new Error('This step is already done or not open yet');
  if (item.doerEmail !== u.email && u.role !== 'admin') throw new Error('This step is not assigned to you');
  const at = when_(p), data = tab_('o2d', 'Data'), row = new Array(Math.max(3, data.getLastColumn())).fill(''), fields = stepFields_()[item.stepCode] || [];
  const got = f => str_((p.fields || {})[f.col]), q = fields.find(f => f.options), yn = q ? got(q) : '';
  row[0] = item.orderId; row[1] = item.stepCode; row[2] = at;
  fields.forEach(f => {
    if (f.on && f.on !== yn) return;
    const val = got(f);
    if ((f.required || f.on) && !val) throw new Error('Fill: ' + f.label);
    if (f.options && f.options.indexOf(val) < 0) throw new Error('Choose: ' + f.label);
    if (f.on && f.type === 'number' && !(Number(val) >= 1 && Number(val) <= 365 && Number(val) % 1 === 0)) throw new Error('Lead time must be in days, like 2 or 3');
    row[f.col.toUpperCase().charCodeAt(0) - 65] = f.type === 'number' && val !== '' ? Number(val) : text_(val, 200);
  });
  if (yn === 'No' && item._yn && !item._stk) {
    // Payment not received: the sheet says "No", but Actual stays empty, so the step stays open until it is "Yes"
    if (item.ans !== 'No') {
      row[2] = ''; if (row.length > 7) row[7] = 'Not received: ' + day_(at).split('-').reverse().join('/') + dt_(at).slice(10) + ' · ' + u.name;
      data.appendRow(row); answer_(item, 'No');
      item.ans = 'No'; snapSaved_('fms', true);
    }
    return home_(u);
  }
  // Some old order rows have no formula in "Actual": then the time is written there too, so the FMS sheet and report show it
  const cell = tab_('o2d', 'FMS').getRange(item._row, item._ac + 1), typed = !str_(line[item._ac]) && !cell.getFormula();   // asked before the save: after it the sheet recalculates first
  data.appendRow(row);
  if (typed) cell.setValue(at);
  if (yn) answer_(item, yn);
  const s = fmsSnap_(); noteStep_(u, item, s.steps, yn === 'No' && item._stk ? { product: str_(row[6]), lead: str_(row[5]) } : null);
  s.open = s.open.filter(x => x !== item);
  snapSaved_('fms', true);
  // the Data tab now has one more row, so the next person's request reads the FMS tab again and sees the next step
  return home_(u);
}
// ---------------- Purchase FMS ----------------
/* The second FMS (CONFIG.SHEETS.purchase). Steps S1 and S2 go to the "Owner" of the form, S4 to its "Incharge", the others to the doer in "Doer Emails".
   GRN (S3) has three points: when one is not "Yes" the whole order is red, but the order goes on. */
const PUR_WHO_ = { S1: 'Owner', S2: 'Owner', S4: 'Incharge' }, PUR_POINTS_ = ['Packaging', 'Bill Received', 'Counting'];
const PUR_YN_ = ['Yes', 'No'];
/* h = word in the column heading: the same questions can come from a Google Form, which puts its columns where it likes. No such heading: the column in col */
const PUR_FIELDS_ = {
  S3: [{ col: 'D', h: 'damage', label: 'Damage checked, no damage?', options: PUR_YN_, required: true }, { col: 'E', h: 'bill', label: 'Bill received?', options: PUR_YN_, required: true },
       { col: 'F', h: 'counting', label: 'Counting completed?', options: PUR_YN_, required: true }, { col: 'G', h: 'remark', label: 'Remark' }],
  S5: [{ col: 'C', h: 'bill no', label: 'Bill No', required: true }, { col: 'E', h: 'payment', label: 'Payment' }, { col: 'F', h: 'old rate', label: 'Old Rate', type: 'rate' }, { col: 'G', h: 'new rate', label: 'New Rate', type: 'rate' }]      // goes to the tab "Bill Form"
};
let PUR_LIVE_ = null, PUR_NEW_ = null;
function purOn_() { return !!(CONFIG.SHEETS || {}).purchase; }
const purKey_ = n => low_(n).split(/\s+/)[0] || '';
function purPeople_() {
  const o = {}, add = (n, e) => { const k = purKey_(n); if (k && str_(e).indexOf('@') > 0 && !o[k]) o[k] = main_(e); };
  try { const t = table_('purchase', 'People'); t.rows.forEach(r => add(r[0], r[1])); } catch (e) {}
  const d = table_('purchase', 'Doer Emails'); d.rows.forEach(r => add(r[d.c('Doer Name')], r[d.c('Doer Email')]));
  return o;
}
function purModel_() {
  if (TABLES_._pur) return TABLES_._pur;
  const sh = tab_('purchase', 'FMS'), w = sh.getLastColumn(), v = sh.getRange(1, 1, 6, w).getValues(), head = v[5].map(str_);
  const col = n => head.findIndex(h => low_(h).indexOf(low_(n)) === 0), doers = table_('purchase', 'Doer Emails'), steps = [];
  v[0].forEach((x, c) => {
    const code = str_(x).toUpperCase(); if (!/^S\d+$/.test(code) || c < 1) return;
    const name = str_(v[1][c - 1]) || code, d = doers.rows.find(r => same_(r[doers.c('Step Name')], name)) || [];
    steps.push({ code: code, name: name, how: str_(v[3][c - 1]), planned: c - 1, actual: c, stk: true, who: PUR_WHO_[code] ? col(PUR_WHO_[code]) : -1,
      doerEmail: main_(d[doers.c('Doer Email')]), doerName: str_(d[doers.c('Doer Name')]) });
  });
  const C = { ts: 0, id: col('Unique'), po: col('PO Number'), cust: col('Vendor'), qty: col('Quantity'), exp: col('Expected'), owner: col('Owner'), inc: col('Incharge'), grn: col('GRN Status'), rem: col('GRN Remark'), pts: PUR_POINTS_.map(col) };
  const last = sh.getLastRow(); let end = 0;
  if (last > 6) sh.getRange(7, C.id + 1, last - 6, 1).getValues().forEach((r, i) => { if (str_(r[0])) end = i + 1; });
  const all = end ? sh.getRange(7, 1, end, w).getValues() : [], who = purPeople_();
  all.forEach((r, i) => { r._row = i + 7; });
  const orders = all.filter(r => str_(r[C.id]));
  // Every order has its own doers: the name in the form decides. A name without an email stays visible for the admin.
  orders.forEach(r => { r._st = steps.map(s => { const n = s.who >= 0 ? str_(r[s.who]) : ''; return n ? Object.assign({}, s, { doerName: n, doerEmail: who[purKey_(n)] || '', noMail: !who[purKey_(n)] }) : s; }); });
  TABLES_._pur = { steps: steps, orders: orders, C: C };
  return TABLES_._pur;
}
/** GRN result of one order: which points are not "Yes" */
function purGrn_(r, C) {
  if (C.grn < 0 || low_(r[C.grn]) !== 'not ok') return null;
  return { no: PUR_POINTS_.filter((n, i) => C.pts[i] >= 0 && low_(r[C.pts[i]]) !== 'yes').map(n => ({ Packaging: 'Damage check', 'Bill Received': 'Bill' })[n] || n), rem: C.rem >= 0 ? str_(r[C.rem]) : '' };
}
/** Answers of the GRN form, newest first, also of finished orders. p = damage check, bill, counting */
function purGrnList_(m) {
  const C = m.C, k = m.steps.findIndex(s => s.code === 'S3'); if (k < 0) return [];
  return m.orders.filter(r => str_(r[m.steps[k].actual])).map(r => ({ i: str_(r[C.id]), c: str_(r[C.cust]), po: str_(r[C.po]), q: str_(r[C.qty]), a: dt_(asDate_(r[m.steps[k].actual]) || ''), w: r._st[k].doerName,
    p: C.pts.map(c => c < 0 ? '' : str_(r[c])), rem: C.rem < 0 ? '' : str_(r[C.rem]) })).sort((a, b) => a.a < b.a ? 1 : a.a > b.a ? -1 : 0).slice(0, 80);
}
/** "Swiss Pack Pvt. Ltd." and "swisspack" are the same vendor */
function venKey_(n) { return low_(n).replace(/(^|[\s.,(])(m\/s|pvt|private|ltd|limited|llp|company)(?=$|[\s.,)])/g, ' ').replace(/[^\p{L}\p{M}\p{N}]/gu, ''); }
/** How different two vendor names are: 0 = same, up to 3 small spelling mistakes in a long name, -1 = another vendor */
function venNear_(x, y) {
  const a = venKey_(x), b = venKey_(y), n = Math.min(a.length, b.length); if (!n) return -1;
  if (a === b) return 0;
  if (n >= 4 && (a.indexOf(b) === 0 || b.indexOf(a) === 0)) return 0.5;                 // "Swiss" for "Swiss pack"
  const max = n < 5 ? 0 : n < 7 ? 1 : n < 12 ? 2 : 3; if (Math.abs(a.length - b.length) > max || a.slice(0, 3) !== b.slice(0, 3)) return -1;      // the start must be right: Ram Traders is not Raj Traders
  let p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const q = [i]; for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; }
  return p[b.length] <= max ? p[b.length] : -1;
}
/**
 * Bills of the Google Form whose first box is not an order number: finds the order by "pur 3", or by the vendor name, and writes the order number in the bill row
 * (the sheet's own formula then closes the step). What was typed stays as a note on the cell. Only an order that waits for its bill and whose goods came before the bill;
 * when two orders fit equally, nothing is written and admin chooses. Returns true when something was written.
 */
function purJoin_(m) {
  const C = m.C, k5 = m.steps.findIndex(s => s.code === 'S5'), k3 = m.steps.findIndex(s => s.code === 'S3'); if (k5 < 0) return false;
  let wait = m.orders.filter(r => { const t = turn_(r, m.steps); return !t.end && !t.wait && t.i === k5; }); if (!wait.length) return false;
  const t = table_('purchase', 'Bill Form'), cN = t.head.findIndex(h => low_(h).indexOf('bill no') >= 0), cV = t.head.findIndex(h => low_(h).indexOf('vendor') >= 0), id = r => str_(r[C.id]), by = {};
  m.orders.forEach(r => { by[low_(id(r))] = r; if (str_(r[C.po])) by[low_(r[C.po])] = by[low_(r[C.po])] || r; });
  const no = r => cN < 0 ? '' : key_(r[cN]), done = t.rows.filter(r => str_(r[1]) && by[low_(r[1])]).map(r => ({ n: no(r), v: by[low_(r[1])][C.cust] })); let wrote = false;
  t.rows.forEach(r => {
    const typed = str_(r[1]), at = asDate_(r[0]); if (!at || (typed && by[low_(typed)])) return;
    const num = typed.match(/^pur[\s_.\-]*0*(\d{1,4})$/i), names = [cV < 0 ? '' : str_(r[cV]), typed].filter(String); let o = null;
    if (num) o = wait.find(x => Number(id(x).replace(/\D/g, '')) === Number(num[1])) || null;
    else {
      const fit = wait.filter(x => { const g = k3 < 0 ? null : asDate_(x[m.steps[k3].actual]); return !g || g.getTime() <= at.getTime(); })
        .map(x => ({ x: x, d: Math.min.apply(null, names.map(n => venNear_(n, x[C.cust])).filter(d => d >= 0).concat(9)) })).filter(z => z.d < 9).sort((a, b) => a.d - b.d);
      if (fit.length && !(fit[1] && fit[1].d === fit[0].d)) o = fit[0].x;
      if (o && no(r) && done.some(z => z.n === no(r) && venNear_(z.v, o[C.cust]) >= 0)) o = null;      // the same bill sent twice never closes another order
    }
    if (!o) return;
    const cell = t.sheet.getRange(r._row, 2); if (str_(cell.getValue()) !== typed) return;              // somebody moved or changed it just now
    cell.setValue(id(o)); if (typed) try { cell.setNote('Typed in the form: ' + typed.slice(0, 80)); } catch (e) {}
    done.push({ n: no(r), v: o[C.cust] }); wait = wait.filter(x => x !== o); wrote = true;
  });
  if (wrote) { SpreadsheetApp.flush(); delete TABLES_._pur; forget_('purchase', 'Bill Form'); }
  return wrote;
}
/** Admin chooses the order of a bill that the app could not join. p = {row, po, orderId} */
function purLink_(u, p) {
  if (u.role !== 'admin') throw new Error('Only the admin can do this');
  const m = purModel_(), o = m.orders.find(r => str_(r[m.C.id]) === str_(p.orderId)), sh = tab_('purchase', 'Bill Form'), row = Number(p.row); if (!o) throw new Error('Order not found. Refresh and try again.');
  if (!(row > 1) || row > sh.getLastRow()) throw new Error('Bill not found. Refresh and try again.');
  const cell = sh.getRange(row, 2), typed = str_(cell.getValue());
  if (typed !== str_(p.orderId)) {
    if (typed !== str_(p.po)) throw new Error('This bill was changed in the sheet. Refresh and try again.');
    cell.setValue(str_(p.orderId)); if (typed) try { cell.setNote('Typed in the form: ' + typed.slice(0, 80)); } catch (e) {}
    SpreadsheetApp.flush();
  }
  delete TABLES_._pur; forget_('purchase', 'Bill Form'); PUR_LIVE_ = null; snapSaved_('pur');
  return purBoard_();
}
/** Every form of every purchase order, newest order first, and the bills whose PO number is in no order.
 *  s = purchase form, g = GRN form, w = inward, b = bill form (l = links of the uploaded bill). Empty = not filled yet. */
function purForms_(m) {
  const C = m.C, k = c => m.steps.findIndex(s => s.code === c), kg = k('S3'), kw = k('S4'), rem = {}, bills = [], by = {};
  const say = d => dt_(asDate_(d) || '');
  try {
    const t = table_('purchase', 'Data'), cr = t.head.findIndex(h => low_(h).indexOf('remark') >= 0);
    t.rows.forEach(r => { if (str_(r[1]).toUpperCase() === 'S4') rem[low_(r[0])] = str_(r[cr >= 0 ? cr : 6]); });
  } catch (e) { Logger.log('Purchase forms: ' + e.message); }
  try {
    const t = table_('purchase', 'Bill Form'), c = (n, d) => { const i = t.head.findIndex(h => low_(h).indexOf(n) >= 0); return i >= 0 ? i : d; };
    const cN = c('bill no', 2), cL = c('upload', 3), cP = c('payment', 4), cO = c('old rate', 5), cR = c('new rate', 6), cV = c('vendor', -1);
    t.rows.forEach(r => {
      if (!str_(r[1]) && !str_(r[cN])) return;
      const b = { row: r._row, v: cV < 0 ? '' : str_(r[cV]), po: str_(r[1]), a: say(r[0]), no: str_(r[cN]), pay: str_(r[cP]), o: str_(r[cO]), n: str_(r[cR]), l: str_(r[cL]).split(/[\s,]+/).filter(x => /^https:\/\//.test(x)).slice(0, 5) };
      bills.push(b); const q = low_(b.po); if (q && !by[q]) by[q] = b; else if (q && !by[q].l.length) by[q].l = b.l;      // the photo can come later
    });
  } catch (e) { Logger.log('Purchase bills: ' + e.message); }
  const used = {}, list = m.orders.map(r => {
    const id = str_(r[C.id]), po = low_(r[C.po]), g = kg >= 0 && str_(r[m.steps[kg].actual]), w = kw >= 0 && str_(r[m.steps[kw].actual]); used[low_(id)] = 1; if (po) used[po] = 1;
    return { i: id, c: str_(r[C.cust]), s: { a: say(r[C.ts]), po: str_(r[C.po]), q: str_(r[C.qty]), e: day_(r[C.exp]), o: str_(r[C.owner]), n: str_(r[C.inc]) },
      g: g ? { a: say(r[m.steps[kg].actual]), w: r._st[kg].doerName, p: C.pts.map(c => c < 0 ? '' : str_(r[c])), rem: C.rem < 0 ? '' : str_(r[C.rem]) } : null,
      w: w ? { a: say(r[m.steps[kw].actual]), w: r._st[kw].doerName, rem: rem[low_(id)] || '' } : null, b: by[low_(id)] || po && by[po] || null };
  });
  return { list: list.reverse().slice(0, 100), lost: bills.filter(b => !used[low_(b.po)]).reverse().slice(0, 20) };
}
/** Admin: the forms of one order as a PDF. p.form = s, g, w or b for one form, empty for all */
function purPdf_(u, p) {
  if (!purOn_()) throw new Error('Purchase FMS is not set up yet');
  const x = ((purSnap_().forms || {}).list || []).find(y => y.i === str_(p.id)); if (!x) throw new Error('Order not found. Refresh and try again.');
  const h = v => str_(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const d = v => { const q = str_(v).match(/^(\d{4})-(\d\d)-(\d\d)(.*)$/); return q ? q[3] + '/' + q[2] + '/' + q[1] + q[4] : str_(v); };
  const part = (name, rows) => '<h2>' + name + '</h2>' + (rows ? '<table>' + rows.map(r => '<tr><th>' + r[0] + '</th><td>' + (r[2] || h(r[1]) || '-') + '</td></tr>').join('') + '</table>' : '<p>Not filled yet</p>');
  const s = x.s, g = x.g, w = x.w, b = x.b, all = {
    s: () => part('Purchase form', [['Filled on', d(s.a)], ['PO Number', s.po], ['Vendor', x.c], ['Quantity', s.q], ['Expected date', d(s.e)], ['Owner', s.o], ['Incharge', s.n]]),
    g: () => part('GRN form', g && [['Filled on', d(g.a)], ['Filled by', g.w], ['No damage', g.p[0]], ['Bill received', g.p[1]], ['Counting done', g.p[2]], ['Remark', g.rem]]),
    w: () => part('Inward', w && [['Done on', d(w.a)], ['Incharge', w.w], ['What came in', w.rem]]),
    b: () => part('Bill form', b && [['Filled on', d(b.a)], ['Bill No', b.no], ['Payment', b.pay], ['Old Rate', b.o], ['New Rate', b.n], ['Uploaded bill', '', b.l.map(l => '<a href="' + h(l) + '">Open bill</a>').join(' ')]]) };
  const form = all[p.form] ? p.form : '', name = { s: 'Purchase', g: 'GRN', w: 'Inward', b: 'Bill' }[form] || 'Forms';
  const html = '<html><head><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;color:#222;font-size:12pt}h1{font-size:18pt;margin:0}h2{font-size:13pt;margin:22px 0 6px;color:#C83C0A}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:7px 9px;text-align:left;vertical-align:top}th{width:32%;background:#f6f1ea}</style></head><body><h1>ROBUST</h1><p>Purchase FMS &middot; ' + h(x.i) + ' &middot; ' + h(x.c) + '</p>'
    + (form ? [form] : ['s', 'g', 'w', 'b']).map(k => all[k]()).join('') + '</body></html>';
  return { name: x.i + ' ' + name + '.pdf', pdf: Utilities.base64Encode(Utilities.newBlob(html, 'text/html', 'form.html').getAs('application/pdf').getBytes()) };
}
function purSnap_() {
  if (PUR_LIVE_) return PUR_LIVE_;
  let sig = '';
  const count = () => { sig = ['Data', 'Form responses 1', 'Bill Form', 'People'].map(n => { const t = book_('purchase').getSheetByName(n); return t ? t.getLastRow() : 0; }).join('/') + '/5'; };
  const build = () => { if (!sig) count(); return purRead_(sig); };
  let s = snap_('pur', build);
  if (!sig && !QUICK_ && (FRESH_ || !looked_('pur'))) {
    count();
    if (s.sig !== sig) { delete TABLES_._pur; s = snap_('pur', build, true); }
    if (s.sig === sig) look_('pur');
  }
  return PUR_LIVE_ = s;
}
/** Google Form of a step, pasted in Steps Directory column H (the bill form, where the bill photo goes): {S5: link} */
function purLinks_() {
  const out = {}, t = book_('purchase').getSheetByName('Steps Directory');
  if (t && t.getLastRow() > 1) t.getRange(2, 1, t.getLastRow() - 1, 8).getValues().forEach(r => { const l = str_(r[7]); if (/^https:\/\/(docs\.google\.com\/forms|forms\.gle)\//.test(l)) out[str_(r[2]).toUpperCase()] = l; });
  return out;
}
function purRead_(sig) {
  let m = purModel_(); try { if (purJoin_(m)) m = purModel_(); } catch (e) { Logger.log('Bill join: ' + e.message); }
  const C = m.C, out = [], id = r => str_(r[C.id]), links = purLinks_();
  m.orders.forEach(r => {
    const t = turn_(r, m.steps); if (t.end || t.wait) return;
    const s = r._st[t.i], pl = asDate_(r[s.planned]), red = purGrn_(r, C);
    const x = { f: 'P', orderId: id(r), customer: str_(r[C.cust]), po: str_(r[C.po]), qty: str_(r[C.qty]), cdd: day_(r[C.exp]), owner: str_(r[C.owner]), inc: str_(r[C.inc]), terms: '', zone: '', mode: '',
      stepCode: s.code, step: s.name, how: s.how, doerEmail: s.doerEmail, doerName: s.doerName, planned: dt_(pl), _pl: pl.getTime(), _row: r._row, _id: C.id, _ac: s.actual, _po: C.po };
    x.ts = dt_(asDate_(r[C.ts]) || '');
    x.h = steps_(r, r._st);
    if (s.noMail) x.nm = 1;
    if (red) x.red = red;
    if (s.code === 'S5' && links.S5) x.link = links.S5.replace('PO_NUMBER', () => encodeURIComponent(x.orderId)).replace('VENDOR_NAME', () => encodeURIComponent(x.customer));
    out.push(x);
  });
  out.sort((a, b) => a.planned < b.planned ? -1 : 1);
  PUR_NEW_ = { steps: m.steps, orders: m.orders.map(r => ({ id: id(r), cust: str_(r[C.cust]), t: turn_(r, m.steps), steps: r._st })) };
  return { sig: sig, orders: m.orders.length, open: out, grn: purGrnList_(m), forms: purForms_(m), steps: m.steps.map(s => ({ code: s.code, name: s.name, doerName: PUR_WHO_[s.code] || s.doerName })) };
}
/** Never stops the rest of the app: when this sheet does not open, only the purchase part is empty */
function purOpen_() {
  if (!purOn_()) return null;
  try { return purSnap_(); } catch (e) { Logger.log('Purchase: ' + e.message); return { orders: 0, open: [], steps: [], error: 'The Purchase FMS sheet did not open' }; }
}
function lateList_(open) {
  const now = Date.now();
  return open.map(x => {
    const o = {}, late = now > x._pl && !x.ci;
    Object.keys(x).forEach(k => { if (k[0] !== '_') o[k] = x[k]; });
    o.delayed = late; o.delayHrs = late ? Math.round((now - x._pl) / 36e5 * 10) / 10 : 0;
    return o;
  });
}
function purPending_() { const s = purOpen_(); return s ? lateList_(s.open) : []; }
function allPending_() { return fmsPending_().concat(purPending_()); }
function purBoard_() {
  const s = purOpen_(); if (!s) return null;
  const pending = lateList_(s.open).sort((a, b) => b.delayHrs - a.delayHrs);
  return { steps: s.steps.map(k => { const l = pending.filter(x => x.stepCode === k.code); return { code: k.code, name: k.name, doer: k.doerName, pending: l.length, delayed: l.filter(x => x.delayed).length }; }),
    pending: pending, grn: s.grn || [], forms: s.forms || null, totals: { open: pending.length, orders: s.orders }, error: s.error || '' };
}
/** For the scores: every planned step of every purchase order with its own doer. cb(step, row, model) */
function purEach_(cb) {
  if (!purOn_()) return;
  try { const m = purModel_(); m.orders.forEach(r => r._st.forEach(s => cb(s, r, m))); } catch (e) { Logger.log('Purchase: ' + e.message); }
}
/** Names of all materials, for the Incharge who has an Inward step now (goods can belong to any room; no quantities are sent) */
function purItems_(u) {
  if (!purOn_() || !stockOn_()) throw new Error('Stock Out is not set up yet');
  if (u.role !== 'admin' && !purSnap_().open.some(x => x.stepCode === 'S4' && x.doerEmail === u.email)) throw new Error('This step is not assigned to you');
  const b = stockBase_(); if (b.error) throw new Error('The Stock Out sheet did not open. Tell MIS.');
  return { items: b.items.map(x => ({ k: stockId_(x), n: x.n, t: x.t, u: x.u, r: x.r })) };
}
/** Inward: checks everything typed before anything is written. null = an older app that did not ask */
function purStock_(p, item) {
  if (item.stepCode !== 'S4' || !stockOn_() || (!Array.isArray(p.stock) && p.noStock === undefined)) return null;
  const list = Array.isArray(p.stock) ? p.stock : [], why = str_(p.noStock);
  if (!list.length) { if (!why) throw new Error('Choose the material, or write what came in'); return { list: [], note: 'Not in master sheet: ' + why }; }
  if (list.length > 20) throw new Error('Not more than 20 materials at one time');
  const b = stockBase_(); if (b.error) throw new Error('The Stock Out sheet did not open. Tell MIS.');
  const seen = {}, out = list.map(z => {
    const x = b.items.find(i => stockId_(i) === str_(z.k)); if (!x) throw new Error('Material not found. Refresh and try again.');
    if (seen[z.k]) throw new Error(x.n + ' is there two times'); seen[z.k] = 1;
    try { return { x: x, t: stockQty_(x, z) }; } catch (e) { throw new Error(x.n + ': ' + e.message); }
  });
  return { list: out, note: 'Stock in sent: ' + out.map(z => z.x.n + ' ' + z.t.typed + ' ' + z.t.as).join(', ') };
}
function purDone_(u, p) {
  if (!purOn_()) throw new Error('Purchase FMS is not set up yet');
  const find = () => purSnap_().open.find(x => x.orderId === str_(p.orderId) && x.stepCode === str_(p.stepCode)); let line = null;
  const open = x => { if (!x) return false; line = tab_('purchase', 'FMS').getRange(x._row, 1, 1, Math.max(x._id, x._ac) + 1).getValues()[0]; return str_(line[x._id]) === x.orderId && !str_(line[x._ac]); };
  let item = find();
  if (!open(item)) { snapSaved_('pur'); delete TABLES_._pur; PUR_LIVE_ = null; item = find(); if (item && !open(item)) item = null; }
  if (!item) throw new Error('This step is already done or not open yet');
  if (item.doerEmail !== u.email && u.role !== 'admin') throw new Error('This step is not assigned to you');
  const at = when_(p), bill = item.stepCode === 'S5', sh = tab_('purchase', bill ? 'Bill Form' : 'Data'), head = sh.getRange(1, 1, 1, Math.max(7, sh.getLastColumn())).getValues()[0].map(low_), row = new Array(head.length).fill('');
  if (bill) { row[0] = at; row[1] = item.orderId; const v = head.findIndex(x => x.indexOf('vendor') >= 0); if (v > 1) row[v] = plain_(item.customer, 120); }      // the order number joins the bill, so the PO number can stay empty
  else { row[0] = item.orderId; row[1] = item.stepCode; row[2] = at; }
  (PUR_FIELDS_[item.stepCode] || []).forEach(f => {
    const val = str_((p.fields || {})[f.col]);
    if (f.required && !val) throw new Error('Fill: ' + f.label);
    if (f.options && f.options.indexOf(val) < 0) throw new Error('Choose: ' + f.label);
    if (f.type === 'rate' && val && !(Number(val) >= 0)) throw new Error('Write a number: ' + f.label);
    const at_ = head.findIndex(x => x.indexOf(f.h) >= 0);
    row[at_ >= 0 ? at_ : f.col.charCodeAt(0) - 65] = f.type === 'rate' && val ? Number(val) : text_(val, 200);
  });
  const stk = purStock_(p, item);
  if (stk) {
    const c = head.findIndex(x => x.indexOf('remark') >= 0); row[c >= 0 ? c : 6] = plain_(stk.note, 400);
    // The entry number comes from the order: if the step is sent again after an error, the same goods are not added twice
    const log = stockLog_();
    stk.list.forEach((z, i) => {
      const id = 'S' + item.orderId + '-' + (i + 1), old = log.filter(x => x.id === id || x.id.indexOf(id + '.') === 0);
      if (old.some(x => !x.c && x.n === z.x.n && Math.abs(x.q - z.t.q) < 1e-6)) return;
      stockPut_(u, z.x, z.t, ['Inward ' + item.orderId, item.po, item.customer].filter(String).join(' · '), 'In', at, old.length ? id + '.' + old.length : id);
    });
  }
  const cell = bill ? null : tab_('purchase', 'FMS').getRange(item._row, item._ac + 1), typed = cell && !cell.getFormula();
  sh.appendRow(row);
  if (typed) cell.setValue(at);
  const s = purSnap_(); s.open = s.open.filter(x => x !== item);
  snapSaved_('pur', true);
  // Tell the next person now
  try {
    SpreadsheetApp.flush(); delete TABLES_._pur;
    const m = purModel_(), r = m.orders.find(o => str_(o[m.C.id]) === item.orderId), t = r && turn_(r, m.steps), told = bigGet_('fp');
    if (t && !t.end && !t.wait && told && !(told[item.orderId] >= t.i)) {
      told[item.orderId] = t.i; bigPut_('fp', told);
      noteTurn_(r._st, t, item.orderId, item.customer, (r._st[t.last] || {}).code !== item.stepCode ? null : { email: u.email, name: u.role === 'admin' ? giver_(u) : u.name }, null);
    }
  } catch (e) { Logger.log('note: ' + e.message); }
  return home_(u);
}

function fmsBoard_() {
  const m = fmsSnap_(), pending = fmsPending_();
  const open = {}; pending.forEach(x => open[x.orderId] = 1);
  return {
    steps: m.steps.map(s => {
      const l = pending.filter(x => x.stepCode === s.code);
      return { code: s.code, name: s.name, doer: s.doerName, pending: l.length, delayed: l.filter(x => x.delayed).length };
    }),
    pending: pending.slice().sort((a, b) => b.delayHrs - a.delayHrs),
    totals: { open: Object.keys(open).length, orders: m.orders },
    otd: m.otd || [], more: m.more || [], target: Number(CONFIG.OTD_TARGET) || 90
  };
}

// ---------------- Notifications ----------------
// "Your turn" messages. Kept per person in Script Properties (last 25) and shown in the app; phones that allowed it also get a real notification.
// FMS: when a step is done, the doer of the next step is told. Tasks: told when admin gives one. Every working day at 7:00: today's checklist and everything pending.
// Work done outside the app (sheet, forms, Data Studio) is noticed when the sheet is read again: about a minute while someone has the app open, else 5 minutes.
let NOTE_OUT_ = [], FMS_NEW_ = null;
function props_() { return PropertiesService.getScriptProperties(); }
/** A map too long for one property (9 KB) is kept in parts */
function bigGet_(k) { const p = props_(), n = Number(p.getProperty(k + '_n') || 0); if (!n) return null; let s = ''; for (let i = 0; i < n; i++) s += p.getProperty(k + '_' + i) || ''; try { return JSON.parse(s); } catch (e) { return null; } }
function bigPut_(k, o) { const p = props_(), s = JSON.stringify(o), n = Math.ceil(s.length / 8000); for (let i = 0; i < n; i++) p.setProperty(k + '_' + i, s.slice(i * 8000, (i + 1) * 8000)); p.setProperty(k + '_n', String(n)); }
function notes_(email) { try { return JSON.parse(props_().getProperty('nt_' + email) || '[]'); } catch (e) { return []; } }
function note_(email, kind, title, body) {
  const e = main_(email); if (!e || e.indexOf('@') < 0) return;
  const n = { i: Utilities.getUuid().slice(0, 8), at: Date.now(), k: kind, t: str_(title).slice(0, 90), b: str_(body).slice(0, 260) };
  const l = [n].concat(notes_(e)).slice(0, 25), size = () => JSON.stringify(l).replace(/[^\x00-\x7f]/g, 'xxx').length;
  while (l.length > 1 && size() > 8500) l.pop();
  props_().setProperty('nt_' + e, JSON.stringify(l));
  NOTE_OUT_.push({ e: e, n: n });
}
/** The one step where the order is waiting = the first step that is not done. no: payment is "No", so it stays there until "Yes".
 *  wait: nothing to do or tell yet. A step without a planned date is passed over only when a later step is already done. */
function turn_(r, steps) {
  const done = s => !!str_(r[s.actual]); let last = -1, prev = -1; steps.forEach((s, i) => { if (done(s)) last = i; });
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i], nx = steps[i + 1], no = !s.stk && low_(r[s.actual + 1]) === 'no' && !(nx && done(nx)), pl = asDate_(r[s.planned]);
    if (done(s) && !no) { prev = i; continue; }
    if (!pl && last > i) continue;
    return { i: i, last: prev, no: no && !!pl, wait: no || !pl, pl: pl ? dt_(pl) : '' };
  }
  return { end: true };
}
/** "2026-12-28 17:30" -> " Planned time: 28 Dec, 5:30 pm." */
function planText_(pl) {
  const m = /^\d+-(\d+)-(\d+) (\d+):(\d+)/.exec(pl || ''); if (!m) return '';
  const h = Number(m[3]);
  return ' Planned time: ' + Number(m[2]) + ' ' + 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[m[1] - 1] + ', ' + (h % 12 || 12) + ':' + m[4] + (h < 12 ? ' am' : ' pm') + (asDate_(pl).getTime() < Date.now() ? ' (already late).' : '.');
}
function noteTurn_(steps, t, order, cust, by, need) {
  const nice = x => str_(x).replace(/\s*\?+$/, ''), by_ = planText_(t.pl), s = steps[t.i], what = order + (cust ? ' · ' + cust : '');
  if (t.last < 0) return note_(s.doerEmail, 'f', 'New order: ' + nice(s.name), what + '. This is the first step. Now it is your turn.' + by_);
  const p = steps[t.last], own = by ? by.email === s.doerEmail : p.doerEmail === s.doerEmail;
  note_(s.doerEmail, 'f', 'Your turn: ' + nice(s.name), (own ? 'You have done ' : (by ? by.name : p.doerName || 'The team') + ' has done ') + nice(p.name) + ' for ' + what + '. ' + (need ? needText_(need) + ' ' : '') + 'Now you have to do: ' + nice(s.name) + '.' + by_);
}
/** Just after a step was saved in the app: tell the next person at once (the save already holds the lock) */
function noteStep_(u, item, steps, need) {
  try {
    if (!steps[0] || steps[0].actual === undefined) return;                 // an older picture: the next reading of the sheet tells it
    SpreadsheetApp.flush();
    const r = tab_('o2d', 'FMS').getRange(item._row, 1, 1, Math.max.apply(null, steps.map(s => s.actual)) + 2).getValues()[0], t = turn_(r, steps), m = bigGet_('ft');
    if (str_(r[item._id]) !== item.orderId || t.end || t.wait || !m || m[item.orderId] >= t.i) return;
    m[item.orderId] = t.i; bigPut_('ft', m);
    noteTurn_(steps, t, item.orderId, item.customer, (steps[t.last] || {}).code !== item.stepCode ? null : { email: u.email, name: u.role === 'admin' ? giver_(u) : u.name }, need);
  } catch (e) { Logger.log('note: ' + e.message); }
}
/** Admin gave a task: the employee is told. Tasks of the EA are not told (the EA follows them up). */
function noteTask_(u, name, task, due, by) {
  try {
    const b = directory_().byEmail, e = Object.keys(b).find(k => same_(b[k].delName, name));
    if (e && e !== u.email) note_(e, 'd', 'New task from ' + by, str_(task).slice(0, 180) + ' · Due ' + str_(due).slice(0, 10).split('-').reverse().join('/'));
  } catch (x) { Logger.log('note: ' + x.message); }
}
/** The morning reminder, once a working day from 7:00: today's checklist, waiting FMS steps, tasks from admin, and what is still pending */
function noteDay_() {
  const h = new Date().getHours(), day = today_(), p = props_();
  if (h < 7 || h > 18 || p.getProperty('day_note') === day) return;
  const chk = chkSnap_(), fms = allPending_(), del = delOpen_(); if (!chk.some(x => x.d === day)) return;      // holiday: nothing is planned
  p.setProperty('day_note', day);
  const by = {}, of = e => by[e] = by[e] || { t: [], o: 0, f: [], l: 0, d: [], dl: 0 }, who = directory_().byEmail;
  chk.forEach(x => { if (x.a || !x.e) return; if (x.d === day) of(x.e).t.push(x.t); else if (!isAttTask_(x.t) || !CONFIG.ATTENDANCE_TICKS_CHECKLIST || !(who[x.e] || {}).attId) of(x.e).o++; });
  fms.forEach(x => { if (x.doerEmail && !x.ci) { const o = of(x.doerEmail); o.f.push(x.orderId + ' ' + x.step); if (x.delayed) o.l++; } });
  Object.keys(who).forEach(e => { if (who[e].delName) del.forEach(x => { if (byAdmin_(x.by) && same_(x.name, who[e].delName)) { const o = of(e); o.d.push(x.task); if (x.due < day) o.dl++; } }); });
  const n = (k, w) => k + ' ' + w + (k === 1 ? '' : 's'), list = l => l.slice(0, 3).map(x => str_(x).replace(/\s+/g, ' ').slice(0, 45)).join(', ') + (l.length > 3 ? ' and ' + (l.length - 3) + ' more' : '');
  // Weekly work: told on its own day, and once a week what is still to come
  const wk = {}, w = weekSpan_(), first = p.getProperty('week_note') !== w.mon, dn = d => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(d + 'T12:00:00Z').getUTCDay()]; if (first) p.setProperty('week_note', w.mon);
  CHK_WEEK_.forEach(x => { if (x.a || !x.e || x.d < day || x.d > w.sun) return; const o = wk[x.e] = wk[x.e] || { t: [], n: [], f: {} }; if (x.d === day) { o.t.push(x.t); o.f[x.f] = 1; } else o.n.push(str_(x.t).replace(/\s+/g, ' ').slice(0, 45) + ' (' + dn(x.d) + ')'); });
  Object.keys(by).forEach(e => { const o = by[e];
    if (o.d.length) note_(e, 'd', n(o.d.length, 'task') + ' from admin still open', (o.dl ? o.dl + ' late. ' : '') + list(o.d));
    if (o.f.length) note_(e, 'f', 'FMS: ' + n(o.f.length, 'step') + ' waiting for you', (o.l ? o.l + ' late. ' : '') + list(o.f));
    if (o.t.length || o.o) note_(e, 'c', o.t.length ? 'Today: ' + n(o.t.length, 'checklist task') : 'Checklist: ' + n(o.o, 'task') + ' pending', [list(o.t), o.o ? 'Pending from earlier days: ' + o.o : ''].filter(String).join('. '));
  });
  Object.keys(wk).forEach(e => { const o = wk[e], f = Object.keys(o.f);
    if (first && o.n.length) note_(e, 'c', 'Coming this week', o.n.slice(0, 4).join(', ') + (o.n.length > 4 ? ' and ' + (o.n.length - 4) + ' more' : ''));
    if (o.t.length) note_(e, 'c', (f.length === 1 ? f[0] : 'Weekly') + ' work today', list(o.t));
  });
}
/** Attendance reminder, once a working day from 19:00 (before the automatic check OUT): who is still checked in, who has no entry; admins get the summary */
function noteAtt_() {
  const day = today_(), p = props_();
  if (new Date().getHours() !== 19 || p.getProperty('att_note') === day) return;
  const D = directory_(), all = attToday_(), set = attSettings_(), off = !chkSnap_().some(x => x.d === day), told = {}, sum = { in: [], no: [], late: 0, n: 0 };
  p.setProperty('att_note', day);
  const st = {}; D.attList.forEach(a => {
    if (!a.active) return;
    const s = summarise_(all.filter(e => same_(e.id, a.id)), set.lateAfter); st[low_(a.id)] = s; sum.n++;
    if (!s.entries.length) sum.no.push(a.name); else { if (s.state === 'in') sum.in.push(a.name); if (s.late) sum.late++; }
  });
  Object.keys(D.byEmail).forEach(k => {
    const x = D.byEmail[k], s = x.attId && st[low_(x.attId)], e = main_(k); if (!s || told[e]) return;
    if (s.state === 'in') { told[e] = 1; note_(e, 'a', 'Remember to Check OUT', 'You checked in at ' + s.firstIn + '. Tap Check OUT before you leave the office.'); }
    else if (!s.entries.length && !off) { told[e] = 1; note_(e, 'a', 'No attendance today', 'You have not checked in today. If you are in the office, open the app and tap Check IN.'); }
  });
  if (off && !all.length) return;                             // Sunday or holiday, nobody came
  const list = l => l.slice(0, 6).join(', ') + (l.length > 6 ? ' and ' + (l.length - 6) + ' more' : '');
  (CONFIG.ADMIN_EMAILS || []).map(main_).filter((e, i, l) => l.indexOf(e) === i).forEach(e => note_(e, 'a', 'Attendance today: ' + (sum.n - sum.no.length) + ' of ' + sum.n + ' came',
    [sum.late ? 'Late: ' + sum.late : '', sum.in.length ? 'Not checked out: ' + list(sum.in) : 'Everybody has checked out', sum.no.length && !off ? 'No entry: ' + list(sum.no) : ''].filter(String).join('. ')));
}
/** After the sheets were read again: what is new since the last look? The first look only remembers, it tells nobody. */
function noteScan_() {
  const o2d = FMS_NEW_, pur = PUR_NEW_; FMS_NEW_ = PUR_NEW_ = null;
  noteScanOne_(o2d, 'ft'); noteScanOne_(pur, 'fp');
}
function noteScanOne_(f, key) {
  if (!f) return;
  const lock = LockService.getScriptLock(); if (!lock.tryLock(4000)) return;
  try {
    const old = bigGet_(key), m = {}, tell = [];
    f.orders.forEach(o => {
      if (o.t.end) return;
      const was = old && old[o.id] !== undefined ? old[o.id] : -1;
      m[o.id] = Math.max(was, o.t.wait ? o.t.last : o.t.i);                // never back: an older picture must not tell twice
      if (old && !o.t.wait && o.t.i > was) tell.push(o);
    });
    if (JSON.stringify(m) !== JSON.stringify(old)) bigPut_(key, m);
    tell.forEach(o => noteTurn_(o.steps || f.steps, o.t, o.id, o.cust, null, o.need));
  } finally { lock.releaseLock(); }
}

// ---------------- Phone notifications (Web Push: RFC 8291 + 8292) ----------------
// The text is encrypted for that one phone; Google / Apple only pass it on. The keys are made here once and never leave Script Properties.
const N_ = h => BigInt('0x' + h), Z_ = BigInt(0), I_ = BigInt(1);
const EC_ = { p: N_('ffffffff00000001000000000000000000000000ffffffffffffffffffffffff'), n: N_('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
  b: N_('5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b'),
  g: [N_('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'), N_('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')] };
function mod_(a, m) { const r = a % m; return r < Z_ ? r + m : r; }
function inv_(a, m) { let r0 = m, r1 = mod_(a, m), t0 = Z_, t1 = I_; while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [t0, t1] = [t1, t0 - q * t1]; } return mod_(t0, m); }
/** k x point (Jacobian coordinates: only one slow division at the end) */
function ecMul_(k, P) {
  const p = EC_.p, two = BigInt(2), three = BigInt(3), four = BigInt(4), eight = BigInt(8);
  const dbl = A => { if (!A || !A[1]) return null; const z2 = A[2] * A[2] % p, y2 = A[1] * A[1] % p, s = four * A[0] * y2 % p, m = mod_(three * (A[0] - z2) * (A[0] + z2), p), x = mod_(m * m - two * s, p);
    return [x, mod_(m * (s - x) - eight * y2 * y2, p), two * A[1] * A[2] % p]; };
  const add = A => { if (!A) return [P[0], P[1], I_]; const z2 = A[2] * A[2] % p, h = mod_(P[0] * z2 - A[0], p), r = mod_(P[1] * z2 * A[2] - A[1], p);
    if (!h) return r ? null : dbl(A); const h2 = h * h % p, h3 = h2 * h % p, v = A[0] * h2 % p, x = mod_(r * r - h3 - two * v, p); return [x, mod_(r * (v - x) - A[1] * h3, p), A[2] * h % p]; };
  let A = null; for (const c of k.toString(2)) { A = dbl(A); if (c === '1') A = add(A); }
  const z = inv_(A[2], p), zz = z * z % p; return [A[0] * zz % p, A[1] * zz * z % p];
}
function hex_(b) { return b.map(x => ('0' + (x & 255).toString(16)).slice(-2)).join(''); }
function big_(b) { return N_(hex_(b)); }
function b32_(n) { const h = ('0'.repeat(64) + n.toString(16)).slice(-64), o = []; for (let i = 0; i < 64; i += 2) o.push(parseInt(h.substr(i, 2), 16)); return o; }
function sgn_(b) { return b.map(x => x << 24 >> 24); }                       // Apps Script wants bytes from -128 to 127
function txt_(s) { return unescape(encodeURIComponent(s)).split('').map(c => c.charCodeAt(0)); }
function sha_(b) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sgn_(b)).map(x => x & 255); }
function mac_(key, b) { return Utilities.computeHmacSha256Signature(sgn_(b), sgn_(key)).map(x => x & 255); }
function b64_(b) { return Utilities.base64EncodeWebSafe(sgn_(b)).replace(/=+$/, ''); }
function un64_(s) { s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Array.from(Utilities.base64Decode(s)).map(x => x & 255); }
function rand_() { return sha_(txt_([1, 2, 3, 4].map(() => Utilities.getUuid()).join('') + Date.now())); }
function key1_() { let k; do { k = big_(rand_()); } while (!k || k >= EC_.n); return k; }
function pub_(P) { return [4].concat(b32_(P[0]), b32_(P[1])); }
function sign_(d, text) {
  const e = big_(sha_(txt_(text))), n = EC_.n; let r, s;
  do { const k = mod_(big_(mac_(b32_(d), rand_().concat(b32_(e)))), n); if (!k) continue; r = mod_(ecMul_(k, EC_.g)[0], n); s = mod_(inv_(k, n) * (e + r * d), n); } while (!r || !s);
  return b32_(r).concat(b32_(s));
}
/** AES-128-GCM for one short message */
function gcm_(key, iv, data) {
  const xt = a => (a << 1 ^ (a & 128 ? 27 : 0)) & 255, S = new Array(256); let a = 1, c = 1;
  do { a = a ^ xt(a); c ^= c << 1; c ^= c << 2; c ^= c << 4; c &= 255; if (c & 128) c ^= 9; const q = c ^ (c << 1 | c >> 7) ^ (c << 2 | c >> 6) ^ (c << 3 | c >> 5) ^ (c << 4 | c >> 4); S[a] = (q ^ 99) & 255; } while (a !== 1); S[0] = 99;
  const w = key.slice(); let rc = 1;
  for (let i = 16; i < 176; i += 4) { let t = w.slice(i - 4, i); if (i % 16 === 0) { t = [S[t[1]] ^ rc, S[t[2]], S[t[3]], S[t[0]]]; rc = xt(rc); } for (let j = 0; j < 4; j++) w[i + j] = w[i + j - 16] ^ t[j]; }
  const aes = b => { let s = b.map((x, i) => x ^ w[i]);
    for (let r = 1; r < 11; r++) { const t = []; for (let i = 0; i < 16; i++) t[i] = S[s[(i + 4 * (i % 4)) % 16]];
      if (r < 10) for (let i = 0; i < 16; i += 4) { const z = t.slice(i, i + 4), q = z[0] ^ z[1] ^ z[2] ^ z[3]; for (let j = 0; j < 4; j++) t[i + j] = z[j] ^ q ^ xt(z[j] ^ z[(j + 1) % 4]); }
      s = t.map((x, i) => x ^ w[r * 16 + i]); } return s; };
  const ctr = n => aes(iv.concat([n >> 24 & 255, n >> 16 & 255, n >> 8 & 255, n & 255])), out = [];
  for (let i = 0; i < data.length; i += 16) { const k = ctr(2 + i / 16); data.slice(i, i + 16).forEach((x, j) => out.push(x ^ k[j])); }
  const H = big_(aes(new Array(16).fill(0))), R = BigInt(225) << BigInt(120);
  const mul = x => { let z = Z_, v = H; for (let i = 127; i >= 0; i--) { if (x >> BigInt(i) & I_) z ^= v; v = v & I_ ? (v >> I_) ^ R : v >> I_; } return z; };
  let y = Z_; for (let i = 0; i < out.length; i += 16) { const b = out.slice(i, i + 16); while (b.length < 16) b.push(0); y = mul(y ^ big_(b)); }
  y = mul(y ^ BigInt(out.length * 8));
  const t = b32_(y).slice(16), k1 = ctr(1); return out.concat(t.map((x, i) => x ^ k1[i]));
}
/** The message in the form a phone's browser can open (aes128gcm) */
function seal_(sub, text) {
  const ua = un64_(sub.k), auth = un64_(sub.a), d = key1_(), me = pub_(ecMul_(d, EC_.g)), salt = rand_().slice(0, 16);
  const z = b32_(ecMul_(d, [big_(ua.slice(1, 33)), big_(ua.slice(33))])[0]);
  const ikm = mac_(mac_(auth, z), txt_('WebPush: info\0').concat(ua, me, [1])), prk = mac_(salt, ikm);
  const cek = mac_(prk, txt_('Content-Encoding: aes128gcm\0').concat([1])).slice(0, 16), iv = mac_(prk, txt_('Content-Encoding: nonce\0').concat([1])).slice(0, 12);
  return salt.concat([0, 0, 16, 0, 65], me, gcm_(cek, iv, txt_(text).concat([2])));
}
/** Our own key pair, made once */
function pushKeys_() {
  const p = props_(); if (p.getProperty('push_pub')) return;
  const d = key1_(); p.setProperty('push_key', b64_(b32_(d))); p.setProperty('push_pub', b64_(pub_(ecMul_(d, EC_.g))));
}
function pushAuth_(origin) {
  const k = 'vapid_' + origin.slice(8, 60), old = cache_().get(k); if (old) return old;
  const p = props_(), part = o => b64_(txt_(JSON.stringify(o)));
  const t = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: str_(CONFIG.APP_URL) || 'https://systems934.github.io/robust-app/' });
  const h = 'vapid t=' + t + '.' + b64_(sign_(big_(un64_(p.getProperty('push_key'))), t)) + ', k=' + p.getProperty('push_pub');
  cache_().put(k, h, 21000); return h;
}
const PUSH_HOSTS_ = /^https:\/\/([a-z0-9-]+\.)*(googleapis\.com|google\.com|push\.apple\.com|notify\.windows\.com|push\.services\.mozilla\.com)\/\S+$/i;
function pushId_(endpoint) { return 'ps_' + hex_(sha_(txt_(endpoint))).slice(0, 24); }
/** This phone wants notifications for this person. A phone has one owner: the last login. */
function pushOn_(u, p) {
  const s = p.sub || {}, k = s.keys || {}, e = str_(s.endpoint), pt = un64_(k.p256dh || '');
  if (e.length > 1500 || !PUSH_HOSTS_.test(e) || pt.length !== 65 || pt[0] !== 4 || un64_(k.auth || '').length !== 16) throw new Error('This phone cannot get notifications');
  const x = big_(pt.slice(1, 33)), y = big_(pt.slice(33)), q = EC_.p;
  if (x >= q || y >= q || mod_(y * y - x * x * x + BigInt(3) * x - EC_.b, q)) throw new Error('This phone cannot get notifications');
  props_().setProperty(pushId_(e), JSON.stringify({ e: u.email, u: e, k: k.p256dh, a: k.auth, l: p.lang === 'hi' ? 'hi' : '' }));
  return true;
}
function pushOff_(u, p) { const k = pushId_(str_(p.endpoint)), v = props_().getProperty(k); if (v && JSON.parse(v).e === u.email) props_().deleteProperty(k); return true; }
function pushTest_(u) {
  NOTE_OUT_.push({ e: u.email, n: { i: 'test', at: Date.now(), k: 'f', t: 'Notifications are working', b: 'ROBUST will tell you here when it is your turn.' } });
  const n = pushSend_(), last = cache_().get('push_last');
  if (!n) throw new Error(pushPhones_(u.email) ? 'Google or Apple did not take the message (' + (last || 'no answer') + ')' : 'No phone is registered for ' + u.email);
  return n;
}
function pushPhones_(email) { const a = props_().getProperties(); return Object.keys(a).filter(k => k.indexOf('ps_') === 0 && (!email || JSON.parse(a[k]).e === email)).length; }
/** English texts of the sheets in Hindi, with Google's own translator. '' = not translated (the app then shows the English). */
function hindi_(list) {
  const c = cache_(), want = list.map(x => str_(x).replace(/\s+/g, ' ').slice(0, 400)), key = x => 'hi_' + hex_(sha_(txt_(x))).slice(0, 32);
  const have = want.length ? c.getAll(want.map(key)) : {}, out = {}, todo = [];
  want.forEach(x => { const h = have[key(x)]; if (h) out[x] = h; else if (x && todo.indexOf(x) < 0) todo.push(x); });
  const tr = x => LanguageApp.translate(x, 'en', 'hi');
  try {
    for (let i = 0; i < todo.length; i += 10) {                       // ten lines in one go: faster and fewer calls
      const part = todo.slice(i, i + 10); let got = part.length > 1 ? str_(tr(part.join('\n'))).split('\n') : [tr(part[0])];
      if (got.length !== part.length) got = part.map(tr);
      const save = {}; part.forEach((x, j) => { const h = str_(got[j]); if (h) { out[x] = h; save[key(x)] = h; } });
      c.putAll(save, 21600);
    }
  } catch (e) { Logger.log('Hindi: ' + e.message); }                  // daily limit or no service: English stays
  return want.map(x => out[x] || '');
}
/** Sends what was collected during this request. Never stops the save itself. Returns how many phones took it. */
function pushSend_() {
  const out = NOTE_OUT_; NOTE_OUT_ = []; if (!out.length) return 0;
  try {
    const p = props_(), all = p.getProperties(), by = {}, req = [], keys = []; if (!all.push_pub) return 0;
    out.forEach(x => (by[x.e] = by[x.e] || []).push(x.n));
    Object.keys(all).forEach(k => {
      if (k.indexOf('ps_') !== 0) return;
      const s = JSON.parse(all[k]), l = by[s.e]; if (!l) return;
      let msg = l.length <= 3 ? l : [{ i: l[0].i, k: l[0].k, t: l.length + ' new things for you', b: l.slice(0, 3).map(n => n.t).join(', ') + '…' }];
      if (s.l === 'hi') { const h = hindi_([].concat.apply([], msg.map(n => [n.t, n.b]))); msg = msg.map((n, i) => ({ i: n.i, k: n.k, t: h[2 * i] || n.t, b: h[2 * i + 1] || n.b })); }
      msg.forEach(n => {
        req.push({ url: s.u, method: 'post', contentType: 'application/octet-stream', muteHttpExceptions: true, payload: sgn_(seal_(s, JSON.stringify({ i: n.i, k: n.k, t: n.t, b: n.b }))),
          headers: { TTL: '86400', Urgency: 'high', 'Content-Encoding': 'aes128gcm', Authorization: pushAuth_(s.u.match(/^https:\/\/[^\/]+/)[0]) } });
        keys.push(k);
      });
    });
    if (!req.length) return 0;
    const codes = UrlFetchApp.fetchAll(req).map(r => r.getResponseCode());
    codes.forEach((c, i) => { if (c === 404 || c === 410) p.deleteProperty(keys[i]); });      // the app was removed from that phone
    cache_().put('push_last', codes.join(','), 21600);
    return codes.filter(c => c >= 200 && c < 300).length;
  } catch (e) { cache_().put('push_last', 'error: ' + e.message.slice(0, 80), 21600); return 0; }
}

// ---------------- Dashboard (admin) ----------------
function dashRanges_() {
  const n = new Date(), add = (d, k) => { const x = new Date(d); x.setDate(x.getDate() + k); return x; }, mon = add(n, -((n.getDay() + 6) % 7)), t = ymd_(n);
  return { today: { from: t, to: t }, week: { from: ymd_(mon), to: t }, lastweek: { from: ymd_(add(mon, -7)), to: ymd_(add(mon, -1)) }, month: { from: t.slice(0, 8) + '01', to: t } };
}
/** Today, this week, last week and this month together: the sheets are read once, so the app can switch without waiting */
function dashAll_(u, ranges) {
  ranges = dashRanges_();                                     // the server's own dates (all admins share this)
  const names = Object.keys(ranges);
  chkRows_(names.map(k => ranges[k].from).sort()[0], today_());
  const out = { mis: {}, span: {} };
  names.forEach(k => {
    const d = dashboard_(u, ranges[k]);
    out.mis[k] = d.mis; out.span[k] = { from: d.from, to: d.to, days: d.days };
    delete d.mis; out.base = d;
  });
  Object.assign(out.base, overview_());
  return out;
}
/** Admin overview: what every person still has to do, the checklist of the last 7 days, and what was done today */
function workPeople_() {
  const D = directory_(), byDel = {}, people = {};
  const nameOf = e => { const x = D.byEmail[e]; return x ? (x.attName || x.chkName || x.name) : e; };
  Object.keys(D.byEmail).forEach(k => { const n = low_(D.byEmail[k].delName); if (n && !byDel[n]) byDel[n] = k; });
  const delName = n => { const e = byDel[low_(n)]; return e ? nameOf(e) : str_(n); };
  const add = (name, item) => { const n = str_(name) || 'No name', k = low_(n); (people[k] || (people[k] = { name: n, items: [] })).items.push(item); };
  chkSnap_().forEach(x => { if (!x.a) add(nameOf(x.e), { k: 'c', t: x.t, p: x.p || x.d }); });
  delOpen_().forEach(x => add(delName(x.name), { k: 'd', t: x.task.slice(0, 200), p: x.due }));
  allPending_().filter(x => !x.ci).forEach(x => add(x.doerEmail && D.byEmail[x.doerEmail] ? nameOf(x.doerEmail) : x.doerName, { k: 'f', t: x.step, s: x.customer + ' · ' + x.orderId, p: x.planned }));
  return people;
}
function overview_() {
  const t = today_(), D = directory_(), byDel = {}, people = workPeople_(), feed = [];
  const nameOf = e => { const x = D.byEmail[e]; return x ? (x.attName || x.chkName || x.name) : e; };
  Object.keys(D.byEmail).forEach(k => { const n = low_(D.byEmail[k].delName); if (n && !byDel[n]) byDel[n] = k; });
  const delName = n => { const e = byDel[low_(n)]; return e ? nameOf(e) : str_(n); };

  const days = {}, from = new Date(); from.setDate(from.getDate() - 6);
  for (let i = 0; i < 7; i++) { const d = new Date(from); d.setDate(d.getDate() + i); days[day_(d)] = { d: day_(d), p: 0, n: 0 }; }
  const c = CHK_C_, first = Object.keys(days).sort()[0], month = dashRanges_().month.from;
  const log = [];                                             // checklist of the last 7 days: planned and actual date of every task
  let chk = 0, del = 0, fms = 0;
  chkRows_(first < month ? first : month, t).forEach(r => {
    const pd = days[day_(r[c.planned])], ac = r[c.actual], done = !!str_(ac);
    const today = done && day_(ac) === t;
    if (pd) { pd.p++; if (done) pd.n++; }
    if (pd || today) log.push({ n: nameOf(r[c.email]), t: str_(r[c.task]), p: dt_(r[c.planned]), a: done ? dt_(ac) : '' });
    if (today) { chk++; feed.push({ h: hm_(ac), n: nameOf(r[c.email]), k: 'c', t: str_(r[c.task]), p: dt_(r[c.planned]), a: dt_(ac) }); }
  });
  const fm = fmsModel_();
  fm.orders.forEach(r => fm.steps.forEach(s => {
    const ac = asDate_(r[s.actual]); if (!ac || day_(ac) !== t) return;
    fms++; feed.push({ p: dt_(asDate_(r[s.planned])), a: dt_(ac), h: hm_(ac), n: s.doerEmail && D.byEmail[s.doerEmail] ? nameOf(s.doerEmail) : s.doerName, k: 'f', t: s.name + ' · ' + str_(r[fm.C.cust]) });
  }));
  purEach_((s, r, m) => {
    const ac = asDate_(r[s.actual]); if (!ac || day_(ac) !== t) return;
    fms++; feed.push({ p: dt_(asDate_(r[s.planned])), a: dt_(ac), h: hm_(ac), n: s.doerEmail && D.byEmail[s.doerEmail] ? nameOf(s.doerEmail) : s.doerName, k: 'f', t: s.name + ' · ' + str_(r[m.C.cust]) });
  });
  const dt = table_('delegation', 'Master'), cOn = dt.c('Completed On');
  if (cOn >= 0) dt.rows.forEach(r => {
    if (low_(r[dt.c('Status')]) !== 'completed' || day_(r[cOn]) !== t) return;
    del++; feed.push({ p: day_(r[dt.c('Latest Revision')] || r[dt.c('First Date')]), a: dt_(asDate_(r[cOn])), h: hm_(r[cOn]), n: delName(r[dt.c('Name')]), k: 'd', t: str_(r[dt.c('Task')]).slice(0, 200) });
  });
  return {
    work: Object.keys(people).map(k => people[k]),
    log: log.sort((a, b) => a.p < b.p ? 1 : -1).slice(0, 1200),
    trend: Object.keys(days).sort().map(k => days[k]),
    did: { chk: chk, del: del, fms: fms, feed: feed.sort((a, b) => a.h < b.h ? 1 : -1).slice(0, 60) }
  };
}
function dashboard_(u, p) {
  const now = new Date(), t = today_();
  let from = str_(p.from), to = str_(p.to);
  if (!from || !to) { const m = new Date(now); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); from = day_(m); to = t; }
  if (to > t) to = t;
  const D = directory_(), set = attSettings_();

  // Attendance today (Day View)
  const todays = attToday_();
  const attRows = D.attList.filter(a => a.active).map(a => {
    const sm = summarise_(todays.filter(e => same_(e.id, a.id)), set.lateAfter);
    const status = !sm.entries.length ? 'No entry' : sm.state === 'in' ? 'In office' : sm.auto ? 'Auto out' : 'Checked out';
    return { name: a.name, status: status, inTime: sm.firstIn, outTime: sm.lastOut, hours: sm.hours, late: sm.late, auto: sm.auto, selfie: sm.selfieIn, map: sm.mapIn };
  });

  // Checklist today
  const cc = CHK_C_, ctRows = chkRows_(from < t ? from : t, t);
  let due = 0, done = 0;
  ctRows.forEach(r => { if (day_(r[cc.planned]) === t) { due++; if (str_(r[cc.actual])) done++; } });

  // Delegation open
  const dt = table_('delegation', 'Master');
  const open = dt.rows.filter(r => str_(r[dt.c('Task ID')]) && delIsOpen_(r[dt.c('Status')])).map(r => delOut_(dt, r));

  // Scores for the period
  const mis = {};
  const P = (key, name) => mis[key] || (mis[key] = { name: name, chk: { p: 0, d: 0, ot: 0 }, del: { p: 0, d: 0, ot: 0 }, fms: { p: 0, d: 0, ot: 0 }, att: { p: 0, l: 0 } });
  const byEmail = D.byEmail, byDel = {};
  Object.keys(byEmail).forEach(k => { const n = low_(byEmail[k].delName); if (n && !byDel[n]) byDel[n] = k; });
  const keyOfEmail = e => { const x = byEmail[e]; return x ? (x.attId || x.email) : e; };
  const nameOfEmail = e => { const x = byEmail[e]; return x ? (x.attName || x.chkName || x.name) : e; };
  ctRows.forEach(r => {
    const pd = day_(r[cc.planned]); if (!pd || pd < from || pd > to) return;
    const e = chkEmail_(cc, r); if (!e) return;
    const m = P(keyOfEmail(e), nameOfEmail(e)); m.chk.p++;
    const ac = r[cc.actual];
    if (str_(ac)) { m.chk.d++; if (day_(ac) <= pd) m.chk.ot++; }
  });
  dt.rows.forEach(r => {
    const fd = day_(r[dt.c('First Date')]); if (!fd || fd < from || fd > to) return;
    const nm = str_(r[dt.c('Name')]); if (!nm) return;
    const e = byDel[low_(nm)];
    const m = P(e ? keyOfEmail(e) : 'del:' + low_(nm), e ? nameOfEmail(e) : nm); m.del.p++;
    if (low_(r[dt.c('Status')]) === 'completed') { m.del.d++; if (!(Number(r[dt.c('Total Revisions')]) > 0)) m.del.ot++; }
  });
  const fm = fmsModel_();
  fm.orders.forEach(r => fm.steps.forEach(s => {
    const pl = asDate_(r[s.planned]); if (!pl || !s.doerEmail || (r._ci && s === fm.steps[fm.steps.length - 1])) return;      // customer issue: the dispatch is not counted
    const pd = day_(pl); if (pd < from || pd > to) return;
    const m = P(keyOfEmail(s.doerEmail), nameOfEmail(s.doerEmail)); m.fms.p++;
    const ac = asDate_(r[s.actual]); if (ac) { m.fms.d++; if (ac <= pl) m.fms.ot++; }
  }));
  // Purchase steps count in the person's FMS score, and are kept apart too for the score of the Purchase FMS
  purEach_((s, r) => {
    const pl = asDate_(r[s.planned]); if (!pl || !s.doerEmail) return;
    const pd = day_(pl); if (pd < from || pd > to) return;
    const m = P(keyOfEmail(s.doerEmail), nameOfEmail(s.doerEmail)), q = m.pur || (m.pur = { p: 0, d: 0, ot: 0 }), ac = asDate_(r[s.actual]);
    m.fms.p++; q.p++; if (ac) { m.fms.d++; q.d++; if (ac <= pl) { m.fms.ot++; q.ot++; } }
  });
  const at = table_('attendance', 'Attendance');
  const firstIns = {};
  at.rows.forEach(r => {
    const d = day_(r[at.c('Date')] || r[at.c('Timestamp')]); if (d < from || d > to || str_(r[at.c('Type')]).toUpperCase() !== 'IN' || !dayCounts_(d, r, at)) return;
    const k = str_(r[at.c('Employee ID')]) + '|' + d;
    const tm = r[at.c('Time')] instanceof Date ? hm_(r[at.c('Time')]) : str_(r[at.c('Time')]).slice(0, 5);
    if (!firstIns[k] || tm < firstIns[k].tm) firstIns[k] = { id: str_(r[at.c('Employee ID')]), name: str_(r[at.c('Name')]), tm: tm };
  });
  Object.keys(firstIns).forEach(k => { const f = firstIns[k]; const m = P(f.id, f.name); m.att.p++; if (f.tm > set.lateAfter) m.att.l++; });

  return {
    days: Object.keys(Object.keys(firstIns).reduce((o, k) => { o[k.split('|').pop()] = 1; return o; }, {})).length,      // working days: at least one person came to the office (Sunday is off)
    from: from, to: to, today: t, lateAfter: set.lateAfter,
    attendance: attRows,
    checklist: { due: due, done: done },
    delegation: { pending: open.length, overdue: open.filter(x => x.overdue).length, list: open.sort((a, b) => a.due < b.due ? -1 : 1).slice(0, 40) },
    fms: fmsBoard_(),
    ...(purOn_() ? { pur: purBoard_() } : {}),
    mis: Object.keys(mis).map(k => mis[k]).filter(m => m.name)
  };
}

// ---------------- Admin helpers (run from the editor) ----------------
/** Run once after pasting: checks every sheet and tab can be opened. See View > Logs. */
function testSetup() {
  const checks = [['attendance', 'Attendance'], ['attendance', 'Employees'], ['attendance', 'Settings'], ['checklist', 'Master'], ['checklist', 'Consolidated'],
    ['checklist', 'Doer List'], ['delegation', 'Master'], ['delegation', 'Doer List'], ['o2d', 'FMS'], ['o2d', 'Data'], ['o2d', 'Doer Emails']];
  if (purOn_()) ['FMS', 'Data', 'Doer Emails', 'People', 'Bill Form'].forEach(n => checks.push(['purchase', n]));
  checks.forEach(c => { tab_(c[0], c[1]); Logger.log('OK  ' + c[0] + ' → ' + c[1]); });
  const d = directory_();
  const people = Object.keys(d.byEmail).map(e => profile_(e));
  Logger.log('People who can log in: ' + people.length);
  people.forEach(p => Logger.log((p.role === 'admin' ? '[admin] ' : '') + p.email + ' | ' + p.name + ' | attendance ID: ' + (p.attId || '— (add Email in Employees tab)') + ' | delegation name: ' + (p.delName || '—')));
  Logger.log('FMS steps: ' + fmsModel_().steps.map(s => s.code + ' ' + s.name + ' → ' + (s.doerEmail || 'no doer')).join(', '));
}
/** Logs everyone out of the app (e.g. after a phone is lost). */
function logoutEveryone() {
  const props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).filter(k => k.indexOf('s_') === 0).forEach(k => props.deleteProperty(k));
}

// ---------------- Stock Out (sheet "ROBUST App - Stock Out") ----------------
// Every stock out and stock in is a row in the "Stock Out" tab and waits for admin. Only stockApprove_ writes in the RM / PM / FG master sheets:
// one Out or In row in their "Stock" tab. Everything else only reads them. A row that MIS writes there by hand is found by itself.
const STK_ = { id: 0, at: 1, type: 2, room: 3, item: 4, sku: 5, q: 6, unit: 7, as: 8, why: 9, by: 10, email: 11, master: 12, masterAt: 13, cancel: 14, cancelBy: 15, dir: 16 };      // dir: In or Out (empty = Out)
function stockOn_() { return !!str_((CONFIG.SHEETS || {}).stock); }
function key_(s) { return low_(s).replace(/[^a-z0-9]/g, ''); }          // "RM-1", "RM 1" and "rm1" are the same room
/** Room admins + materials of all active master sheets */
function stockBase_() {
  return snap_('stk', () => {
    const out = { admins: [], rooms: [], items: [], moves: [], errors: [] };
    try {
      const a = table_('stock', 'Room Admins'), no = v => ['no', 'n', 'false'].indexOf(low_(v)) >= 0;
      a.rows.forEach(r => {
        const e = main_(r[a.c('Email')]), room = str_(r[a.c('Room')]);
        if (!room || no(r[a.c('Active')])) return;
        out.rooms.push({ r: room, name: str_(r[a.c('Name')]), ok: e.indexOf('@') > 0 });
        if (e.indexOf('@') > 0) out.admins.push({ e: e, room: room, name: str_(r[a.c('Name')]) });
      });
      const m = table_('stock', 'Material Sheets');
      m.rows.forEach(r => {
        const type = str_(r[m.c('Type')]), id = (str_(r[m.c('Sheet Link')]).match(/[-\w]{25,}/) || [])[0], tab = str_(r[m.c('Tab')]);
        if (!type || !id || low_(r[m.c('Active')]) !== 'yes') return;
        try {
          const ss = SpreadsheetApp.openById(id), sh = ss.getSheetByName(tab), n0 = out.items.length;
          if (!sh) throw new Error('tab "' + tab + '" not found');
          const v = sh.getDataRange().getValues(), h = v.slice(0, 10).findIndex(x => x.some(y => low_(y) === 'item name'));
          if (h < 0) throw new Error('no "Item Name" column');
          const c = n => v[h].findIndex(y => low_(y) === n), cN = c('item name'), cS = c('sku code'), cQ = c('current stock'), cU = c('unit'), cR = c('rooms') >= 0 ? c('rooms') : c('room');
          // amount: RM / PM have a rate, FG has a cost price or (if that is empty) a selling price
          const cs = n => v[h].findIndex(y => low_(y).indexOf(n) === 0), cost = [cs('current rate'), cs('cost price')].filter(i => i >= 0), sell = cs('selling price'), money = y => Number(str_(y).replace(/[₹,\s]/g, '')) || 0;
          v.slice(h + 1).forEach(x => {
            const n = str_(x[cN]); if (!n) return;
            const q = cQ < 0 || str_(x[cQ]) === '' ? null : Number(x[cQ]);
            out.items.push({ t: type, n: n, s: cS < 0 ? '' : str_(x[cS]), u: cU < 0 ? '' : str_(x[cU]), st: q === null || isNaN(q) ? null : Math.round(q * 1000) / 1000,
              r: (cR < 0 ? '' : str_(x[cR])) || str_(r[m.c('Room if the Rooms cell is empty')]) });
            const it = out.items[out.items.length - 1], pc = cost.map(i => money(x[i])).find(y => y > 0) || 0, ps = sell < 0 ? 0 : money(x[sell]);
            if (pc > 0) it.p = pc; else if (ps > 0) { it.p = ps; it.sp = 1; }
          });
          masterMoves_(ss.getSheetByName('Stock'), type, out.items.slice(n0)).forEach(x => out.moves.push(x));
        } catch (e) { out.errors.push(type + ': ' + e.message); }
      });
    } catch (e) { out.error = e.message; }
    return out;
  });
}
/** In / Out rows that MIS writes in the "Stock" tab of a master sheet (last 60 days) */
function masterMoves_(sh, type, items, all) {
  if (!sh || sh.getLastRow() < 2) return [];
  const rg = sh.getDataRange(), v = rg.getValues(), shown = rg.getDisplayValues(), h = v.slice(0, 10).findIndex(x => x.some(y => low_(y) === 'item name'));
  if (h < 0) return [];
  const c = n => v[h].findIndex(y => low_(y).indexOf(n) === 0), cD = c('date'), cH = c('time'), cN = c('item name'), cU = c('unit'), cT = c('type'), cQ = c('quantity'), cR = c('remarks') >= 0 ? c('remarks') : c('party');
  if (cD < 0 || cT < 0 || cQ < 0) return [];
  const room = {}, from = all ? 0 : Date.now() - 60 * 864e5, out = [];
  items.forEach(x => { room[low_(x.n)] = x; });
  for (let i = h + 1; i < v.length; i++) {
    const n = str_(v[i][cN]), d = low_(v[i][cT]), day = asDate_(v[i][cD]), q = Number(v[i][cQ]), it = room[low_(n)];
    if (!n || !day || !q || (d !== 'in' && d !== 'out')) continue;
    // the time as the sheet shows it: "05:41 pm" or "17:41"
    const t = cH < 0 ? null : str_(shown[i][cH]).match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?/i), at = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    if (t) at.setHours(t[3] ? (+t[1] % 12) + (/p/i.test(t[3]) ? 12 : 0) : +t[1], +t[2]);
    if (at.getTime() < from) continue;
    out.push({ at: at.getTime(), h: !!t, t: type, n: n, d: d === 'in' ? 'In' : 'Out', q: q, u: str_(v[i][cU]) || (it ? it.u : ''), r: it ? it.r : '', why: cR < 0 ? '' : str_(v[i][cR]).slice(0, 160),
      id: cR < 0 ? '' : (str_(v[i][cR]).match(/· App (\S+)$|^App (\S+)$/) || []).slice(1).join('') });
  }
  return all ? out : out.slice(-600);
}
/**
 * Finds each app entry in the master's own Out rows: same item, same quantity, written at the same time or up to 15 days later.
 * One master row is used for one entry only. Returns {app entry id: number of the master row in the list}.
 */
function stockMatch_(log, moves) {
  const used = {}, hit = {}, own = {};
  // rows written by Approve carry the entry id and belong only to that entry
  moves.forEach((m, i) => { if (m.id) { used[i] = 1; own[m.id] = i; } });
  log.forEach(x => { if (own[x.id] !== undefined) hit[x.id] = own[x.id]; });
  log.filter(x => !x.c && !x.no && hit[x.id] === undefined).sort((a, z) => a.at - z.at).forEach(x => {
    const day = new Date(x.at); day.setHours(0, 0, 0, 0);
    let best = -1;
    moves.forEach((m, i) => {
      if (used[i] || m.d !== x.d || m.t !== x.t || low_(m.n) !== low_(x.n)) return;
      if (m.at < (m.h ? x.at - 15 * 60000 : day.getTime()) || m.at > x.at + 15 * 864e5) return;
      let q; try { q = toUnit_(m.q, m.u, x.u); } catch (e) { return; }
      if (Math.abs(q - x.q) < 0.0005 && (best < 0 || m.at < moves[best].at)) best = i;
    });
    if (best >= 0) { used[best] = 1; hit[x.id] = best; }
  });
  return hit;
}
function stockTab_() { return tab_('stock', 'Stock Out'); }
function stockRows_() { const sh = stockTab_(), last = sh.getLastRow(); return last < 2 ? [] : sh.getRange(2, 1, last - 1, Math.min(17, sh.getMaxColumns())).getValues(); }
function stockRow_(r) {
  const at = asDate_(r[STK_.at]);
  return { id: str_(r[STK_.id]), d: low_(r[STK_.dir]) === 'in' ? 'In' : 'Out', at: at ? at.getTime() : 0, t: str_(r[STK_.type]), r: str_(r[STK_.room]), n: str_(r[STK_.item]), q: Number(r[STK_.q]) || 0, u: str_(r[STK_.unit]),
    as: str_(r[STK_.as]), why: str_(r[STK_.why]), by: str_(r[STK_.by]), e: main_(r[STK_.email]), m: ['yes', 'approved'].indexOf(low_(r[STK_.master])) >= 0, ap: low_(r[STK_.master]) === 'approved', no: low_(r[STK_.master]) === 'no',
    c: ['yes', 'rejected'].indexOf(low_(r[STK_.cancel])) >= 0, rj: low_(r[STK_.cancel]) === 'rejected' };
}
/** Entries of the last 60 days, and older ones that are not in the master yet */
function stockLog_() {
  return snap_('stl', () => {
    const from = Date.now() - 60 * 864e5;
    return stockRows_().map(stockRow_).filter(x => x.id && (x.at >= from || (!x.m && !x.c)));
  });
}
/** Every In and Out there is, any year: the master "Stock" tabs + the app's own entries */
function stockAll_() {
  return snap_('sth', () => {
    const b = stockBase_(), m = table_('stock', 'Material Sheets'), moves = [];
    m.rows.forEach(r => {
      const type = str_(r[m.c('Type')]), id = (str_(r[m.c('Sheet Link')]).match(/[-\w]{25,}/) || [])[0];
      if (!type || !id || low_(r[m.c('Active')]) !== 'yes') return;
      try { masterMoves_(SpreadsheetApp.openById(id).getSheetByName('Stock'), type, b.items.filter(x => x.t === type), true).forEach(x => moves.push(x)); } catch (e) {}
    });
    return { moves: moves, log: stockRows_().map(stockRow_).filter(x => x.id) };
  });
}
/** Search one product (or a year) in the whole history */
function stockFind2_(u, p) {
  const adm = u.role === 'admin', mine = {}; stockRooms_(u).forEach(r => mine[key_(r)] = 1);
  if (!adm && !Object.keys(mine).length) throw new Error('You are not a room admin. Ask MIS to add your email.');
  const words = low_(p.q).split(/\s+/).filter(String), yr = str_(p.year), A = stockAll_(), hit = stockMatch_(A.log, A.moves), seen = {}, years = {};
  Object.keys(hit).forEach(k => { seen[hit[k]] = 1; });
  const mayRoom = x => adm || mine[key_(x.r)], word = x => words.every(w => low_(x.n).indexOf(w) >= 0);
  const year = x => { const y = String(new Date(x.at).getFullYear()); years[y] = 1; return !yr || y === yr; };
  const moves = A.moves.map((x, i) => seen[i] ? Object.assign({}, x, { app: true }) : x).filter(x => mayRoom(x) && word(x) && year(x));
  const log = A.log.filter(x => (mayRoom(x) || x.e === u.email) && word(x) && year(x)).map(x => {
    const o = Object.assign({}, x, { own: x.e === u.email }); delete o.e;
    if (hit[x.id] !== undefined) { o.auto = !x.m; o.m = true; o.mAt = A.moves[hit[x.id]].at; o.mH = A.moves[hit[x.id]].h; }
    return o;
  });
  const cut = l => l.sort((a, z) => z.at - a.at).slice(0, 800);
  return { more: moves.length > 800 || log.length > 800, moves: cut(moves), entries: cut(log), years: Object.keys(years).sort().reverse() };
}
/** Everything one person did or had to do between two dates (admin) */
function person_(u, p) {
  const t = today_(), from = str_(p.from), to = str_(p.to) > t ? t : str_(p.to), want = low_(p.name), D = directory_();
  if (!want || !/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to)) throw new Error('Choose a person and dates');
  const nameOf = e => { const x = D.byEmail[e]; return x ? (x.attName || x.chkName || x.name) : e; }, isMe = n => low_(n) === want, inn = d => !!d && d >= from && d <= to;
  const byDel = {}; Object.keys(D.byEmail).forEach(k => { const n = low_(D.byEmail[k].delName); if (n && !byDel[n]) byDel[n] = k; });
  const c = CHK_C_, chk = chkRows_(from, to).filter(r => isMe(nameOf(r[c.email]))).map(r => ({ t: str_(r[c.task]), p: chkPlan_(r[c.planned]), a: str_(r[c.actual]) ? dt_(r[c.actual]) : '' }));
  const dt = table_('delegation', 'Master'), cOn = dt.c('Completed On');
  const del = dt.rows.filter(r => { const n = str_(r[dt.c('Name')]), e = byDel[low_(n)]; return n && isMe(e ? nameOf(e) : n) && inn(day_(r[dt.c('First Date')])); }).map(r => {
    const done = low_(r[dt.c('Status')]) === 'completed', on = cOn >= 0 ? asDate_(r[cOn]) : null;
    return { t: str_(r[dt.c('Task')]).slice(0, 300), p: day_(r[dt.c('Latest Revision')] || r[dt.c('First Date')]), done: done, moved: low_(r[dt.c('Status')]).indexOf('shifted') >= 0, a: done && on ? dt_(on) : '', rev: Number(r[dt.c('Total Revisions')]) || 0 };
  });
  const fm = fmsModel_(), fms = [];
  fm.orders.forEach(r => fm.steps.forEach(s => {
    const pl = asDate_(r[s.planned]); if (!pl || !s.doerEmail || (r._ci && s === fm.steps[fm.steps.length - 1]) || !inn(day_(pl)) || !isMe(nameOf(s.doerEmail))) return;
    const ac = asDate_(r[s.actual]); fms.push({ t: s.code + ' ' + s.name, s: str_(r[fm.C.cust]) + ' · ' + str_(r[fm.C.id]), p: dt_(pl), a: ac ? dt_(ac) : '' });
  }));
  purEach_((s, r, m) => {
    const pl = asDate_(r[s.planned]); if (!pl || !s.doerEmail || !inn(day_(pl)) || !isMe(nameOf(s.doerEmail))) return;
    const ac = asDate_(r[s.actual]); fms.push({ t: s.code + ' ' + s.name, s: str_(r[m.C.cust]) + ' · ' + str_(r[m.C.id]), p: dt_(pl), a: ac ? dt_(ac) : '' });
  });
  const at = table_('attendance', 'Attendance'), ids = {}, days = {}, my = {}, late = attSettings_().lateAfter;
  D.attList.forEach(x => { if (isMe(x.name)) ids[str_(x.id)] = 1; });
  at.rows.forEach(r => {
    const d = day_(r[at.c('Date')] || r[at.c('Timestamp')]); if (!inn(d)) return;
    const ty = str_(r[at.c('Type')]).toUpperCase(), tm = r[at.c('Time')] instanceof Date ? hm_(r[at.c('Time')]) : str_(r[at.c('Time')]).slice(0, 5);
    if (ty === 'IN') { if (!dayCounts_(d, r, at)) return; days[d] = 1; }
    if (!ids[str_(r[at.c('Employee ID')])]) return;
    const m = my[d] || (my[d] = { d: d, i: '', o: '' });
    if (ty === 'IN' && (!m.i || tm < m.i)) m.i = tm;
    if (ty === 'OUT' && tm > m.o) m.o = tm;
  });
  let stk = [];
  if (stockOn_()) try { stk = stockAll_().log.filter(x => !x.c && isMe(nameOf(x.e)) && inn(day_(new Date(x.at)))).map(x => ({ at: x.at, d: x.d, n: x.n, q: x.q, u: x.u, r: x.r, why: x.why })); } catch (e) {}
  const desc = k => (a, b) => a[k] < b[k] ? 1 : -1;
  return { name: str_(p.name), from: from, to: to, late: late, days: Object.keys(days).sort().reverse(), chk: chk.sort(desc('p')), del: del.sort(desc('p')), fms: fms.sort(desc('p')), att: Object.keys(my).sort().reverse().map(k => my[k]), stk: stk.sort(desc('at')) };
}
function stockRooms_(u) { return stockBase_().admins.filter(a => a.e === u.email).map(a => a.room); }
/** Small part for the Home screen: has this person a room, and (admin) when stock went out */
function stockInfo_(u) {
  if (!stockOn_()) return null;
  try {
    const b = stockBase_(), adm = u.role === 'admin'; if (b.error) return null;
    const o = { rooms: stockRooms_(u), admin: adm };
    if (adm) o.times = stockLog_().filter(x => !x.c && x.e !== u.email).map(x => x.at).sort((a, z) => z - a).slice(0, 100);
    return o.rooms.length || adm ? o : null;
  } catch (e) { return null; }
}
function stockId_(x) { return key_(x.t) + '|' + low_(x.n) + '|' + key_(x.r); }
function stock_(u) {
  if (!stockOn_()) throw new Error('Stock Out is not set up yet');
  const b = stockBase_(); if (b.error) throw new Error('The Stock Out sheet did not open. Tell MIS.');
  const adm = u.role === 'admin', rooms = stockRooms_(u), mine = {}; rooms.forEach(r => mine[key_(r)] = 1);
  if (!adm && !rooms.length) throw new Error('You are not a room admin. Ask MIS to add your email.');
  const raw = stockLog_(), hit = stockMatch_(raw, b.moves), seen = {}, wait = { In: {}, Out: {} };
  Object.keys(hit).forEach(k => { seen[hit[k]] = 1; });
  const log = raw.map(x => hit[x.id] === undefined ? x : Object.assign({}, x, { m: true, auto: !x.m, mAt: b.moves[hit[x.id]].at, mH: b.moves[hit[x.id]].h }));
  log.forEach(x => { if (!x.c && !x.m) wait[x.d][stockId_(x)] = (wait[x.d][stockId_(x)] || 0) + x.q; });
  const sum = (d, x) => Math.round((wait[d][stockId_(x)] || 0) * 1000) / 1000;
  return {
    rooms: rooms, admin: adm, canIn: true, all: adm ? b.rooms : [],
    moves: b.moves.filter((x, i) => !seen[i] && (adm || mine[key_(x.r)])).sort((a, z) => z.at - a.at).slice(0, 300),      // a row that is already shown as an app entry is not shown twice
    errors: adm ? b.errors : [],
    items: b.items.filter(x => adm || mine[key_(x.r)]).map(x => ({ k: stockId_(x), t: x.t, n: x.n, s: x.s, u: x.u, st: x.st, r: x.r, out: sum('Out', x), inn: sum('In', x), ...(adm ? { p: x.p || 0, sp: x.sp || 0 } : {}) })),      // rates only for admin
    entries: log.filter(x => adm || mine[key_(x.r)] || x.e === u.email).sort((a, z) => z.at - a.at).slice(0, 400).map(x => { const o = Object.assign({}, x, { own: x.e === u.email }); delete o.e; return o; })
  };
}
/** Quantity typed in another unit of the same kind -> the unit of the master sheet */
const UNIT_G_ = { kg: 1000, kgs: 1000, gm: 1, gms: 1, g: 1, gram: 1, grams: 1 }, UNIT_ML_ = { ltr: 1000, l: 1000, litre: 1000, liter: 1000, ml: 1 };
function toUnit_(q, from, to) {
  const f = low_(from), t = low_(to); if (!f || f === t) return q;
  const m = UNIT_G_[f] && UNIT_G_[t] ? UNIT_G_ : UNIT_ML_[f] && UNIT_ML_[t] ? UNIT_ML_ : null;
  if (!m) throw new Error('Use the unit ' + (to || 'of the master sheet'));
  return q * m[f] / m[t];
}
function plain_(v, n) { const t = str_(v).slice(0, n); return /^[=+@-]/.test(t) ? "'" + t : t; }       // typed text never becomes a formula
/** Stock out, or stock in (dir 'In'): only an entry that waits for admin. The master sheet is not touched here */
/** What can still go out: master stock minus the outs that wait for approval. An empty stock cell counts as 0. null = this master has no stock column */
function stockLeft_(id) {
  const b = stockBase_(), x = (b.items || []).find(i => stockId_(i) === id);
  if (!x || !b.items.some(i => i.t === x.t && i.st !== null)) return null;
  const log = stockLog_(), hit = stockMatch_(log, b.moves);
  const wait = log.filter(z => z.d === 'Out' && !z.c && !z.m && hit[z.id] === undefined && stockId_(z) === id).reduce((s, z) => s + z.q, 0);
  return { left: Math.round(((x.st || 0) - wait) * 1000) / 1000, wait: Math.round(wait * 1000) / 1000 };
}
function stockOut_(u, p, dir) {
  const b = stockBase_(); if (b.error) throw new Error('The Stock Out sheet did not open. Tell MIS.');
  const x = b.items.find(i => stockId_(i) === str_(p.k)); if (!x) throw new Error('Material not found. Refresh and try again.');
  if (u.role !== 'admin' && !stockRooms_(u).some(r => key_(r) === key_(x.r))) throw new Error('This material is not in your room');
  const t = stockQty_(x, p), q = t.q;
  if (dir !== 'In') {
    let L = stockLeft_(stockId_(x));
    if (L && q > L.left + 1e-6) { snapSaved_('stk'); snapSaved_('stl'); L = stockLeft_(stockId_(x)); }      // looks too little: read the sheets again before saying no
    if (L && q > L.left + 1e-6) throw new Error('Not enough stock: only ' + Math.max(0, L.left) + ' ' + x.u + ' of ' + x.n + ' is left. Stock out is not saved.');
  }
  stockPut_(u, x, t, p.why, dir === 'In' ? 'In' : 'Out', when_(p));
  return NO_HOME_ ? null : stock_(u);
}
/** The typed quantity in the unit of the master sheet */
function stockQty_(x, p) {
  const typed = Number(p.qty), as = str_(p.unit) || x.u;
  if (!(typed > 0) || typed > 1e7) throw new Error('Enter the quantity');
  const q = Math.round(toUnit_(typed, as, x.u) * 1e6) / 1e6;
  if (/^(pcs|pc|pieces?|box|boxes)$/i.test(x.u) && q % 1) throw new Error(x.u + ' must be a whole number');
  return { q: q, typed: typed, as: as };
}
/** Writes one entry that waits for admin */
function stockPut_(u, x, t, why, dir, at, id) {
  const me = stockBase_().admins.find(a => a.e === u.email), sh = stockTab_(), q = t.q, typed = t.typed, as = t.as;
  if (sh.getMaxColumns() < 17) sh.insertColumnsAfter(sh.getMaxColumns(), 17 - sh.getMaxColumns());
  if (!str_(sh.getRange(1, 17).getValue())) sh.getRange(1, 17).setValue('In / Out');
  sh.appendRow([id || 'S' + Utilities.getUuid().slice(0, 8), at, x.t, x.r, plain_(x.n, 200), plain_(x.s, 60), q, x.u, low_(as) === low_(x.u) ? '' : typed + ' ' + as, plain_(why, 200), plain_((me && me.name) || u.name, 60), u.email, '', '', '', '', dir]);
  snapSaved_('stl'); snapSaved_('sth');
}
function stockFind_(ids) {
  const want = {}; (ids || []).slice(0, 300).forEach(i => want[str_(i)] = 1);
  return stockRows_().map((r, i) => ({ row: i + 2, x: stockRow_(r) })).filter(o => o.x.id && want[o.x.id]);
}
/** A wrong entry: the row stays in the sheet, marked Cancelled */
function stockCancel_(u, p) {
  const o = stockFind_([p.id])[0]; if (!o) throw new Error('Entry not found');
  if (o.x.e !== u.email && u.role !== 'admin') throw new Error('This entry is not yours');
  if (o.x.m) throw new Error('Already updated in the master sheet. Tell MIS.');
  if (!o.x.c) stockTab_().getRange(o.row, STK_.cancel + 1, 1, 2).setValues([[p.reject && u.role === 'admin' ? 'Rejected' : 'Yes', plain_(u.name || u.email, 60)]]);
  snapSaved_('stl'); snapSaved_('sth');
  return stock_(u);
}
/**
 * Admin approves a stock out or stock in: only now it is subtracted or added. One Out / In row is added to the "Stock" tab of the RM / PM / FG master sheet;
 * the formulas of that sheet do the rest. The entry id stands in the remark, so one entry can never be written twice.
 */
function stockApprove_(u, p) {
  const o = stockFind_([p.id])[0]; if (!o) throw new Error('Entry not found');
  const x = o.x; if (x.c) throw new Error('This entry was cancelled');
  if (x.m) return stock_(u);
  const m = table_('stock', 'Material Sheets'), r = m.rows.find(z => low_(z[m.c('Type')]) === low_(x.t) && low_(z[m.c('Active')]) === 'yes');
  if (!r) throw new Error('The ' + x.t + ' master sheet is not switched on in "Material Sheets"');
  const ss = SpreadsheetApp.openById((str_(r[m.c('Sheet Link')]).match(/[-\w]{25,}/) || [])[0]), sh = ss.getSheetByName('Stock'), list = ss.getSheetByName(str_(r[m.c('Tab')]));
  if (!sh || !list) throw new Error('The ' + x.t + ' master sheet has no "Stock" tab');
  const headOf = v => v.slice(0, 10).findIndex(z => z.some(y => low_(y) === 'item name'));
  // the item exactly as the master writes it (its formulas compare the full name)
  const iv = list.getDataRange().getValues(), ih = headOf(iv), ic = n => iv[ih].findIndex(y => low_(y) === n);
  const it = ih < 0 ? null : iv.slice(ih + 1).find(z => low_(z[ic('item name')]) === low_(x.n)); if (!it) throw new Error(x.n + ' is not in the ' + x.t + ' master sheet');
  const q = Math.round(toUnit_(x.q, x.u, ic('unit') < 0 ? x.u : str_(it[ic('unit')])) * 1e6) / 1e6; if (!(q > 0)) throw new Error('The quantity is not correct');
  const v = sh.getDataRange().getValues(), h = headOf(v); if (h < 0) throw new Error('The "Stock" tab has no "Item Name" column');
  const c = n => v[h].findIndex(y => low_(y).indexOf(n) === 0), C = { d: c('date'), t: c('time'), n: c('item name'), io: c('type'), q: c('quantity'), why: c('remarks') >= 0 ? c('remarks') : c('party'), rs: c('reason'), by: c('entered by') };
  if (C.d < 0 || C.io < 0 || C.q < 0 || C.why < 0) throw new Error('The "Stock" tab needs the columns Date, Type, Quantity and Remarks');
  const tag = 'App ' + x.id, sh1 = stockTab_(), mark = w => sh1.getRange(o.row, STK_.master + 1, 1, 2).setValues([[w, new Date()]]);
  let wrote = null;
  if (v.some(z => str_(z[C.why]).indexOf(tag) >= 0)) mark('Approved');                          // written before, only the mark was missing
  else {
    // MIS wrote the same entry by hand in the meantime: do not count it again
    const base = stockBase_(), all = stockLog_(), items = (base.items || []).filter(z => z.t === x.t), log = all.filter(z => z.t === x.t);
    if (stockMatch_(log, masterMoves_(sh, x.t, items))[x.id] !== undefined) mark('Yes');
    else {
      const sc = ic('current stock'), now = sc < 0 ? null : Number(it[sc]) || 0;
      if (x.d !== 'In' && now !== null && q > now + 1e-6) throw new Error('Not enough stock: only ' + Math.max(0, Math.round(now * 1000) / 1000) + ' ' + (ic('unit') < 0 ? x.u : str_(it[ic('unit')])) + ' of ' + x.n + ' is left. Approve its stock in first, or reject this entry.');
      let last = h; v.forEach((z, i) => { if (i > h && [C.d, C.n, C.io, C.q].some(k => str_(z[k]))) last = i; });
      const row = last + 2, at = new Date(x.at), done = []; if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 20);
      const put = (k, val) => { if (k >= 0 && val !== '') { done.push(k); sh.getRange(row, k + 1).setValue(val); } };
      const reasons = ['Production', 'Sales Return', 'Dispatch / Sale', 'Sample', 'Damage / Expired', 'Count Adjustment'];
      try {
        put(C.d, Utilities.parseDate(ymd_(at), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd'));
        put(C.t, (at.getHours() * 60 + at.getMinutes()) / 1440);
        put(C.n, it[ic('item name')]); put(C.io, x.d);
        put(C.rs, reasons.find(z => low_(z) === low_(x.why)) || '');
        put(C.by, plain_(x.by, 60));
        put(C.why, plain_([str_(x.why).slice(0, 120), (x.d === 'In' ? 'Added by ' : 'Taken by ') + str_(x.by).slice(0, 60), 'Approved by ' + str_(u.name || u.email).slice(0, 60), tag].filter(String).join(' · '), 300));
        put(C.q, q); SpreadsheetApp.flush();                                                     // the quantity last: only a complete row is counted
      } catch (e) {
        done.forEach(k => sh.getRange(row, k + 1).clearContent()); SpreadsheetApp.flush();
        throw new Error('The ' + x.t + ' master sheet did not accept the entry. Nothing was changed. ' + e.message);
      }
      mark('Approved');
      wrote = { base: base, all: all, q: q, n: str_(it[ic('item name')]), u: ic('unit') < 0 ? x.u : str_(it[ic('unit')]), at: Math.floor(at.getTime() / 60000) * 60000 };
    }
  }
  SpreadsheetApp.flush(); snapSaved_('sth');
  const e = wrote && wrote.all.find(z => z.id === x.id), i = wrote && (wrote.base.items || []).filter(z => z.t === x.t && low_(z.n) === low_(x.n));
  if (e && i.length === 1) {
    // Fast: put this one row into the picture everyone uses, instead of reading the three master sheets again (they are read again within a minute)
    if (i[0].st !== null) i[0].st = Math.round((i[0].st + (x.d === 'In' ? wrote.q : -wrote.q)) * 1000) / 1000;
    wrote.base.moves.push({ at: wrote.at, h: true, t: x.t, n: wrote.n, d: x.d, q: wrote.q, u: wrote.u, r: i[0].r, why: '', id: x.id });
    e.m = true; e.ap = true;
    snapSaved_('stk', true); snapSaved_('stl', true);
  } else { snapSaved_('stk'); snapSaved_('stl'); }
  return stock_(u);
}
/** Admin: "I have updated the master sheet". on = false takes it back; "No" also stops the automatic match for that entry */
function stockMaster_(u, p) {
  const sh = stockTab_(), on = p.on !== false;
  if (!on && stockFind_(p.ids).some(o => o.x.ap)) throw new Error('It is already written in the master sheet. Correct it there.');
  stockFind_(p.ids).filter(o => !o.x.c).forEach(o => sh.getRange(o.row, STK_.master + 1, 1, 2).setValues([[on ? 'Yes' : 'No', on ? new Date() : '']]));
  snapSaved_('stl'); snapSaved_('sth');
  return stock_(u);
}

// ---------------- Office expense (petty cash) ----------------
// EXPENSE_EMAILS in Config.gs can add entries, and each of them gets only their own entries. Admin (and EXPENSE_VIEW_EMAILS) sees everything but cannot add. Nobody else sees it.
// The tab "Expense Sheet" reads the typed tab with formulas (clean date, category, balance). The app reads that tab and writes only in the typed tab.
function expOn_() { return !!str_((CONFIG.SHEETS || {}).expense); }
function expRole_(u) {
  if (!expOn_() || !u || !u.email) return '';
  const has = k => (CONFIG[k] || []).some(e => main_(e) === u.email);
  return has('EXPENSE_EMAILS') ? 'edit' : u.role === 'admin' || has('EXPENSE_VIEW_EMAILS') ? 'view' : '';
}
function expState_() { try { expBase_(); return 'connected'; } catch (e) { return 'cannot open its sheet'; } }
function expBase_() {
  return snap_('exp', () => {
    const sh = tab_('expense', 'Expense Sheet'), last = sh.getLastRow(), by = expBy_(sh), rows = [], money = v => Math.round((Number(v) || 0) * 100) / 100;
    if (last > 8) sh.getRange(9, 1, last - 8, 9).getValues().forEach(x => {
      if (!(Number(x[0]) > 0)) return;
      rows.push({ i: Number(x[0]), d: x[1] instanceof Date ? ymd_(x[1]) : '', p: str_(x[2]), c: str_(x[3]), a: money(x[4]), o: money(x[5]), r: str_(x[7]), k: str_(x[8]), by: by[x[0]] || '' });
    });
    let rules = [];
    try { rules = tab_('expense', 'Expense Summary').getRange(10, 11, 100, 2).getValues().map(x => [low_(x[0]), str_(x[1])]).filter(x => x[0] && x[1]); } catch (e) {}
    return { rows: rows, rules: rules };
  });
}
/** The typed tab: the one the formulas of "Expense Sheet" read, so next year's tab works too */
function expSrc_(view) { return (str_(view.getRange(9, 1).getFormula()).match(/'([^']+)'!/) || [])[1] || ''; }
/** Who added it: column "Added By" (I) of the typed tab, by row number */
function expBy_(view) {
  const o = {};
  try {
    const src = expSrc_(view), sh = src && tab_('expense', src), n = sh ? sh.getLastRow() : 0; if (!n) return o;
    const v = sh.getRange(1, 9, n, 1).getValues(), h = v.findIndex(x => low_(x[0]) === 'added by'); if (h < 0) return o;
    v.forEach((x, i) => { if (i > h && str_(x[0])) o[i + 1] = str_(x[0]); });
  } catch (e) {}
  return o;
}
/** Own entries: the first name in "Added By" is the person's first name. An entry without a name goes only to admin. */
function expOwn_(u, rows) {
  const first = v => low_(v).split(/\s+/)[0], me = first(u.name);
  return me ? rows.filter(x => first(x.by) === me) : [];
}
function exp_(u) {
  const role = expRole_(u); if (!role) throw new Error('The expense sheet is not open for your email');
  const b = expBase_();
  if (role === 'edit' && u.role !== 'admin') return { edit: true, own: true, rows: expOwn_(u, b.rows), rules: b.rules, people: [] };      // never the entries of the other person
  const names = (CONFIG.EXPENSE_EMAILS || []).map(e => { const p = profile_(e); return p ? str_(p.name) : ''; });
  return { edit: role === 'edit', rows: b.rows, rules: b.rules, people: names.filter((n, i) => n && names.indexOf(n) === i) };
}
/** One new entry in the first empty row of the typed tab, written the same way as by hand */
function expAdd_(u, p) {
  if (expRole_(u) !== 'edit') throw new Error('You cannot add an expense');
  const inn = p.dir === 'In', amt = Math.round(Number(p.amt) * 100) / 100, m = str_(p.date).match(/^(\d{4})-(\d{2})-(\d{2})$/), day = m && new Date(+m[1], m[2] - 1, +m[3]);
  if (!(amt > 0) || amt > 1e7) throw new Error('Enter the amount');
  if (!day || ymd_(day) !== m[0]) throw new Error('Choose the date');
  const back = (Date.now() - day.getTime()) / 864e5; if (back < 0 || back > 95) throw new Error('The date can be today or in the last 90 days');
  const text = (v, n) => { const t = str_(v).replace(/\s+/g, ' ').slice(0, n); return /^[\d=+\-@.'(]/.test(t) ? "'" + t : t; };       // stays text: never a formula, a date or a number
  const what = text(p.what, 80) || (inn ? 'Cash received' : ''); if (!what) throw new Error('Write what the money was for');
  if (/opening/i.test(what)) throw new Error('The word "opening" is only for the opening balance');
  const id = 'App ' + (str_(p.rid) || Utilities.getUuid()).slice(0, 40);
  const view = tab_('expense', 'Expense Sheet'), src = expSrc_(view); if (!src) throw new Error('The expense sheet has changed. Tell MIS.');
  const sh = tab_('expense', src), n = sh.getLastRow(), v = sh.getRange(1, 3, n, 6).getValues();                          // C Date, D Particulars, E Cash IN, F Cash OUT, G Balance, H Remarks
  const h = v.findIndex(x => low_(x[0]) === 'date' && low_(x[1]) === 'particulars'); if (h < 0 || low_(v[h][2]) !== 'cash in' || low_(v[h][3]) !== 'cash out') throw new Error('The columns of the expense sheet have changed. Tell MIS.');
  let last = h + 1; v.forEach((x, i) => { if (i > h && [0, 1, 2, 3, 5].some(k => str_(x[k]))) last = i + 1; });
  const top = str_(sh.getRange(h + 1, 9).getValue()); if (top && low_(top) !== 'added by') throw new Error('The columns of the expense sheet have changed. Tell MIS.');      // column I is for the name
  const from = Math.max(h + 2, last - 79);
  if (last >= from && sh.getRange(from, 4, last - from + 1, 1).getNotes().some(x => str_(x[0]).indexOf(id) >= 0)) return NO_HOME_ ? null : exp_(u);      // saved before, only the answer was lost
  const row = last + 1; if (row + 3 > view.getMaxRows()) throw new Error('The expense sheet is full. Tell MIS.');
  if (row > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 50);
  try {
    sh.getRange(row, 3).setNumberFormat('@');                                                                             // the date as typed text, day first: the sheet reads 5/12 as 12 May otherwise
    sh.getRange(row, 3, 1, 4).setValues([[m[3] + '/' + m[2] + '/' + m[1], what, inn ? amt : '', inn ? '' : amt]]);
    if (!top) sh.getRange(h + 1, 9).setValue('Added By');
    sh.getRange(row, 8, 1, 2).setValues([[text(p.why, 120), text(u.name || u.email, 60)]]);
    if (!sh.getRange(row, 7).getFormula()) sh.getRange(row, 7).setFormula(last > h + 1 ? '=(G' + last + '+E' + row + ')-F' + row : '=E' + row + '-F' + row);
    sh.getRange(row, 4).setNote('Added in the app by ' + str_(u.name || u.email).slice(0, 60) + ', ' + dt_(new Date()) + ' · ' + id);
    SpreadsheetApp.flush();
  } catch (e) {
    try { sh.getRange(row, 3, 1, 4).clearContent(); sh.getRange(row, 8, 1, 2).clearContent(); sh.getRange(row, 4).setNote(''); SpreadsheetApp.flush(); } catch (x) {}
    throw new Error('The expense sheet did not accept the entry. Nothing was saved. ' + e.message);
  }
  snapSaved_('exp');
  return NO_HOME_ ? null : exp_(u);
}
