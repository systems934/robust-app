const { load, D, P, day, ymd, assert } = require('../lib/backend');
const { addStock, forgetStock, clock, RM, PM, FG } = require('../lib/stock');
let locked = false; // true: the master sheet refuses a quantity
const w = load({
  onSet: (tab, r, c, x) => {
    if (locked && x === 1 && tab === 'Stock') throw Error('invalid');
  },
  sheets: { stock: 'stk' },
  tables: T => addStock(T, { full: true })
});
const rm = w.T[RM].Stock,
  pm = w.T[PM].Stock,
  fg = w.T[FG].Stock,
  SO = w.T.stk['Stock Out'];
const c = (a, p, e = 'boss@x.com') => w.call(a, p, e),
  it = n => c('stock', {}).data.items.find(x => x.n === n);
const no = (r, x) => {
  assert(!r.ok);
  assert(x.test(r.error), r.error);
};
const out = (n, q, u, why, e) => {
  const r = c('stockOut', { k: it(n).k, qty: q, unit: u, why, rid: Math.random() + '' }, e);
  assert(r.ok, r.error);
  return SO.at(-1)[0];
};
// PM: employee takes out -> master untouched, waiting; approve -> one Out row
const m0 = JSON.stringify([rm, pm, fg]);
let id = out('Tape', 5, 'Pcs', 'Dispatch box', 'a@x.com');
assert.equal(JSON.stringify([rm, pm, fg]), m0, 'nothing subtracted before approval');
assert.equal(it('Tape').out, 5);
no(c('stockApprove', { id }, 'a@x.com'), /admin/i);
no(c('stockApprove', { id: 'zz' }), /not found/);
assert.equal(JSON.stringify([rm, pm, fg]), m0);
let r = c('stockApprove', { id });
assert(r.ok, r.error);
assert.equal(pm.length, 2);
let q = pm[1];
assert(q[0]);
assert(q[1] >= 0 && q[1] < 1);
assert.equal(q[2], 'Tape');
assert.equal(q[3] + q[4], 'ff', 'formula columns untouched');
assert.equal(q[5], 'Out');
assert.equal(q[6], 5);
assert(q[7].includes('Dispatch box · Taken by Pera · Approved by') && q[7].includes('App ' + id), q[7]);
let e = r.data.entries.find(x => x.id === id);
assert(e.m && e.ap);
assert.equal(r.data.items.find(x => x.n === 'Tape').out, 0);
assert.equal(r.data.moves.filter(x => x.n === 'Tape').length, 0, 'not shown twice');
c('stockApprove', { id });
SO.find(x => x[0] === id)[12] = '';
for (const k of w.keys()) if (/^s/.test(k)) w.cs.remove(k);
assert(c('stockApprove', { id }).ok);
assert.equal(pm.length, 2, 'never twice');
assert.equal(SO.find(x => x[0] === id)[12], 'Approved');
no(c('stockMaster', { ids: [id], on: false }), /already written/);
no(c('stockCancel', { id }, 'a@x.com'), /Already updated/);
// RM: unit changed to the unit of the master, after the last used row; exact name of the master
const n = rm.length;
id = out('Flour', 500, 'Gm', '=1+1', 'b@x.com');
assert(c('stockApprove', { id }).ok);
assert.equal(rm.length, n + 1);
assert.equal(rm[n][6], 0.5);
assert.equal(rm[n][5], 'Out');
assert(!/^=/.test(rm[n][7]));
// FG with its own columns
id = out('Sample Powder', 2, 'Pack', 'sample', 'b@x.com');
r = c('stockApprove', { id });
assert(r.ok, r.error);
q = fg[1];
assert.equal(q[2], 'Sample Powder ', 'name exactly as in the master');
assert.equal(q[5], 'Out');
assert.equal(q[6], 'Sample');
assert.equal(q[7], 2);
assert(!q[8]);
assert(q[11].includes(id));
assert.equal(q[12], 'Perb');
// reject: nothing written, and it cannot be approved later
const m1 = JSON.stringify([rm, pm, fg]);
id = out('Tape', 1, 'Pcs', '', 'a@x.com');
r = c('stockCancel', { id, reject: true });
assert(r.ok);
assert(r.data.entries.find(x => x.id === id).rj);
assert.equal(SO.at(-1)[14], 'Rejected');
no(c('stockApprove', { id }), /cancelled/);
assert.equal(r.data.items.find(x => x.n === 'Tape').out, 0);
id = out('Tape', 1, 'Pcs', '', 'a@x.com');
assert(!c('stockCancel', { id, reject: true }, 'a@x.com').data.entries.find(x => x.id === id).rj, 'own cancel is not a rejection');
assert.equal(JSON.stringify([rm, pm, fg]), m1);
// MIS already wrote it by hand: approve only marks
id = out('Tape', 7, 'Pcs', '', 'a@x.com');
pm.push([D(0), clock(Date.now() + 60000), 'Tape', '', '', 'Out', 7, 'by hand']);
const k = pm.length;
assert(c('stockApprove', { id }).ok);
assert.equal(pm.length, k, 'hand entry is not repeated');
// two equal stock outs: approving one leaves the other waiting
{
  const a = out('Oil', 1, 'Ltr', 'x'.repeat(200), 'boss@x.com'),
    b = out('Oil', 1, 'Ltr', '', 'boss@x.com');
  const z = c('stockApprove', { id: b });
  assert(z.ok, z.error);
  const f = i => z.data.entries.find(x => x.id === i);
  assert(f(b).m && !f(a).m, 'the other one still waits');
  const l = rm.length;
  assert(c('stockApprove', { id: a }).ok);
  assert.equal(rm.length, l + 1);
  assert(rm[l][7].endsWith('App ' + a));
  const h = c('stockFind', { q: 'oil' }).data;
  assert(h.moves.filter(x => x.q === 1).every(x => x.app));
}
// master switched off, item missing
id = out('Sample Powder', 1, 'Pack', '', 'b@x.com');
w.T.stk['Material Sheets'][3][4] = 'No';
no(c('stockApprove', { id }), /not switched on/);
w.T.stk['Material Sheets'][3][4] = 'Yes';
// the sheet refuses the quantity: the row is emptied again and the entry still waits
locked = true;
const f0 = fg.length;
no(c('stockApprove', { id }), /Nothing was changed/);
locked = false;
assert(
  (fg[f0] || []).every(x => !x),
  JSON.stringify(fg[f0])
);
assert(!SO.find(x => x[0] === id)[12]);
assert(c('stockApprove', { id }).ok);
assert.equal(fg[f0][7], 1);
// ---- stock in ----
{
  const inn = (n, q, u, why, e) => {
    const r = c('stockIn', { k: it(n).k, qty: q, unit: u, why, rid: Math.random() + '' }, e);
    assert(r.ok, r.error);
    assert(r.data.canIn);
    return SO.at(-1)[0];
  };
  const b0 = JSON.stringify([rm, pm, fg]),
    t0 = it('Tape');
  no(c('stockIn', { k: it('Oil').k, qty: 1, unit: 'Ltr' }, 'a@x.com'), /not in your room/);
  no(c('stockIn', { k: it('Tape').k, qty: 0, unit: 'Pcs' }, 'a@x.com'), /quantity/);
  let i = inn('Tape', 9, 'Pcs', 'Supplier', 'a@x.com');
  assert.equal(SO.at(-1)[16], 'In');
  assert.equal(SO[0][16], 'In / Out');
  assert.equal(JSON.stringify([rm, pm, fg]), b0, 'master untouched before approval');
  assert.equal(it('Tape').inn, 9);
  assert.equal(it('Tape').out, t0.out);
  assert.equal(it('Tape').st, t0.st);
  const o9 = out('Tape', 9, 'Pcs', '', 'a@x.com');
  assert.equal(SO.at(-1)[16], 'Out');
  pm.push([D(0), clock(Date.now() + 60000), 'Tape', '', '', 'Out', 9, 'by hand']);
  for (const k of w.keys()) if (/^s/.test(k)) w.cs.remove(k);
  let z = c('stock', {}).data;
  assert(!z.entries.find(x => x.id === i).m, 'an Out row never answers an In entry');
  assert(z.entries.find(x => x.id === o9).m);
  no(c('stockApprove', { id: i }, 'a@x.com'), /admin/i);
  const n = pm.length;
  assert(c('stockApprove', { id: i }).ok);
  assert.equal(pm.length, n + 1);
  assert.equal(pm[n][5], 'In');
  assert.equal(pm[n][6], 9);
  assert(/^Supplier · Added by Pera · Approved by .* · App /.test(pm[n][7]), pm[n][7]);
  c('stockApprove', { id: i });
  assert.equal(pm.length, n + 1);
  assert.equal(it('Tape').inn, 0);
  i = inn('Tape', 2, 'Pcs', '', 'a@x.com');
  c('stockCancel', { id: i, reject: true });
  no(c('stockApprove', { id: i }), /cancelled/);
  assert.equal(pm.length, n + 1);
  i = inn('Sample Powder', 4, 'Pack', 'production', 'b@x.com');
  const f = fg.length;
  assert(c('stockApprove', { id: i }).ok);
  assert.equal(fg[f][5], 'In');
  assert.equal(fg[f][6], 'Production');
  assert.equal(fg[f][7], 4);
  const B = c(
    'batch',
    {
      items: [
        { action: 'stockIn', payload: { k: it('Tape').k, qty: 3, unit: 'Pcs', rid: 'bi' } },
        { action: 'stockIn', payload: { k: it('Tape').k, qty: 3, unit: 'Pcs', rid: 'bi' } }
      ]
    },
    'a@x.com'
  );
  assert(B.ok && B.data.results.every(x => x.ok));
  assert.equal(it('Tape').inn, 3, 'offline In, saved once');
  SO.push(['Sold', new Date(), 'PM', 'Packing stock', 'Tape', '', 1, 'Pcs', '', '', 'Pera', 'a@x.com', '', '', '', '']);
  for (const k of w.keys()) if (/^s/.test(k)) w.cs.remove(k);
  assert.equal(c('stock', {}).data.entries.find(x => x.id === 'Sold').d, 'Out', 'rows from before = Out');
}
{
  // the quick picture after an approval = a full reading of the sheets
  const clr = () => {
    for (const k of w.keys()) if (/^s/.test(k)) w.cs.remove(k);
  };
  clr();
  const list = w.T[PM]['Packing Material'],
    ci = list[0].indexOf('Current Stock');
  const strip = d => JSON.stringify({ i: d.items, e: d.entries.map(({ mAt, mH, ...x }) => x).sort((a, b) => (a.id < b.id ? -1 : 1)), m: d.moves });
  const io = (a, q) => {
    const r = c(a, { k: it('Tape').k, qty: q, unit: 'Pcs', why: 'fast', rid: Math.random() + '' }, 'a@x.com');
    assert(r.ok, r.error);
    return SO.at(-1)[0];
  };
  for (const [a, q] of [
    ['stockOut', 3],
    ['stockIn', 11]
  ]) {
    const id = io(a, q),
      before = it('Tape').st,
      z = c('stockApprove', { id, rid: 'f' + id });
    assert(z.ok, z.error);
    const want = before + (a === 'stockIn' ? q : -q);
    assert.equal(z.data.items.find(x => x.n === 'Tape').st, want, 'stock right away');
    assert.equal(it('Tape').st, want);
    const k = pm.length,
      z2 = c('stockApprove', { id, rid: 'f' + id });
    assert(z2.ok);
    assert.equal(pm.length, k, 'sent twice, written once');
    assert.equal(it('Tape').st, want, 'not counted twice');
    const y = c('stockApprove', { id, rid: 'g' + id });
    assert(y.ok);
    assert.equal(pm.length, k);
    assert.equal(it('Tape').st, want);
    const q1 = strip(c('stock', {}).data);
    list[1][ci] = want;
    clr();
    assert.equal(strip(c('stock', { fresh: true }).data), q1, 'same as the full reading');
  }
  console.log('FAST = FULL');
}
console.log('APPROVE OK');
