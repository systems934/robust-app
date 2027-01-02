const { load, D, P, day, ymd, assert } = require('../lib/backend');

const cr = require('crypto');
const { pushServices } = require('../lib/push');
let sync = () => {}; // what the formulas of the FMS sheet do, set below
const FIELDS = {
  S2: [{ col: 'D', label: 'Pay?', options: ['Yes'], required: true }],
  S3: [
    { col: 'E', label: 'Stock?', options: ['Yes', 'No'], required: true },
    { col: 'F', label: 'Lead', type: 'number' }
  ]
};
const N = load({ config: { FMS_STEP_FIELDS: FIELDS }, context: pushServices, onFlush: () => sync() }),
  T = N.T,
  ok = r => {
    assert(r.ok, r.error);
    return r.data;
  };
const HR = Date.prototype.getHours;
let HH = 20;
const warm = () => {
  Date.prototype.getHours = function () {
    return Math.abs(this - Date.now()) < 5000 ? HH : HR.call(this);
  };
  try {
    N.run('warmUp');
  } finally {
    Date.prototype.getHours = HR;
  }
};
const nt = i => ok(N.call('home', { quick: true }, P[i].e)).notes;
warm();
warm();
const F = T.o2d.FMS,
  st = [8, 12, 16, 20, 25];
const add = (id, row) => {
  const i = F.findIndex((r, k) => k > 5 && !r[6]);
  const r = F[i];
  Object.assign(r, [new Date(), 'Shop', 'Credit', 'Z', D(3), 'Courier', id]);
  st.forEach((c, k) => (r[c - 1] = D(1, 10, k)));
  return r;
};
Object.assign(F[5], { 13: 'If Credit then Yes', 17: 'Yes /No', 19: 'Lead' });
F[1][15] = 'Stock Check?';
F[1][11] = 'Payment OK ?';
T.o2d['Doer Emails'][2][0] = 'Payment OK ?';
T.o2d['Doer Emails'][3][0] = 'Stock Check?';
F.forEach((r, i) => {
  if (i > 5) {
    r[9] = '';
    if (r[12] !== '') r[13] = 'Yes';
    if (r[16] !== '') r[17] = 'Yes';
  }
});
T.o2d.Data[0] = ['Unique Key', 'Step Code', 'Timestamp', 'If Credit then Yes', 'Yes/No', 'Lead', 'Product Name', 'Column 5'];
// like the sheet formulas: Yes wins, an empty time is not "done"
sync = () => {
  for (const r of F.slice(6)) {
    if (!/^ORD-Y/.test(r[6])) continue;
    const q = c => T.o2d.Data.filter(d => d[0] === r[6] && d[1] === c);
    const y = (c, k) => {
      const a = q(c).map(d => d[k] || (k === 4 ? d[3] : ''));
      return a.includes('Yes') ? 'Yes' : a.includes('No') ? 'No' : '';
    };
    const t = c => {
      const a = q(c)
        .map(d => d[2])
        .filter(x => x);
      return a.length ? a.sort((x, z) => x - z)[0] : '';
    };
    r[8] = t('S1');
    r[12] = t('S2');
    r[13] = y('S2', 3);
    r[15] = r[13] === 'Yes' ? D(1, 11) : '';
    r[16] = r[15] ? t('S3') : '';
    r[17] = y('S3', 4);
    r[19] = r[13] === 'Yes' ? D(1 + Number((q('S3').find(d => d[5]) || [])[5] || 0), 12) : '';
    r[20] = r[19] ? t('S4') : '';
    r[24] = r[20] ? D(1, 13) : '';
    r[25] = t('S5');
  }
};

const go = (p, e) => {
    const r = N.call('batch', { items: [{ action: 'fmsDone', payload: { rid: cr.randomUUID(), ...p } }] }, e).data.results[0];
    sync();
    return r;
  },
  fr = () => {
    sync();
    T.o2d.Data.push(['q']);
    for (const k of N.keys()) if (/^(sp_|lc_|bl_|dir)/.test(k)) N.cs.remove(k);
    warm();
    sync();
  };
const mine = (i, o) => ok(N.call('home', { fresh: true }, P[i].e)).fms.filter(x => x.orderId === o || x.customer === 'Loose'),
  bd = () => ok(N.call('fmsBoard', { fresh: true }, 'boss@x.com')),
  col = (c, o) => bd().pending.filter(x => x.stepCode === c && x.orderId === o),
  row = o => F.find(r => r[6] === o);
assert.equal(ok(N.call('home', { fresh: true }, P[1].e)).config.stepFields.S2[0].options.join(), 'Yes,No');
add('ORD-Y1')[1] = 'Pet One';
fr();
fr();
assert(go({ orderId: 'ORD-Y1', stepCode: 'S1' }, P[0].e).ok);
assert.equal(mine(1, 'ORD-Y1')[0].stepCode, 'S2');
// payment No: stays open, sheet says No, Actual empty, nobody told
let c2 = nt(2).length;
assert(go({ orderId: 'ORD-Y1', stepCode: 'S2', fields: { D: 'No' } }, P[1].e).ok);
let x = mine(1, 'ORD-Y1');
assert.equal(x.length, 1);
assert.equal(x[0].ans, 'No');
assert.equal(row('ORD-Y1')[13], 'No');
assert.equal(row('ORD-Y1')[12], '');
assert.equal(nt(2).length, c2);
assert(/^Not received: \d\d\/\d\d\/\d{4} \d\d:\d\d · Perb/.test(T.o2d.Data.at(-1)[7]), JSON.stringify(T.o2d.Data.at(-1)));
const n0 = T.o2d.Data.length;
go({ orderId: 'ORD-Y1', stepCode: 'S2', fields: { D: 'No' } }, P[1].e);
assert.equal(T.o2d.Data.length, n0, 'No twice = one row');
assert(/Fill/.test(go({ orderId: 'ORD-Y1', stepCode: 'S2', fields: {} }, P[1].e).error));
assert(/Choose/.test(go({ orderId: 'ORD-Y1', stepCode: 'S2', fields: { D: 'Maybe' } }, P[1].e).error));
fr();
assert.equal(mine(1, 'ORD-Y1')[0].ans, 'No');
assert.equal(col('S2', 'ORD-Y1')[0].ans, 'No');
assert(go({ orderId: 'ORD-Y1', stepCode: 'S2', fields: { D: 'Yes' } }, P[1].e).ok);
assert(/Your turn: Stock Check/.test(nt(2)[0].t));
fr();
assert.equal(mine(1, 'ORD-Y1').length, 0);
assert.equal(mine(2, 'ORD-Y1')[0].stepCode, 'S3');
// stock No like the Google Form: lead time + product; Pack goes on with the later date of the sheet
const d0 = T.o2d.Data.length,
  S3 = (f, e) => go({ orderId: 'ORD-Y1', stepCode: 'S3', fields: f }, e || P[2].e);
assert(/Fill: Lead/.test(S3({ E: 'No' }).error));
assert(/Fill: Product/.test(S3({ E: 'No', F: '3' }).error));
for (const q of ['0', '2.5', 'abc', '999']) assert(/in days/.test(S3({ E: 'No', F: q, G: 'x' }).error), q);
assert(/Fill: Stock/.test(S3({}).error));
assert.equal(T.o2d.Data.length, d0, 'nothing written when the form is wrong');
const p3 = nt(3).length;
let rr = S3({ E: 'No', F: '3', G: '=Sample Mix' });
assert(rr.ok, rr.error);
const l = T.o2d.Data.at(-1);
assert.equal(l[4], 'No');
assert.strictEqual(l[5], 3);
assert.equal(l[6], 'Sample Mix');
assert.equal(l[3], '');
assert(l[2]);
assert.equal(nt(3).length, p3 + 1);
assert(
  /Your turn: /.test(nt(3)[0].t) &&
    /Stock is No: Sample Mix, lead time 3 days. Now you have to do: .*[.] Planned time: [0-9]+ [A-Z][a-z][a-z], 12:00 pm[.]$/.test(nt(3)[0].b),
  nt(3)[0].b
);
fr();
assert.equal(nt(3).length, p3 + 1, 'told once');
assert.equal(row('ORD-Y1')[17], 'No');
x = mine(3, 'ORD-Y1');
assert.equal(x.length, 1);
assert.equal(x[0].stepCode, 'S4');
assert.equal(x[0].need.product, 'Sample Mix');
assert.equal(x[0].need.lead, '3');
assert.equal(x[0].planned.slice(0, 10), day(4), 'planned moved by the lead time');
assert(!x[0]._pl);
assert.equal(col('S4', 'ORD-Y1')[0].need.lead, '3');
assert.equal(mine(2, 'ORD-Y1').length, 0);
assert(go({ orderId: 'ORD-Y1', stepCode: 'S4' }, P[3].e).ok);
fr();
assert(mine(4, 'ORD-Y1')[0].need.past);
// Yes: lead time and product stay empty even if they were typed
add('ORD-Y2')[1] = 'Pet Two';
T.o2d.Data.push(['ORD-Y2', 'S1', new Date()], ['ORD-Y2', 'S2', new Date(), 'Yes']);
fr();
assert(go({ orderId: 'ORD-Y2', stepCode: 'S3', fields: { E: 'Yes', F: '4', G: 'z' } }, P[2].e).ok);
{
  const q = T.o2d.Data.at(-1);
  assert.equal(q[4], 'Yes');
  assert.equal(q[5], '');
  assert.equal(q[6], '');
}
fr();
assert(!mine(3, 'ORD-Y2')[0].need);
// the Google Form itself: answer + lead + product; the next person is told with it
add('ORD-Y3')[1] = 'Pet Three';
T.o2d.Data.push(['ORD-Y3', 'S1', new Date()], ['ORD-Y3', 'S2', new Date(), 'Yes']);
fr();
T.o2d.Data.push(['ORD-Y3', 'S3', new Date(), '', 'No', 2, 'Powder']);
fr();
assert(/Stock is No: Powder, lead time 2 days/.test(nt(3)[0].b), nt(3)[0].b);
assert.equal(mine(3, 'ORD-Y3')[0].need.product, 'Powder');
{
  // one order = one card, even when the sheet has planned dates for later steps; a skipped step is waited for
  add('ORD-Y4')[1] = 'Pet Four';
  fr();
  assert.equal(nt(0)[0].t.slice(0, 10), 'New order:');
  const n1 = nt(1).length;
  T.o2d.Data.push(['ORD-Y4', 'S2', new Date(), 'Yes']);
  fr();
  const c4 = () =>
    bd()
      .pending.filter(q => q.orderId === 'ORD-Y4')
      .map(q => q.stepCode)
      .join();
  assert(row('ORD-Y4')[15] && row('ORD-Y4')[19]);
  assert.equal(c4(), 'S1');
  assert(/not open/.test(go({ orderId: 'ORD-Y4', stepCode: 'S3', fields: { E: 'Yes' } }, P[2].e).error));
  const b2 = nt(2).length;
  assert(go({ orderId: 'ORD-Y4', stepCode: 'S1' }, P[0].e).ok);
  fr();
  assert.equal(c4(), 'S3');
  assert.equal(nt(1).length, n1);
  assert.equal(nt(2).length, b2 + 1);
  // payment "No" by the form with a time: stays at payment, nobody told
  add('ORD-Y5')[1] = 'Pet Five';
  T.o2d.Data.push(['ORD-Y5', 'S1', new Date()]);
  fr();
  const b3 = nt(2).length;
  T.o2d.Data.push(['ORD-Y5', 'S2', new Date(), 'No']);
  fr();
  const y5 = bd().pending.filter(q => q.orderId === 'ORD-Y5');
  assert.equal(y5.length, 1);
  assert.equal(y5[0].ans, 'No');
  assert.equal(nt(2).length, b3);
  const all = bd().pending.map(q => q.orderId);
  assert.equal(new Set(all).size, all.length, 'no order twice');
}
assert.deepEqual([...bd().steps.map(q => q.code)], ['S1', 'S2', 'S3', 'S4', 'S5']);
// payment No by Google Form writes a time: still open
add('ORD-Y5')[1] = 'Pet Five';
T.o2d.Data.push(['ORD-Y5', 'S1', new Date()], ['ORD-Y5', 'S2', new Date(), 'No']);
fr();
assert.equal(mine(1, 'ORD-Y5')[0].ans, 'No');
assert(go({ orderId: 'ORD-Y5', stepCode: 'S2', fields: { D: 'Yes' } }, P[1].e).ok);
fr();
assert.equal(mine(2, 'ORD-Y5')[0].stepCode, 'S3');
console.log('YES/NO backend OK');
