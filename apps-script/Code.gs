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
const APP_VERSION = '2026-12-22d';   // shown at the backend link, so you can check which code is deployed
function doGet() {
  const n = (CONFIG.REPORTS || []).filter(r => r && r.url).length;
  return ContentService.createTextOutput('ROBUST Work App API is running. Version ' + APP_VERSION + ' · reports: ' + n);
}

function doPost(e) {
  let res;
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    res = api(body.action, body.payload, body.auth);
  } catch (err) {
    res = { ok: false, error: 'Bad request: ' + err.message };
  }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

const WRITE_ACTIONS = ['register', 'punch', 'tickChecklist', 'doneDelegation', 'reviseDelegation', 'addDelegation', 'fmsDone'];
const ADMIN_ACTIONS = ['dashboard', 'fmsBoard'];  // the Data Studio report itself is for everyone

function api(action, payload, auth) {
  try {
    payload = payload || {};
    if (action === 'requestCode') return { ok: true, data: requestCode_(payload) };
    if (action === 'verifyCode') return { ok: true, data: verifyCode_(payload) };
    const user = session_(auth);
    if (action === 'logout') { PropertiesService.getScriptProperties().deleteProperty('s_' + auth.token); return { ok: true, data: true }; }
    const fn = ACTIONS[action];
    if (!fn) throw new Error('Unknown action: ' + action);
    if (ADMIN_ACTIONS.indexOf(action) >= 0 && user.role !== 'admin') throw new Error('Only admin can see this');
    if (user.isNew && action !== 'home' && action !== 'register') throw new Error('Enter your name first');
    let lock = null;
    if (WRITE_ACTIONS.indexOf(action) >= 0) { lock = LockService.getScriptLock(); lock.waitLock(25000); }
    try {
      // The phone sends the same id when it tries again after a lost reply: do not save twice
      const rid = lock && payload.rid ? 'rid_' + String(payload.rid).slice(0, 60) : '';
      if (rid && CacheService.getScriptCache().get(rid)) return { ok: true, data: home_(user) };
      const data = fn(user, payload);
      if (rid) CacheService.getScriptCache().put(rid, '1', 21600);
      // Speed: keep this person's latest screen data for 1 minute (any change below refreshes it)
      if (RETURNS_HOME_.indexOf(action) >= 0 && data && data.user) putHome_(user.email, data);
      return { ok: true, data: data };
    } finally {
      if (lock) lock.releaseLock();
    }
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const ACTIONS = {
  home: (u, p) => cachedHome_(u, p),
  register: register_,
  punch: punch_,
  tickChecklist: tickChecklist_,
  doneDelegation: doneDelegation_,
  reviseDelegation: reviseDelegation_,
  addDelegation: addDelegation_,
  fmsDone: fmsDone_,
  fmsBoard: () => fmsBoard_(),
  dashboard: dashboard_
};

// ---------------- Small helpers ----------------
function tz_() { return Session.getScriptTimeZone() || 'Asia/Kolkata'; }
function str_(v) { return String(v === null || v === undefined ? '' : v).trim(); }
function low_(v) { return str_(v).toLowerCase(); }
function first_(v) { return low_(v).replace(/[^a-z0-9 ]/g, ' ').trim().split(/\s+/)[0] || ''; }
function day_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  const s = str_(v); let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return s.slice(0, 10);
}
function dt_(v) { return v instanceof Date ? Utilities.formatDate(v, tz_(), 'yyyy-MM-dd HH:mm') : str_(v); }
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

// ---------------- People directory (email -> person) ----------------
let DIR_ = null;
const DIR_CACHE_ = 'dir_v1';
function directory_() {
  if (DIR_) return DIR_;
  // Speed: who-is-who is kept for 10 minutes instead of reading 5 tabs on every request
  try { const c = CacheService.getScriptCache().get(DIR_CACHE_); if (c) { DIR_ = JSON.parse(c); return DIR_; } } catch (e) {}
  const dir = {};
  const put = (email, data) => {
    const e = low_(email); if (!e || e.indexOf('@') < 0) return;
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
  const cm = table_('checklist', 'Master');
  const cmN = cm.c('Name'), cmD = cm.c('Department');
  cm.rows.forEach(r => put(rowEmail_(cm, r), { name: str_(r[cmN]), dept: str_(r[cmD]), chkName: str_(r[cmN]), sheet: 1 }));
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
  try { CacheService.getScriptCache().put(DIR_CACHE_, JSON.stringify(DIR_), 600); } catch (e) {}
  return DIR_;
}
function profile_(email) {
  const p = directory_().byEmail[low_(email)];
  if (!p) return null;
  return { email: p.email, name: p.attName || p.chkName || p.name || p.email.split('@')[0], dept: p.dept, role: p.role, attId: p.attId || '', delName: p.delName || '',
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
function isBlocked_(email) { return !!directory_().blocked[low_(email)]; }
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
  DIR_ = null; clearCaches_();
  return home_(profile_(u.email) || newUser_(u.email));
}

// ---------------- Login: email + one-time code ----------------
function requestCode_(p) {
  const email = low_(p.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Enter a valid email');
  if (isBlocked_(email)) throw new Error('This email is blocked from the app. Ask MIS.');
  const prof = profile_(email);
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

// ---------------- Speed: short caches ----------------
const RETURNS_HOME_ = ['register', 'punch', 'tickChecklist', 'doneDelegation', 'reviseDelegation', 'fmsDone'];
function homeKey_(email) { return 'home_' + Utilities.base64EncodeWebSafe(low_(email)).slice(0, 200); }
function putHome_(email, data) { try { CacheService.getScriptCache().put(homeKey_(email), JSON.stringify(data), 60); } catch (e) {} }
function cachedHome_(u, p) {
  if (!(p && p.fresh)) {
    try { const c = CacheService.getScriptCache().get(homeKey_(u.email)); if (c) return JSON.parse(c); } catch (e) {}
  }
  const h = home_(u); putHome_(u.email, h); return h;
}
/** Run after changing the sheets by hand if the app must show it at once (else it shows within 10 minutes) */
function clearCaches_() { try { CacheService.getScriptCache().remove(DIR_CACHE_); } catch (e) {} }
function clearAppCache() { clearCaches_(); Logger.log('App cache cleared'); }

// ---------------- Home ----------------
function home_(u) {
  const now = new Date();
  // {email} / {name} in a report link = this person's email / checklist name (pre-sets the report's filter)
  const fill = x => String(x || '').replace(/\{email\}/g, encodeURIComponent(u.email)).replace(/\{name\}/g, encodeURIComponent(u.chkName || u.name));
  const mine = x => x && x.url && (!x.admin || u.role === 'admin');
  // Admins see the whole report: the person filter (?params=...) is taken off their link, or adminUrl is used
  const full = x => x.adminUrl || String(x.url).replace(/[?&]params=[^&#]*/, '').replace(/[?&]$/, '');
  const reports = (CONFIG.REPORTS || []).filter(mine).map(x => ({ name: x.name, url: u.role === 'admin' ? full(x) : fill(x.url) }));
  if (!reports.length && CONFIG.REPORT_URL) reports.push({ name: 'My report', url: fill(CONFIG.REPORT_URL) });
  const links = (CONFIG.LINKS || []).filter(mine).map(x => ({ name: x.name, url: fill(x.url) }));
  const cfg = { reports: reports, links: links, reportUrl: reports.length ? reports[0].url : '', selfie: CONFIG.ATTENDANCE_SELFIE === true, orderFormUrl: CONFIG.ORDER_FORM_URL || '', stepFields: CONFIG.FMS_STEP_FIELDS || {} };
  // New email: ask the name first
  if (u.isNew) return { user: u, today: today_(), config: cfg, attendance: { linked: false }, checklist: [], delegations: [], fms: [], people: [] };
  return {
    user: u,
    today: today_(),
    config: cfg,
    attendance: attendanceFor_(u, now),
    checklist: checklistFor_(u, now),
    delegations: delegationsFor_(u),
    fms: fmsPending_().filter(x => low_(x.doerEmail) === u.email),
    people: directory_().delNames.map(n => str_(n)).filter(String)
  };
}

// ---------------- Attendance ----------------
function attSettings_() {
  const t = tab_('attendance', 'Settings').getDataRange().getValues();
  const s = {}; t.forEach(r => s[str_(r[0])] = r[1]);
  return { lateAfter: hm_(s.LateAfter) || '10:30', autoOut: hm_(s.AutoCheckoutTime) || '20:00', folder: str_(s.PhotoFolderID) };
}
function attEntries_(dayKey) {
  const t = table_('attendance', 'Attendance');
  const cD = t.c('Date'), cT = t.c('Time'), cId = t.c('Employee ID'), cN = t.c('Name'), cTy = t.c('Type'), cS = t.c('Selfie link'), cM = t.c('Map link'), cTs = t.c('Timestamp');
  return t.rows.filter(r => day_(r[cD] || r[cTs]) === dayKey).map(r => ({
    id: str_(r[cId]), name: str_(r[cN]), type: str_(r[cTy]).toUpperCase(),
    time: r[cT] instanceof Date ? Utilities.formatDate(r[cT], tz_(), 'HH:mm') : str_(r[cT]).slice(0, 5) || hm_(r[cTs]),
    ts: asDate_(r[cTs]), selfie: str_(r[cS]), map: str_(r[cM])
  })).sort((a, b) => (a.ts || 0) - (b.ts || 0));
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
  const sm = summarise_(attEntries_(day_(now)).filter(e => same_(e.id, u.attId)), attSettings_().lateAfter);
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
  const sm = summarise_(attEntries_(key).filter(e => same_(e.id, u.attId)), '99:99');
  const type = sm.state === 'in' ? 'OUT' : 'IN';
  if (p.type && p.type !== type) throw new Error('You are already checked ' + (type === 'IN' ? 'out' : 'in') + '. Refresh and try again.');
  const set = attSettings_();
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
  forget_('attendance', 'Attendance');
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
  const t = table_('checklist', 'Master');
  const cTask = t.c('Task'), cPl = t.c('Planned'), cAc = t.c('Actual'), cId = t.c('Task ID');
  const key = day_(now);
  const row = t.rows.find(r => low_(r[cTask]) === want && rowEmail_(t, r) === u.email && day_(r[cPl]) === key && !str_(r[cAc]));
  if (!row) return;
  if (type === 'OUT') { const pl = asDate_(row[cPl]); if (pl && now < new Date(pl.getTime() - 60 * 60000)) return; }
  markChecklist_(t, row, row[cId], now);
}

// ---------------- Checklist (Checklist Running) ----------------
function rowEmail_(t, r) { const j = t.c('Email'), b = t.c('Email of Person Accountable'); return low_((j >= 0 && r[j]) || r[b]); }
function checklistFor_(u, now) {
  const t = table_('checklist', 'Master');
  const cId = t.c('Task ID'), cTask = t.c('Task'), cF = t.c('Freq'), cPl = t.c('Planned'), cAc = t.c('Actual');
  const key = day_(now), from = day_(new Date(now.getTime() - (CONFIG.CHECKLIST_PENDING_DAYS || 30) * 864e5));
  const hideAtt = !!CONFIG.ATTENDANCE_TICKS_CHECKLIST && !!u.attId;
  const out = [];
  t.rows.forEach(r => {
    if (rowEmail_(t, r) !== u.email) return;
    const pd = day_(r[cPl]); if (!pd || pd > key) return;
    const done = !!str_(r[cAc]);
    if (pd < key && (done || pd < from)) return;          // older: only pending ones
    // Attendance tasks are ticked by the Check IN / OUT button: show today's, marked "auto"; skip older ones
    const auto = hideAtt && isAttTask_(r[cTask]);
    if (auto && pd < key) return;
    out.push({ id: str_(r[cId]), task: str_(r[cTask]), freq: freqName_(r[cF]), planned: dt_(r[cPl]), day: pd, done: done, doneAt: done ? hm_(r[cAc]) : '', overdue: !done && pd < key, auto: auto });
  });
  return out.sort((a, b) => (a.done - b.done) || (a.planned < b.planned ? -1 : 1));
}
function freqName_(f) { return ({ D: 'Daily', W: 'Weekly', M: 'Monthly', F: 'Fortnightly', Q: 'Quarterly', Y: 'Yearly' })[str_(f).toUpperCase()] || str_(f); }
function markChecklist_(t, row, taskId, when) {
  const id = /^\d+$/.test(str_(taskId)) ? Number(taskId) : str_(taskId);
  tab_('checklist', 'Consolidated').appendRow([id, when]);   // "Actual" looks this up
  const cSt = t.c('Status');
  if (cSt >= 0) t.sheet.getRange(row._row, cSt + 1).setValue('Done');
  forget_('checklist', 'Master');
}
function tickChecklist_(u, p) {
  const t = table_('checklist', 'Master');
  const cId = t.c('Task ID'), cAc = t.c('Actual');
  const row = t.rows.find(r => str_(r[cId]) === str_(p.taskId));
  if (!row) throw new Error('Task not found');
  if (rowEmail_(t, row) !== u.email && u.role !== 'admin') throw new Error('This task is not yours');
  if (str_(row[cAc])) throw new Error('Already done');
  markChecklist_(t, row, row[cId], when_(p));
  return home_(u);
}

// ---------------- Delegation (Delegation Sheet) ----------------
function delOut_(t, r) {
  const due = day_(r[t.c('Latest Revision')] || r[t.c('First Date')]);
  const st = str_(r[t.c('Status')]) || 'Pending';
  return { id: str_(r[t.c('Task ID')]), name: str_(r[t.c('Name')]), task: str_(r[t.c('Task')]), due: due, status: st,
    revisions: Number(r[t.c('Total Revisions')]) || 0, overdue: low_(st) !== 'completed' && !!due && due < today_() };
}
function delegationsFor_(u) {
  if (!u.delName) return [];
  const t = table_('delegation', 'Master');
  return t.rows.filter(r => same_(r[t.c('Name')], u.delName) && low_(r[t.c('Status')]) !== 'completed' && str_(r[t.c('Task ID')]))
    .map(r => delOut_(t, r)).sort((a, b) => a.due < b.due ? -1 : 1);
}
function delRow_(u, taskId) {
  const t = table_('delegation', 'Master');
  const row = t.rows.find(r => str_(r[t.c('Task ID')]) === str_(taskId));
  if (!row) throw new Error('Task not found');
  if (!same_(row[t.c('Name')], u.delName) && u.role !== 'admin') throw new Error('This task is not yours');
  return { t: t, row: row };
}
function doneDelegation_(u, p) {
  const x = delRow_(u, p.taskId);
  const t = x.t;
  if (low_(x.row[t.c('Status')]) === 'completed') throw new Error('Already completed');
  t.sheet.getRange(x.row._row, t.c('Status') + 1).setValue('Completed');
  let cOn = t.c('Completed On');
  if (cOn < 0) { cOn = t.head.filter(String).length; t.sheet.getRange(1, cOn + 1).setValue('Completed On'); }
  t.sheet.getRange(x.row._row, cOn + 1).setValue(when_(p));
  forget_('delegation', 'Master');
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
  forget_('delegation', 'Master');
  return home_(u);
}
function addDelegation_(u, p) {
  if (!u.inSheets) throw new Error('Only people in the ROBUST sheets can assign tasks. Ask MIS to add you to the Doer List.');
  const task = str_(p.task), date = str_(p.date);
  const name = directory_().delNames.find(n => same_(n, p.name));
  if (!task) throw new Error('Write the task');
  if (!name) throw new Error('Pick a person');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Pick a date');
  const t = table_('delegation', 'Master'), d = parseDay_(date);
  const row = new Array(Math.max(9, t.head.filter(String).length)).fill('');
  row[t.c('Task ID')] = Math.random().toString(36).slice(2, 9);
  row[t.c('Name')] = name; row[t.c('Task')] = task + (u.name ? '' : '');
  row[t.c('First Date')] = d; row[t.c('Latest Revision')] = d;
  row[t.c('Total Revisions')] = 0; row[t.c('Status')] = 'Pending';
  t.sheet.appendRow(row);
  forget_('delegation', 'Master');
  return home_(u);
}

// ---------------- FMS (Final_O2D) ----------------
function fmsModel_() {
  if (TABLES_._fms) return TABLES_._fms;
  const v = tab_('o2d', 'FMS').getDataRange().getValues();
  const r1 = v[0], r2 = v[1], r4 = v[3], head = v[5].map(str_);
  const col = n => head.findIndex(h => low_(h).indexOf(low_(n)) === 0);
  const doers = table_('o2d', 'Doer Emails');
  const steps = [];
  r1.forEach((x, c) => {
    const code = str_(x);
    if (!/^S\d+$/i.test(code) || c < 1) return;
    const name = str_(r2[c - 1]) || code;
    const d = doers.rows.find(r => same_(r[doers.c('Step Name')], name)) || [];
    steps.push({ code: code.toUpperCase(), name: name, how: str_(r4[c - 1]), planned: c - 1, actual: c,
      doerEmail: low_(d[doers.c('Doer Email')]), doerName: str_(d[doers.c('Doer Name')]) });
  });
  const C = { id: col('Unique'), cust: col('Customer'), terms: col('Payment'), zone: col('Delivery Zone'), cdd: col('Committed'), mode: col('Dispatch Mode'), ts: 0 };
  const orders = v.slice(6).filter(r => str_(r[C.id]));
  TABLES_._fms = { steps: steps, orders: orders, C: C };
  return TABLES_._fms;
}
function fmsPending_() {
  const m = fmsModel_(), now = new Date(), out = [];
  m.orders.forEach(r => m.steps.forEach(s => {
    const pl = asDate_(r[s.planned]);
    if (!pl || str_(r[s.actual])) return;
    const late = now > pl;
    out.push({ orderId: str_(r[m.C.id]), customer: str_(r[m.C.cust]), terms: str_(r[m.C.terms]), zone: str_(r[m.C.zone]),
      cdd: day_(r[m.C.cdd]), mode: str_(r[m.C.mode]), stepCode: s.code, step: s.name, how: s.how,
      doerEmail: s.doerEmail, doerName: s.doerName, planned: dt_(pl), delayed: late,
      delayHrs: late ? Math.round((now - pl) / 36e5 * 10) / 10 : 0 });
  }));
  return out.sort((a, b) => a.planned < b.planned ? -1 : 1);
}
function fmsDone_(u, p) {
  const item = fmsPending_().find(x => x.orderId === str_(p.orderId) && x.stepCode === str_(p.stepCode));
  if (!item) throw new Error('This step is already done or not open yet');
  if (item.doerEmail !== u.email && u.role !== 'admin') throw new Error('This step is not assigned to you');
  const fields = (CONFIG.FMS_STEP_FIELDS || {})[item.stepCode] || [];
  const data = tab_('o2d', 'Data');
  const width = Math.max(3, data.getLastColumn());
  const row = new Array(width).fill('');
  row[0] = item.orderId; row[1] = item.stepCode; row[2] = when_(p);
  fields.forEach(f => {
    const val = str_((p.fields || {})[f.col]);
    if (f.required && !val) throw new Error('Fill: ' + f.label);
    const ci = f.col.toUpperCase().charCodeAt(0) - 65;
    row[ci] = f.type === 'number' && val !== '' ? Number(val) : val;
  });
  data.appendRow(row);
  return home_(u);
}
function fmsBoard_() {
  const m = fmsModel_(), pending = fmsPending_();
  const open = {}; pending.forEach(x => open[x.orderId] = 1);
  return {
    steps: m.steps.map(s => {
      const l = pending.filter(x => x.stepCode === s.code);
      return { code: s.code, name: s.name, doer: s.doerName, pending: l.length, delayed: l.filter(x => x.delayed).length };
    }),
    pending: pending.slice().sort((a, b) => b.delayHrs - a.delayHrs),
    totals: { open: Object.keys(open).length, orders: m.orders.length }
  };
}

// ---------------- Dashboard (admin) ----------------
function dashboard_(u, p) {
  const now = new Date(), t = today_();
  let from = str_(p.from), to = str_(p.to);
  if (!from || !to) { const m = new Date(now); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); from = day_(m); to = t; }
  if (to > t) to = t;
  const D = directory_(), set = attSettings_();

  // Attendance today (Day View)
  const todays = attEntries_(t);
  const attRows = D.attList.filter(a => a.active).map(a => {
    const sm = summarise_(todays.filter(e => same_(e.id, a.id)), set.lateAfter);
    const status = !sm.entries.length ? 'No entry' : sm.state === 'in' ? 'In office' : sm.auto ? 'Auto out' : 'Checked out';
    return { name: a.name, status: status, inTime: sm.firstIn, outTime: sm.lastOut, hours: sm.hours, late: sm.late, auto: sm.auto, selfie: sm.selfieIn, map: sm.mapIn };
  });

  // Checklist today
  const ct = table_('checklist', 'Master');
  let due = 0, done = 0;
  ct.rows.forEach(r => { if (day_(r[ct.c('Planned')]) === t) { due++; if (str_(r[ct.c('Actual')])) done++; } });

  // Delegation open
  const dt = table_('delegation', 'Master');
  const open = dt.rows.filter(r => str_(r[dt.c('Task ID')]) && low_(r[dt.c('Status')]) !== 'completed').map(r => delOut_(dt, r));

  // Scores for the period
  const mis = {};
  const P = (key, name) => mis[key] || (mis[key] = { name: name, chk: { p: 0, d: 0, ot: 0 }, del: { p: 0, d: 0, ot: 0 }, fms: { p: 0, d: 0, ot: 0 }, att: { p: 0, l: 0 } });
  const byEmail = D.byEmail;
  const keyOfEmail = e => { const x = byEmail[e]; return x ? (x.attId || x.email) : e; };
  const nameOfEmail = e => { const x = byEmail[e]; return x ? (x.attName || x.chkName || x.name) : e; };
  ct.rows.forEach(r => {
    const pd = day_(r[ct.c('Planned')]); if (!pd || pd < from || pd > to) return;
    const e = rowEmail_(ct, r); if (!e) return;
    const m = P(keyOfEmail(e), nameOfEmail(e)); m.chk.p++;
    const ac = r[ct.c('Actual')];
    if (str_(ac)) { m.chk.d++; if (day_(ac) <= pd) m.chk.ot++; }
  });
  dt.rows.forEach(r => {
    const fd = day_(r[dt.c('First Date')]); if (!fd || fd < from || fd > to) return;
    const nm = str_(r[dt.c('Name')]); if (!nm) return;
    const e = Object.keys(byEmail).find(k => same_(byEmail[k].delName, nm));
    const m = P(e ? keyOfEmail(e) : 'del:' + low_(nm), e ? nameOfEmail(e) : nm); m.del.p++;
    if (low_(r[dt.c('Status')]) === 'completed') { m.del.d++; if (!(Number(r[dt.c('Total Revisions')]) > 0)) m.del.ot++; }
  });
  const fm = fmsModel_();
  fm.orders.forEach(r => fm.steps.forEach(s => {
    const pl = asDate_(r[s.planned]); if (!pl || !s.doerEmail) return;
    const pd = day_(pl); if (pd < from || pd > to) return;
    const m = P(keyOfEmail(s.doerEmail), nameOfEmail(s.doerEmail)); m.fms.p++;
    const ac = asDate_(r[s.actual]); if (ac) { m.fms.d++; if (ac <= pl) m.fms.ot++; }
  }));
  const at = table_('attendance', 'Attendance');
  const firstIns = {};
  at.rows.forEach(r => {
    const d = day_(r[at.c('Date')] || r[at.c('Timestamp')]); if (d < from || d > to || str_(r[at.c('Type')]).toUpperCase() !== 'IN') return;
    const k = str_(r[at.c('Employee ID')]) + '|' + d;
    const tm = r[at.c('Time')] instanceof Date ? hm_(r[at.c('Time')]) : str_(r[at.c('Time')]).slice(0, 5);
    if (!firstIns[k] || tm < firstIns[k].tm) firstIns[k] = { id: str_(r[at.c('Employee ID')]), name: str_(r[at.c('Name')]), tm: tm };
  });
  Object.keys(firstIns).forEach(k => { const f = firstIns[k]; const m = P(f.id, f.name); m.att.p++; if (f.tm > set.lateAfter) m.att.l++; });

  return {
    from: from, to: to, today: t, lateAfter: set.lateAfter,
    attendance: attRows,
    checklist: { due: due, done: done },
    delegation: { pending: open.length, overdue: open.filter(x => x.overdue).length, list: open.sort((a, b) => a.due < b.due ? -1 : 1).slice(0, 40) },
    fms: fmsBoard_(),
    mis: Object.keys(mis).map(k => mis[k]).filter(m => m.name)
  };
}

// ---------------- Admin helpers (run from the editor) ----------------
/** Run once after pasting: checks every sheet and tab can be opened. See View > Logs. */
function testSetup() {
  const checks = [['attendance', 'Attendance'], ['attendance', 'Employees'], ['attendance', 'Settings'], ['checklist', 'Master'], ['checklist', 'Consolidated'],
    ['checklist', 'Doer List'], ['delegation', 'Master'], ['delegation', 'Doer List'], ['o2d', 'FMS'], ['o2d', 'Data'], ['o2d', 'Doer Emails']];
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
