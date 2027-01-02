// Check IN works only at the office; Sunday is the weekly off. The office of this test is an invented point: 10, 20.
const { load, P, BOSS, day, D, assert } = require('../lib/backend');
const N = load(),
  A = N.T.att.Attendance,
  S = N.T.att.Settings;
const set = (k, v) => {
  const r = S.find(x => x[0] === k);
  if (r) r[1] = v;
  else S.push([k, v]);
  N.run('clearAppCache');
};
const punch = (type, lat, lng, acc) => N.call('punch', { type, lat, lng, acc }, P[0].e);
const km = 1 / 111.195; // degrees of latitude

// everybody was at the office on each of the last 14 days, also on Sunday; one check IN was far away
A.length = 1;
for (let d = -14; d < 0; d++) P.forEach((p, i) => A.push([D(d, 9, 40), day(d), '09:40:00', p.id, p.n, 'IN', i === 5 ? 10 + 6 * km : 10, 20, 10, '', '']));
set('OfficeLocation', '10.0, 20.0');
set('OfficeRadius', 150);
const r = N.call('dashboard', { from: day(-14), to: day(-1) }, BOSS);
assert(r.ok, r.error);
assert.equal(r.data.days, 12, 'two Sundays are not working days');
const days = n => r.data.mis.find(m => m.name === n).att.p;
assert.equal(days(P[0].n), 12);
assert.equal(days(P[5].n), 0, 'a check IN away from the office is no day');

const rows = A.length;
let x = punch('IN', 10 + 5.9 * km, 20, 40);
assert(!x.ok && /^You are 5\.9 km from the office\. Check IN works only at the office\.$/.test(x.error), x.error);
x = punch('IN', 10 + 0.7 * km, 20, 21);
assert(!x.ok && /^You are 700 m from/.test(x.error), x.error);
assert(!punch('IN', 10 + 0.7 * km, 20, 5000).ok, 'a bad GPS signal gives at most 100 m more');
assert.equal(A.length, rows, 'nothing written');
x = punch('IN', 10 + 0.05 * km, 20, 20);
assert(x.ok, x.error);
assert.equal(A.length, rows + 1);
assert(punch('OUT', 10 + 5.9 * km, 20, 40).ok, 'Check OUT works everywhere');
for (const v of ['', 'abc']) {
  set('OfficeLocation', v);
  assert(punch('IN', 50, 50, 40).ok, 'no office set = no check');
  assert(punch('OUT', 50, 50, 4).ok);
}
console.log('OFFICE OK');
