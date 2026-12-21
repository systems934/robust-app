/**
 * ROBUST Work App — Google Apps Script backend
 * Modules: Attendance, Checklist, Delegation, FMS, Dashboard + weekly MIS score
 * All data lives in the Google Sheet this script is attached to.
 *
 * First time: run setup() once from the Apps Script editor.
 */

// ---------- Sheet structure ----------
const SHEETS = {
  Users:            ['User ID', 'Name', 'Department', 'Role', 'PIN', 'Active', 'Shift Start'],
  Attendance:       ['Date', 'User ID', 'Name', 'In Time', 'In Location', 'Out Time', 'Out Location', 'Status', 'Hours'],
  Checklist_Master: ['Task ID', 'Task', 'User ID', 'Frequency', 'Day', 'Active'],
  Checklist_Log:    ['Date', 'Task ID', 'User ID', 'Task', 'Done At', 'Remark'],
  Delegation:       ['Task ID', 'Task', 'User ID', 'Assigned By', 'Created At', 'Due Date', 'Status', 'Done At', 'Remark'],
  FMS_Steps:        ['Step No', 'Step Name', 'Doer User ID', 'TAT Hours'],
  FMS_Orders:       ['Order ID', 'Customer', 'Details', 'Created At', 'Created By', 'Current Step', 'Status'],
  FMS_Log:          ['Order ID', 'Step No', 'Step Name', 'Doer User ID', 'Planned', 'Actual', 'Done By', 'Remark'],
  Holidays:         ['Date', 'Holiday'],
  Settings:         ['Key', 'Value', 'Note']
};

const WRITE_ACTIONS = ['punchIn', 'punchOut', 'tickChecklist', 'addDelegation', 'doneDelegation', 'fmsNew', 'fmsDone'];
const ADMIN_ACTIONS = ['dashboard', 'fmsNew', 'fmsBoard'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ---------- Web app entry ----------
/** JSON API used by the installable app: POST {action, payload, auth} */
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

/** Opening the script URL in a browser also shows the app (backup option) */
function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('ROBUST Work App')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** Single entry point called from the page: google.script.run.api(action, payload, auth) */
function api(action, payload, auth) {
  try {
    const user = auth_(auth);
    const fn = ACTIONS[action];
    if (!fn) throw new Error('Unknown action: ' + action);
    if (ADMIN_ACTIONS.indexOf(action) >= 0 && user.role !== 'admin') throw new Error('Only admin can do this');
    let lock = null;
    if (WRITE_ACTIONS.indexOf(action) >= 0) { lock = LockService.getScriptLock(); lock.waitLock(20000); }
    try {
      return { ok: true, data: fn(user, payload || {}) };
    } finally {
      if (lock) lock.releaseLock();
    }
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

const ACTIONS = {
  home: (u) => home_(u),
  punchIn: punchIn_,
  punchOut: punchOut_,
  tickChecklist: tickChecklist_,
  addDelegation: addDelegation_,
  doneDelegation: doneDelegation_,
  fmsNew: fmsNew_,
  fmsDone: fmsDone_,
  fmsBoard: (u) => fmsBoard_(),
  dashboard: dashboard_
};

// ---------- Helpers ----------
let CACHE_ = {};
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function tz_() { return Session.getScriptTimeZone(); }
function sh_(name) {
  const s = ss_().getSheetByName(name);
  if (!s) throw new Error('Sheet "' + name + '" is missing. Run setup() first.');
  return s;
}
function rows_(name) {
  if (CACHE_[name]) return CACHE_[name];
  const values = sh_(name).getDataRange().getValues();
  const head = values.shift().map(String);
  const out = values
    .map((r, i) => { const o = { _row: i + 2 }; head.forEach((k, j) => o[k] = r[j]); return o; })
    .filter(o => head.some(k => o[k] !== '' && o[k] !== null));
  CACHE_[name] = out;
  return out;
}
function append_(name, obj) {
  sh_(name).appendRow(SHEETS[name].map(k => (obj[k] === undefined ? '' : obj[k])));
  delete CACHE_[name];
}
function set_(name, row, col, val) {
  const c = SHEETS[name].indexOf(col);
  if (c < 0) throw new Error('Column ' + col + ' not in ' + name);
  sh_(name).getRange(row, c + 1).setValue(val);
  delete CACHE_[name];
}
function str_(v) { return String(v === null || v === undefined ? '' : v).trim(); }
function same_(a, b) { return str_(a).toUpperCase() === str_(b).toUpperCase(); }
function day_(v) { // -> 'yyyy-MM-dd'
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  return str_(v).slice(0, 10);
}
function dt_(v) { // -> 'yyyy-MM-dd HH:mm'
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd HH:mm');
  return str_(v);
}
function hm_(v) { // -> 'HH:mm'
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'HH:mm');
  return str_(v).slice(0, 5);
}
function parseDay_(s) { const p = String(s).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
function asDate_(v) { if (v instanceof Date) return v; if (!v) return null; const x = new Date(String(v).replace(' ', 'T')); return isNaN(x) ? null : x; }
function today_() { return day_(new Date()); }
/** Time of the action: the phone's time for actions saved offline (max 72 h old), else now */
function when_(p) {
  const now = new Date();
  if (!p || !p.at) return now;
  const t = new Date(p.at);
  if (isNaN(t) || t > new Date(now.getTime() + 5 * 60000) || now - t > 72 * 36e5) return now;
  return t;
}
function offTag_(p) { return p && p.at ? ' [offline]' : ''; }
function active_(v) { const s = str_(v).toLowerCase(); return s === '' || s === 'yes' || s === 'true' || s === 'y' || s === '1'; }
function nextId_(sheet, col, prefix) {
  let max = 0;
  rows_(sheet).forEach(r => { const n = parseInt(str_(r[col]).replace(/\D/g, ''), 10); if (n > max) max = n; });
  return prefix + String(max + 1).padStart(4, '0');
}
function settings_() {
  if (CACHE_._settings) return CACHE_._settings;
  const s = {};
  rows_('Settings').forEach(r => s[str_(r.Key)] = r.Value);
  CACHE_._settings = s;
  return s;
}
function offReason_(date) { // weekly off or holiday -> reason text, else ''
  const offs = str_(settings_()['Weekly Off'] || 'Sunday').split(',').map(x => x.trim().slice(0, 3).toLowerCase());
  if (offs.indexOf(DAYS[date.getDay()].toLowerCase()) >= 0) return 'Weekly off';
  const key = day_(date);
  const h = rows_('Holidays').find(r => day_(r.Date) === key);
  return h ? (str_(h.Holiday) || 'Holiday') : '';
}
function userList_() {
  return rows_('Users').filter(r => active_(r.Active)).map(r => ({ id: str_(r['User ID']), name: str_(r.Name), dept: str_(r.Department) }));
}
function userName_(id) { const u = rows_('Users').find(r => same_(r['User ID'], id)); return u ? str_(u.Name) : str_(id); }

// ---------- Auth ----------
function auth_(a) {
  if (!a || !a.id) throw new Error('Please log in');
  const u = rows_('Users').find(r => same_(r['User ID'], a.id));
  if (!u || str_(u.PIN) !== str_(a.pin) || !active_(u.Active)) throw new Error('Wrong User ID or PIN');
  return {
    id: str_(u['User ID']), name: str_(u.Name), dept: str_(u.Department),
    role: str_(u.Role).toLowerCase() === 'admin' ? 'admin' : 'staff',
    shift: hm_(u['Shift Start']) || '09:30'
  };
}

// ---------- Home (staff view) ----------
function home_(u) {
  const now = new Date(), t = today_();
  const att = rows_('Attendance').find(r => day_(r.Date) === t && same_(r['User ID'], u.id));
  const orders = orderMap_();
  return {
    user: u,
    today: t,
    company: str_(settings_()['Company Name'] || 'ROBUST'),
    offToday: offReason_(now),
    attendance: att ? attOut_(att) : null,
    checklist: checklistFor_(u.id, now),
    delegations: rows_('Delegation').filter(r => same_(r['User ID'], u.id) && str_(r.Status) !== 'Done').map(delOut_)
      .sort((a, b) => a.due < b.due ? -1 : 1),
    fms: rows_('FMS_Log').filter(r => same_(r['Doer User ID'], u.id) && !r.Actual).map(r => fmsOut_(r, orders))
      .sort((a, b) => a.planned < b.planned ? -1 : 1),
    users: userList_()
  };
}

// ---------- Attendance ----------
function attOut_(r) {
  return { date: day_(r.Date), inTime: hm_(r['In Time']), outTime: hm_(r['Out Time']), status: str_(r.Status), hours: r.Hours === '' ? '' : Number(r.Hours) };
}
function distanceM_(lat1, lon1, lat2, lon2) {
  const R = 6371000, toR = x => x * Math.PI / 180;
  const dLat = toR(lat2 - lat1), dLon = toR(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}
function checkLocation_(p) {
  const s = settings_();
  const radius = Number(s['Allowed Radius (m)'] || 0);
  const oLat = Number(s['Office Latitude']), oLng = Number(s['Office Longitude']);
  const fence = radius > 0 && oLat && oLng;
  if (p.lat === undefined || p.lat === null || p.lat === '') {
    if (fence) throw new Error('Please allow location access to mark attendance');
    return 'Not shared';
  }
  const lat = Number(p.lat), lng = Number(p.lng);
  if (fence) {
    const dist = distanceM_(lat, lng, oLat, oLng);
    if (dist > radius) throw new Error('You are ' + dist + ' m away from office. Allowed: ' + radius + ' m');
  }
  return lat.toFixed(6) + ',' + lng.toFixed(6) + (p.acc ? ' (±' + Math.round(p.acc) + 'm)' : '');
}
function isLate_(shift, now) {
  const grace = Number(settings_()['Late Grace Minutes'] || 0);
  const p = (shift || '09:30').split(':').map(Number);
  const limit = new Date(now); limit.setHours(p[0], (p[1] || 0) + grace, 0, 0);
  return now > limit;
}
function punchIn_(u, p) {
  const now = when_(p), t = day_(now);
  const ex = rows_('Attendance').find(r => day_(r.Date) === t && same_(r['User ID'], u.id));
  if (ex) throw new Error('Already punched in today at ' + hm_(ex['In Time']));
  const loc = checkLocation_(p) + offTag_(p);
  append_('Attendance', { 'Date': t, 'User ID': u.id, 'Name': u.name, 'In Time': now, 'In Location': loc, 'Status': isLate_(u.shift, now) ? 'Late' : 'Present' });
  return home_(u);
}
function punchOut_(u, p) {
  const now = when_(p), t = day_(now);
  const ex = rows_('Attendance').find(r => day_(r.Date) === t && same_(r['User ID'], u.id));
  if (!ex) throw new Error('Punch in first');
  if (ex['Out Time']) throw new Error('Already punched out at ' + hm_(ex['Out Time']));
  const loc = checkLocation_(p) + offTag_(p);
  const inT = asDate_(ex['In Time']);
  set_('Attendance', ex._row, 'Out Time', now);
  set_('Attendance', ex._row, 'Out Location', loc);
  if (inT) set_('Attendance', ex._row, 'Hours', Math.round((now - inT) / 36e5 * 100) / 100);
  return home_(u);
}

// ---------- Checklist ----------
function isDue_(task, date) {
  const f = str_(task.Frequency).toLowerCase();
  const d = str_(task.Day);
  if (f === 'daily') return !offReason_(date);
  if (f === 'weekly') return d.slice(0, 3).toLowerCase() === DAYS[date.getDay()].toLowerCase();
  if (f === 'monthly') return Number(d) === date.getDate();
  return false;
}
function checklistFor_(uid, date) {
  const key = day_(date);
  const done = {};
  rows_('Checklist_Log').forEach(r => { if (day_(r.Date) === key && same_(r['User ID'], uid)) done[str_(r['Task ID'])] = r; });
  return rows_('Checklist_Master')
    .filter(t => active_(t.Active) && same_(t['User ID'], uid) && isDue_(t, date))
    .map(t => {
      const l = done[str_(t['Task ID'])];
      return { id: str_(t['Task ID']), task: str_(t.Task), freq: str_(t.Frequency), done: !!l, doneAt: l ? hm_(l['Done At']) : '' };
    });
}
function tickChecklist_(u, p) {
  const now = when_(p), t = day_(now);
  const item = checklistFor_(u.id, now).find(x => x.id === str_(p.taskId));
  if (!item) throw new Error('This task is not due for you on ' + t);
  if (item.done) throw new Error('Already marked done');
  append_('Checklist_Log', { 'Date': t, 'Task ID': item.id, 'User ID': u.id, 'Task': item.task, 'Done At': now, 'Remark': str_(p.remark) + offTag_(p) });
  return home_(u);
}

// ---------- Delegation ----------
function delOut_(r) {
  const due = day_(r['Due Date']);
  return {
    id: str_(r['Task ID']), task: str_(r.Task), userId: str_(r['User ID']), userName: userName_(r['User ID']),
    by: userName_(r['Assigned By']), due: due, status: str_(r.Status) || 'Pending',
    overdue: str_(r.Status) !== 'Done' && due && due < today_(), doneAt: dt_(r['Done At'])
  };
}
function addDelegation_(u, p) {
  const task = str_(p.task), to = str_(p.userId), due = str_(p.due);
  if (!task) throw new Error('Write the task');
  if (!userList_().some(x => same_(x.id, to))) throw new Error('Pick a valid person');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error('Pick a due date');
  append_('Delegation', { 'Task ID': nextId_('Delegation', 'Task ID', 'D-'), 'Task': task, 'User ID': to, 'Assigned By': u.id, 'Created At': when_(p), 'Due Date': due, 'Status': 'Pending' });
  return home_(u);
}
function doneDelegation_(u, p) {
  const r = rows_('Delegation').find(x => same_(x['Task ID'], p.taskId));
  if (!r) throw new Error('Task not found');
  if (!same_(r['User ID'], u.id) && u.role !== 'admin') throw new Error('This task is not assigned to you');
  if (str_(r.Status) === 'Done') throw new Error('Already done');
  set_('Delegation', r._row, 'Status', 'Done');
  set_('Delegation', r._row, 'Done At', when_(p));
  set_('Delegation', r._row, 'Remark', str_(p.remark) + offTag_(p));
  return home_(u);
}

// ---------- FMS ----------
function steps_() {
  return rows_('FMS_Steps').map(r => ({ no: Number(r['Step No']), name: str_(r['Step Name']), doer: str_(r['Doer User ID']), tat: Number(r['TAT Hours'] || 0) }))
    .filter(s => s.no && s.name).sort((a, b) => a.no - b.no);
}
function orderMap_() { const m = {}; rows_('FMS_Orders').forEach(o => m[str_(o['Order ID'])] = o); return m; }
function fmsOut_(r, orders) {
  const now = new Date();
  const planned = asDate_(r.Planned), actual = asDate_(r.Actual);
  const o = orders[str_(r['Order ID'])] || {};
  const late = planned && ((actual && actual > planned) || (!actual && now > planned));
  return {
    orderId: str_(r['Order ID']), customer: str_(o.Customer), details: str_(o.Details),
    stepNo: Number(r['Step No']), step: str_(r['Step Name']), doer: str_(r['Doer User ID']), doerName: userName_(r['Doer User ID']),
    planned: dt_(r.Planned), actual: dt_(r.Actual), delayed: !!late,
    delayHrs: late ? Math.round(((actual || now) - planned) / 36e5 * 10) / 10 : 0
  };
}
function addHours_(d, h) { return new Date(d.getTime() + h * 36e5); }
function fmsNew_(u, p) {
  const customer = str_(p.customer);
  if (!customer) throw new Error('Write the customer / party name');
  const st = steps_();
  if (!st.length) throw new Error('Add steps in FMS_Steps sheet first');
  const now = when_(p), id = nextId_('FMS_Orders', 'Order ID', 'ORD-');
  append_('FMS_Orders', { 'Order ID': id, 'Customer': customer, 'Details': str_(p.details), 'Created At': now, 'Created By': u.id, 'Current Step': st[0].name, 'Status': 'In Progress' });
  append_('FMS_Log', { 'Order ID': id, 'Step No': st[0].no, 'Step Name': st[0].name, 'Doer User ID': st[0].doer, 'Planned': addHours_(now, st[0].tat) });
  return fmsBoard_();
}
function fmsDone_(u, p) {
  const r = rows_('FMS_Log').find(x => same_(x['Order ID'], p.orderId) && Number(x['Step No']) === Number(p.stepNo) && !x.Actual);
  if (!r) throw new Error('Step not found or already done');
  if (!same_(r['Doer User ID'], u.id) && u.role !== 'admin') throw new Error('This step is not assigned to you');
  const now = when_(p);
  set_('FMS_Log', r._row, 'Actual', now);
  set_('FMS_Log', r._row, 'Done By', u.id);
  set_('FMS_Log', r._row, 'Remark', str_(p.remark) + offTag_(p));
  const o = rows_('FMS_Orders').find(x => same_(x['Order ID'], p.orderId));
  const next = steps_().find(s => s.no > Number(p.stepNo));
  if (next) {
    append_('FMS_Log', { 'Order ID': str_(p.orderId), 'Step No': next.no, 'Step Name': next.name, 'Doer User ID': next.doer, 'Planned': addHours_(now, next.tat) });
    if (o) set_('FMS_Orders', o._row, 'Current Step', next.name);
  } else if (o) {
    set_('FMS_Orders', o._row, 'Current Step', 'Completed');
    set_('FMS_Orders', o._row, 'Status', 'Completed');
  }
  return home_(u);
}
function fmsBoard_() {
  const orders = orderMap_();
  const pending = rows_('FMS_Log').filter(r => !r.Actual).map(r => fmsOut_(r, orders));
  const bySteps = steps_().map(s => {
    const list = pending.filter(x => x.stepNo === s.no);
    return { no: s.no, name: s.name, doer: userName_(s.doer), tat: s.tat, pending: list.length, delayed: list.filter(x => x.delayed).length };
  });
  const allOrders = rows_('FMS_Orders');
  return {
    steps: bySteps,
    pending: pending.sort((a, b) => b.delayHrs - a.delayHrs),
    totals: { open: allOrders.filter(o => str_(o.Status) !== 'Completed').length, completed: allOrders.filter(o => str_(o.Status) === 'Completed').length }
  };
}

// ---------- Dashboard + MIS ----------
function dashboard_(u, p) {
  const now = new Date(), t = today_();
  let from = str_(p.from), to = str_(p.to);
  if (!from || !to) { // default: this week Monday -> today
    const m = new Date(now); m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
    from = day_(m); to = t;
  }
  if (to > t) to = t;
  const users = userList_();
  const staff = rows_('Users').filter(r => active_(r.Active));

  // Today attendance
  const attToday = rows_('Attendance').filter(r => day_(r.Date) === t);
  const presentIds = {}; attToday.forEach(r => presentIds[str_(r['User ID']).toUpperCase()] = r);
  const absent = staff.filter(s => !presentIds[str_(s['User ID']).toUpperCase()]).map(s => str_(s.Name));
  const late = attToday.filter(r => str_(r.Status) === 'Late').map(r => str_(r.Name) + ' (' + hm_(r['In Time']) + ')');

  // Today checklist
  let chkDue = 0, chkDone = 0;
  staff.forEach(s => checklistFor_(str_(s['User ID']), now).forEach(c => { chkDue++; if (c.done) chkDone++; }));

  // Delegation
  const dels = rows_('Delegation').map(delOut_);
  const delPending = dels.filter(d => d.status !== 'Done');

  // FMS
  const fms = fmsBoard_();

  // MIS per user for range
  const days = [];
  for (let d = parseDay_(from); day_(d) <= to; d.setDate(d.getDate() + 1)) days.push(new Date(d));
  const mis = {};
  users.forEach(x => mis[x.id.toUpperCase()] = { id: x.id, name: x.name, dept: x.dept, chk: { p: 0, d: 0 }, del: { p: 0, d: 0, ot: 0 }, fms: { p: 0, d: 0, ot: 0 }, att: { w: 0, p: 0, l: 0 } });
  const get = id => mis[str_(id).toUpperCase()];

  const logKey = {};
  rows_('Checklist_Log').forEach(r => logKey[day_(r.Date) + '|' + str_(r['Task ID'])] = true);
  const tasks = rows_('Checklist_Master').filter(x => active_(x.Active));
  const attKey = {};
  rows_('Attendance').forEach(r => attKey[day_(r.Date) + '|' + str_(r['User ID']).toUpperCase()] = str_(r.Status));

  days.forEach(d => {
    const k = day_(d);
    tasks.forEach(tk => {
      const m = get(tk['User ID']); if (!m || !isDue_(tk, d)) return;
      m.chk.p++; if (logKey[k + '|' + str_(tk['Task ID'])]) m.chk.d++;
    });
    if (!offReason_(d)) Object.keys(mis).forEach(id => {
      const m = mis[id]; m.att.w++;
      const s = attKey[k + '|' + id];
      if (s) { m.att.p++; if (s === 'Late') m.att.l++; }
    });
  });
  dels.forEach(dl => {
    const m = get(dl.userId); if (!m || !dl.due || dl.due < from || dl.due > to) return;
    m.del.p++;
    if (dl.status === 'Done') { m.del.d++; if (dl.doneAt.slice(0, 10) <= dl.due) m.del.ot++; }
  });
  rows_('FMS_Log').forEach(r => {
    const m = get(r['Doer User ID']); const pd = day_(r.Planned);
    if (!m || !pd || pd < from || pd > to) return;
    m.fms.p++;
    if (r.Actual) { m.fms.d++; if (asDate_(r.Actual) <= asDate_(r.Planned)) m.fms.ot++; }
  });

  return {
    from: from, to: to, today: t, offToday: offReason_(now),
    attendance: { total: staff.length, present: attToday.length, late: late, absent: absent },
    checklist: { due: chkDue, done: chkDone },
    delegation: { pending: delPending.length, overdue: delPending.filter(d => d.overdue).length, list: delPending.sort((a, b) => a.due < b.due ? -1 : 1).slice(0, 50) },
    fms: fms,
    mis: Object.keys(mis).map(k => mis[k])
  };
}

// ---------- One-time setup ----------
function setup() {
  const book = ss_();
  Object.keys(SHEETS).forEach(name => {
    let s = book.getSheetByName(name);
    if (!s) s = book.insertSheet(name);
    if (s.getLastRow() === 0) {
      s.getRange(1, 1, 1, SHEETS[name].length).setValues([SHEETS[name]])
        .setFontWeight('bold').setBackground('#0f5c4d').setFontColor('#ffffff');
      s.setFrozenRows(1);
    }
  });
  // Keep PIN and IDs as plain text (so 0123 stays 0123)
  sh_('Users').getRange('A:A').setNumberFormat('@');
  sh_('Users').getRange('E:E').setNumberFormat('@');

  const sample = (name, data) => { const s = sh_(name); if (s.getLastRow() <= 1 && data.length) s.getRange(2, 1, data.length, data[0].length).setValues(data); };
  sample('Users', [
    ['ADMIN', 'Owner', 'Management', 'Admin', '1234', 'Yes', '09:30'],
    ['E001', 'Ramesh', 'Production', 'Staff', '1111', 'Yes', '09:00'],
    ['E002', 'Priya', 'Accounts', 'Staff', '2222', 'Yes', '10:00'],
    ['E003', 'Suresh', 'Dispatch', 'Staff', '3333', 'Yes', '09:30']
  ]);
  sample('Checklist_Master', [
    ['C-0001', 'Check raw material stock and update IMS', 'E001', 'Daily', '', 'Yes'],
    ['C-0002', 'Clean and sanitise production area', 'E001', 'Daily', '', 'Yes'],
    ['C-0003', 'Bank reconciliation', 'E002', 'Weekly', 'Mon', 'Yes'],
    ['C-0004', 'Send payment reminders to parties', 'E002', 'Daily', '', 'Yes'],
    ['C-0005', 'GST return data ready', 'E002', 'Monthly', '5', 'Yes'],
    ['C-0006', 'Update dispatch register', 'E003', 'Daily', '', 'Yes']
  ]);
  sample('FMS_Steps', [
    [1, 'Order Confirmation', 'E002', 4],
    [2, 'Production', 'E001', 24],
    [3, 'Quality Check & Packing', 'E001', 8],
    [4, 'Invoice', 'E002', 4],
    [5, 'Dispatch', 'E003', 24]
  ]);
  sample('Settings', [
    ['Company Name', 'ROBUST', 'Shown at the top of the app'],
    ['Weekly Off', 'Sunday', 'Comma separated, e.g. Sunday or Saturday,Sunday'],
    ['Late Grace Minutes', 10, 'Minutes after Shift Start before marked Late'],
    ['Office Latitude', '', 'Optional. Fill all 3 to allow punch only near office'],
    ['Office Longitude', '', 'Optional'],
    ['Allowed Radius (m)', '', 'Optional, e.g. 200']
  ]);
  const extra = book.getSheetByName('Sheet1');
  if (extra && extra.getLastRow() === 0 && book.getSheets().length > 1) book.deleteSheet(extra);
  Logger.log('Setup done. Now Deploy > New deployment > Web app.');
}
