// Check IN / OUT and the checklist's LOG IN / OUT are two separate things.
const { load, P, BOSS, assert } = require('../lib/backend');
const N = load({ formula: () => '' });
const home = e => N.call('home', { fresh: true }, e).data;
const logIn = h => h.checklist.find(c => /LOG IN/.test(c.task) && !c.overdue);
const who = P.find(p => {
  const h = home(p.e);
  return h.attendance.state !== 'in' && logIn(h) && !logIn(h).done;
}).e;
const rows = () => [N.T.att.Attendance.length, N.T.chk.Consolidated.length];

assert.equal(home(who).config.attendanceUrl, 'STF');
assert.equal(home(BOSS).config.attendanceUrl, 'ADM');
let [a, c] = rows(),
  r = N.call('punch', { type: 'IN', lat: 1, lng: 2, acc: 3 }, who);
assert(r.ok, r.error);
assert.equal(r.data.attendance.state, 'in');
assert(!logIn(r.data).done && !logIn(r.data).auto, 'Check IN does not tick the checklist');
assert.deepEqual(rows(), [a + 1, c]);

r = N.call('tickChecklist', { taskId: logIn(r.data).id }, who);
assert(r.ok, r.error);
assert(logIn(r.data).done);
assert.deepEqual(rows(), [a + 1, c + 1], 'the tick adds no attendance');

// an FMS row without a formula in "Actual": the app writes the time itself
const [p, f] = P.map(p => [p, home(p.e).fms.find(f => f.stepCode !== 'S2' && f.stepCode !== 'S3')]).find(x => x[1]);
r = N.call('fmsDone', { orderId: f.orderId, stepCode: f.stepCode }, p.e);
assert(r.ok, r.error);
const F = N.T.o2d.FMS;
assert(F.find(r => r[6] === f.orderId)[F[0].indexOf(f.stepCode)]);
assert(!r.data.fms.some(x => x.orderId === f.orderId && x.stepCode === f.stepCode));
console.log('ATTENDANCE SEPARATE OK');
