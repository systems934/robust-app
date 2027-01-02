const { load, D, P, day, ymd, assert } = require('../lib/backend');
const N = load({ config: { ATTENDANCE_TICKS_CHECKLIST: true } }),
  F = N.T.o2d.FMS;
let r = N.call('fmsBoard', { fresh: true }, 'boss@x.com');
assert(r.ok, r.error);
const PP = r.data.pending;
assert(PP.length);
const f2 = d =>
  d instanceof Date
    ? d.getFullYear() +
      '-' +
      String(d.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(d.getDate()).padStart(2, '0') +
      ' ' +
      String(d.getHours()).padStart(2, '0') +
      ':' +
      String(d.getMinutes()).padStart(2, '0')
    : '';
const codes = F[0].map((x, c) => (/^S\d+$/i.test(x) ? c : 0)).filter(Boolean);
let n = 0;
PP.forEach(x => {
  const row = F.find((z, i) => i > 5 && z[6] === x.orderId);
  assert.equal(x.h.length, codes.length);
  assert.equal(x.ts, f2(row[0]));
  x.h.forEach((s, i) => {
    const c = codes[i];
    if (row[c - 1] instanceof Date) assert.equal(s.p, f2(row[c - 1]));
    if (row[c] instanceof Date) {
      assert.equal(s.a, f2(row[c]));
      n++;
    } else assert.equal(!!s.a, !!row[c]);
  });
  const k = x.h.findIndex(s => s.c === x.stepCode);
  assert(k >= 0);
  assert.equal(x.h[k].p, x.planned);
  assert(x.h[k].w === x.doerName);
  assert(!Object.keys(x).some(q => q[0] === '_'));
});
assert(n > 20);
const e = PP.find(x => x.doerEmail).doerEmail;
r = N.call('home', { fresh: true }, e);
assert(r.data.fms.length && r.data.fms.every(x => x.h && x.h.length));
console.log('HIST OK', PP.length, 'orders', n, 'done steps; board', JSON.stringify(PP).length, 'chars');
