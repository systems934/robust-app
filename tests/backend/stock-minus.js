const { load, D, P, day, ymd, assert } = require('../lib/backend');
const { addStock, forgetStock, clock, RM, PM, FG } = require('../lib/stock');
const w = load({ sheets: { stock: 'stk' }, tables: T => addStock(T, { full: true }) });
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
{
  const T0 = pm,
    P = w.T[PM]['Packing Material'];
  const drop = () => {
    for (const k of w.keys()) if (/^s/.test(k)) w.cs.remove(k);
  };
  P.push([2, 'Sample Pouch 500g', '', 0, 0, '', 'Pcs', '', '', '', '', 'Packing stock']);
  drop();
  const S0 = () => SO.length,
    key = n => c('stock', {}).data.items.find(x => x.n === n).k,
    pt = key('Sample Pouch 500g'),
    tp = key('Tape');
  const o = (k, q, e = 'a@x.com', rid) => c('stockOut', { k, qty: q, unit: 'Pcs', rid }, e);
  let n = S0(),
    r;
  for (const e of ['a@x.com', 'boss@x.com']) {
    r = o(pt, 22, e);
    assert(!r.ok && r.error === 'Not enough stock: only 0 Pcs of Sample Pouch 500g is left. Stock out is not saved.', r.error);
  }
  assert.equal(S0(), n, 'nothing written');
  r = c('batch', { items: [{ action: 'stockOut', payload: { k: pt, qty: 22, unit: 'Pcs', rid: 'off1', at: new Date().toISOString() } }] }, 'a@x.com');
  assert(!r.data.results[0].ok && /only 0 Pcs/.test(r.data.results[0].error));
  assert.equal(S0(), n, 'offline entry also refused');
  const st = c('stock', {}).data.items.find(x => x.n === 'Tape'),
    left = st.st - st.out;
  assert(left > 4);
  assert(!o(tp, left + 1).ok);
  r = o(tp, left - 2);
  assert(r.ok, r.error);
  const id1 = SO[SO.length - 1][0];
  r = o(tp, 3);
  assert(!r.ok && /only 2 Pcs of Tape/.test(r.error), 'waiting entries count: ' + r.error);
  assert(o(tp, 2).ok, 'exactly all is fine');
  const id2 = SO[SO.length - 1][0];
  assert(!o(tp, 1).ok);
  c('stockCancel', { id: id2 }, 'a@x.com');
  assert(o(tp, 1).ok, 'a cancelled entry gives its stock back');
  // stock in is never blocked; the out works after the master has it
  assert(c('stockIn', { k: pt, qty: 22, unit: 'Pcs' }, 'a@x.com').ok);
  assert(!o(pt, 22).ok, 'stock in not approved yet');
  P[2][5] = 22;
  assert(o(pt, 22).ok, 'reads the sheet again before saying no');
  const id3 = SO[SO.length - 1][0];
  // approval: the master went down in the meantime
  P[2][5] = 5;
  const len = pm.length,
    row = JSON.stringify(SO.find(x => x[0] === id3));
  r = c('stockApprove', { id: id3 });
  assert(!r.ok && /only 5 Pcs of Sample Pouch 500g is left. Approve its stock in first, or reject this entry\.$/.test(r.error), r.error);
  assert.equal(pm.length, len);
  assert.equal(JSON.stringify(SO.find(x => x[0] === id3)), row);
  P[2][5] = '';
  assert(!c('stockApprove', { id: id3 }).ok, 'empty cell = 0');
  P[2][5] = 22;
  r = c('stockApprove', { id: id3 });
  assert(r.ok, r.error);
  {
    const q = pm.find(z => String(z[7]).includes(id3));
    assert(q && q[5] === 'Out' && q[6] === 22);
  }
  console.log('MINUS OK');
}
