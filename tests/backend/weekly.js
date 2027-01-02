const { load, D, P, day, ymd, assert } = require('../lib/backend');
const N = load({ config: { ATTENDANCE_TICKS_CHECKLIST: true } }),
  M = N.T.chk.Master,
  iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const wd = (D(0).getDay() + 6) % 7,
  mon = -wd,
  e = 'b@x.com'; // day numbers from today
const add = (who, id, t, f, k, ac = '') => M.push(['Per' + who, who + '@x.com', 'Team', id, f, t, D(k), ac, '', who + '@x.com', '', '']);
add('b', 99001, 'Clean Car', 'W', 0);
add('b', 99002, 'Clean Car', 'W', 7);
if (wd < 6) add('b', 99003, 'Wash Shelf', 'W', 1);
if (wd > 0) add('b', 99004, 'Old Weekly', 'W', -1);
add('c', 99005, 'Count Room', 'M', 0);
add('b', 99006, 'Far', 'W', 20);
add('b', 99007, 'Before', 'W', mon - 7);
const h = (who = e, p = { fresh: true }) => {
  const r = N.call('home', p, who);
  assert(r.ok, r.error);
  return r.data;
};
let x = h();
const ids = x.week.map(w => +w.id).sort();
const want = [99001, 99002, ...(wd < 6 ? [99003] : []), ...(wd > 0 ? [99004] : [])];
assert.deepEqual(ids, want);
assert(!x.week.some(w => 'n' in w));
const c = x.checklist.find(q => q.id === '99001');
assert.equal(c.freq, 'Weekly');
assert.equal(c.planned, iso(D(0)), 'no 00:00 time');
assert(!c.overdue);
assert(!x.checklist.some(q => ['99002', '99003', '99006'].includes(q.id)), 'future work is not in the list to tick');
assert(
  x.checklist.some(q => q.id === '99007' && q.overdue),
  'last week still pending'
);
assert.deepEqual(h('a@x.com').week, []);
const ad = h('boss@x.com').week;
assert.deepEqual(ad.map(w => +w.id).sort(), [...want, 99005].sort());
assert(ad.find(w => w.id === '99005').n.startsWith('Perc'));
let r = N.call('tickChecklist', { taskId: '99001', at: new Date().toISOString() }, e);
assert(r.ok, r.error);
assert(r.data.week.find(w => w.id === '99001').done);
assert(h(e, {}).week.find(w => w.id === '99001').done, 'from the saved picture');
N.run('clearAppCache');
assert(h().week.find(w => w.id === '99001').done, 'from the sheet');
// ticked in the Data Studio link: only a row in Consolidated
if (wd < 6) {
  N.T.chk.Consolidated.push([99003, new Date()]);
  for (const k in N.cache) if (/^lc_/.test(k)) delete N.cache[k];
  assert(h(e, {}).week.find(w => w.id === '99003').done);
}
// admin numbers do not count the future
const o = N.call('dashboard', { ranges: 1, fresh: true }, 'boss@x.com').data;
assert(!JSON.stringify(o.base.work).includes('Wash Shelf'));
// reminders
{
  const Q = load({ config: { ATTENDANCE_TICKS_CHECKLIST: true } });
  Q.T.chk.Master.push(
    ['Perb', 'b@x.com', 'Team', 99001, 'W', 'Clean Car', D(0), '', '', 'b@x.com', '', ''],
    ['Perc', 'c@x.com', 'Team', 99005, 'M', 'Count Room', D(0), '', '', 'c@x.com', '', '']
  );
  if (wd < 6) Q.T.chk.Master.push(['Perb', 'b@x.com', 'Team', 99003, 'W', 'Wash Shelf', D(1), '', '', 'b@x.com', '', '']);
  const HR = Date.prototype.getHours;
  const at = (HH, f) => {
    Date.prototype.getHours = function () {
      return Math.abs(this - Date.now()) < 5000 ? HH : HR.call(this);
    };
    try {
      f();
    } finally {
      Date.prototype.getHours = HR;
    }
  };
  const nt = w => Q.call('home', { fresh: true }, w).data.notes.map(n => n.t + ' | ' + n.b);
  at(6, () => Q.run('noteDay_'));
  assert.equal(nt('b@x.com').length, 0, 'not before 7');
  at(7, () => Q.run('noteDay_'));
  const b = nt('b@x.com'),
    cc = nt('c@x.com');
  console.log(b, cc);
  assert(b.includes('Weekly work today | Clean Car'));
  assert(cc.includes('Monthly work today | Count Room'));
  const dn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][D(1).getDay()];
  if (wd < 6) assert(b.includes('Coming this week | Wash Shelf (' + dn + ')'));
  assert(!nt('a@x.com').some(z => /Weekly|Coming/.test(z)));
  const k = b.length;
  at(9, () => Q.run('noteDay_'));
  assert.equal(nt('b@x.com').length, k, 'once a day');
}
console.log('WEEK OK');
