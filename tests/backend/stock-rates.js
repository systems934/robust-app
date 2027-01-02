const { load, D, P, day, ymd, assert } = require('../lib/backend');
const { addStock, forgetStock, clock, RM, PM, FG } = require('../lib/stock');
const w = load({ sheets: { stock: 'stk' }, tables: T => addStock(T, { full: true, rates: true }) });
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

let I = c('stock', {}).data.items,
  g = n => {
    const x = I.find(x => x.n.trim() === n);
    return [x.p, x.sp].join();
  };
assert.equal(g('Flour'), '1062.5,0');
assert.equal(g('Tape'), '4.5,0');
assert.equal(g('Oil'), '0,0');
assert.equal(g('Sample Powder'), '600,1');
for (const e of ['a@x.com', 'b@x.com']) {
  const r = c('stock', {}, e);
  assert(r.ok && r.data.items.length);
  assert(!/"s?p":/.test(JSON.stringify(r.data)), 'no rates for staff');
}
const o = c('stockOut', { k: c('stock', {}, 'a@x.com').data.items[0].k, qty: 1, unit: 'Pcs', why: '', rid: 'z1' }, 'a@x.com');
assert(o.ok && !/"s?p":/.test(JSON.stringify(o.data)));
console.log('RATES OK');
