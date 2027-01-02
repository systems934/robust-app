const { load, D, P, day, ymd, assert } = require('../lib/backend');
const { addStock, forgetStock, clock, RM, PM, FG } = require('../lib/stock');
const w = load({ sheets: { stock: 'stk' }, tables: T => addStock(T) });
const master = () => JSON.stringify([w.T[RM], w.T[PM]]);
const m0 = master();
const c = (a, p, e) => w.call(a, p, e);
const no = (r, x) => {
  assert(!r.ok);
  assert(x.test(r.error), r.error);
};
let r = c('home', {}, 'b@x.com');
assert.deepStrictEqual(r.data.stock.rooms, ['RM-1']);
assert(!('times' in r.data.stock));
assert.strictEqual(c('home', {}, 'c@x.com').data.stock, null);
no(c('stock', {}, 'c@x.com'), /not a room admin/);
r = c('stock', {}, 'b@x.com');
assert(r.ok, r.error);
assert.deepStrictEqual(
  r.data.items.map(x => x.n),
  ['Flour']
);
const k = r.data.items[0].k;
const all = c('stock', {}, 'boss@x.com').data;
assert.strictEqual(all.items.length, 4);
const oil = all.items.find(x => x.n === 'Oil').k,
  tape = all.items.find(x => x.n === 'Tape').k;
no(c('stockOut', { k: oil, qty: 1, unit: 'Ltr' }, 'b@x.com'), /not in your room/);
no(c('stockOut', { k, qty: -1 }, 'b@x.com'), /quantity/);
no(c('stockOut', { k, qty: 1, unit: 'Ltr' }, 'b@x.com'), /unit/i);
no(c('stockOut', { k: tape, qty: 1.5, unit: 'Pcs' }, 'a@x.com'), /whole/);
r = c('stockOut', { k, qty: 500, unit: 'Gm', why: '=HYPERLINK("x")', rid: 'r1' }, 'b@x.com');
assert(r.ok, r.error);
assert.strictEqual(r.data.items[0].out, 0.5);
assert.strictEqual(r.data.entries[0].as, '500 Gm');
assert(!('e' in r.data.entries[0]));
r = c('stockOut', { k, qty: 500, unit: 'Gm', rid: 'r1' }, 'b@x.com');
assert(r.ok);
assert.strictEqual(w.T.stk['Stock Out'].length, 2, 'retry saved once');
const row = w.T.stk['Stock Out'][1];
assert(row[1] instanceof Date || row[1].getTime);
assert.strictEqual(row[9][0], "'");
assert.strictEqual(row[10], 'Perb');
const at = new Date(Date.now() - 36e5).toISOString();
r = c(
  'batch',
  {
    items: [
      { action: 'stockOut', payload: { k, qty: 2, unit: 'Kg', rid: 'r2', at } },
      { action: 'stockCancel', payload: { id: 'x' } }
    ]
  },
  'b@x.com'
);
assert(r.data.results[0].ok && !r.data.results[1].ok);
assert.strictEqual(new Date(w.T.stk['Stock Out'][2][1]).toISOString(), at, 'offline time kept');
const h = c('home', {}, 'boss@x.com').data.stock;
assert.strictEqual(h.times.length, 2);
const id = row[0];
no(c('stockMaster', { ids: [id] }, 'b@x.com'), /admin/);
no(c('stockCancel', { id }, 'a@x.com'), /not yours/);
r = c('stockMaster', { ids: [id] }, 'boss@x.com');
assert(r.ok);
assert.strictEqual(r.data.items.find(x => x.k === k).out, 2);
no(c('stockCancel', { id }, 'b@x.com'), /Already updated/);
r = c('stockCancel', { id: w.T.stk['Stock Out'][2][0] }, 'b@x.com');
assert(r.ok);
assert.strictEqual(r.data.items[0].out, 0);
assert.strictEqual(w.T.stk['Stock Out'].length, 3);
r = c('stockMaster', { ids: [id], on: false }, 'boss@x.com');
assert.strictEqual(r.data.items.find(x => x.k === k).out, 0.5);
assert.strictEqual(master(), m0, 'masters untouched');
w.run('warmUp');

const mst = w.T[RM].Stock,
  fl = () => w.cs.removeAll(w.keys().filter(x => /^s/.test(x)));
fl();
r = c('stock', {}, 'boss@x.com').data;
assert.strictEqual(r.moves.length, 2);
assert.strictEqual(new Date(r.moves.find(x => x.n === 'Flour').at).getHours(), 17);
assert.strictEqual(r.moves.find(x => x.n === 'Oil').r, 'RM-2');
assert(r.all.some(x => x.r === 'Production' && !x.ok));
assert.deepStrictEqual(
  c('stock', {}, 'b@x.com').data.moves.map(x => x.n),
  ['Flour']
);
r = c('stockOut', { k, qty: 4, unit: 'Kg', rid: 'z1' }, 'b@x.com');
const nid = r.data.entries[0].id;
mst.push([D(0), clock(Date.now()), 'Flour', 'RF', 'Kg', 'Out', 5, 'other']);
fl();
assert(!c('stock', {}, 'boss@x.com').data.entries.find(x => x.id === nid).m, 'other quantity must not match');
mst.push([D(0), clock(Date.now()), 'Flour', 'RF', 'Kg', 'Out', 4, '']);
w.T[RM]['Raw Material'][1][5] = 41;
fl();
r = c('stock', {}, 'boss@x.com').data;
let en = r.entries.find(x => x.id === nid);
assert(en.m && en.auto, 'found by itself');
assert.strictEqual(r.items.find(x => x.k === k).st, 41);
assert.strictEqual(r.items.find(x => x.k === k).out, 0.5);
assert.strictEqual(r.moves.filter(x => x.q === 4).length, 0, 'not twice');
r = c('stockMaster', { ids: [nid], on: false }, 'boss@x.com').data;
assert(!r.entries.find(x => x.id === nid).m, 'undo wins');
mst.push([D(0), clock(Date.now()), 'Flour', 'RF', 'Gm', 'Out', 500, '']);
fl();
r = c('stock', {}, 'boss@x.com').data;
assert(r.entries.find(x => x.id === id));
console.log('stock backend OK');
w.T.stk['Material Sheets'][1][2] = 'Wrong';
w.cs.removeAll(w.keys());
r = c('stock', {}, 'boss@x.com');
assert(r.ok);
assert.strictEqual(r.data.errors.length, 1);
assert.strictEqual(r.data.items.length, 1);
