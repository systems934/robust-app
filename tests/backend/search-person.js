const { load, D, P, day, ymd, assert } = require('../lib/backend');
const { addStock, forgetStock, clock, RM, PM, FG } = require('../lib/stock');
const w = load({ sheets: { stock: 'stk' }, tables: T => addStock(T) });
const c = (a, p, e) => w.call(a, p, e),
  R = RM,
  yr = new Date().getFullYear();
w.T[R].Stock.push([new Date(yr - 2, 3, 5), '10:15 am', 'Flour', 'RF', 'Kg', 'In', 77, 'old year']);
const m0 = JSON.stringify(w.T[R]);
let r = c('stockFind', { q: 'flour' }, 'boss@x.com');
assert(r.ok, r.error);
let d = r.data;
assert.deepStrictEqual(
  d.moves.map(x => x.q),
  [3, 77],
  'all years, newest first'
);
assert(d.years.includes(String(yr - 2)));
d = c('stockFind', { q: '', year: String(yr - 2) }, 'boss@x.com').data;
assert.deepStrictEqual(
  d.moves.map(x => x.q),
  [77]
);
d = c('stockFind', { q: 'oil' }, 'boss@x.com').data;
assert.strictEqual(d.moves.length, 2, 'the 90-day-old row too');
d = c('stockFind', { q: 'oil' }, 'b@x.com').data;
assert.strictEqual(d.moves.length + d.entries.length, 0, 'other rooms hidden');
assert(!c('stockFind', { q: 'a' }, 'c@x.com').ok);
const k = c('stock', {}, 'b@x.com').data.items[0].k;
assert(c('stockOut', { k, qty: 2, unit: 'Kg', rid: 'r' }, 'b@x.com').ok);
d = c('stockFind', { q: 'flour' }, 'b@x.com').data;
assert.strictEqual(d.entries.length, 1, 'new entry found at once');
assert(d.entries[0].own && !('e' in d.entries[0]));
assert.strictEqual(JSON.stringify(w.T[R]), m0, 'master untouched');
// one person = same numbers as the score table, for every person
const t = c('home', {}, 'boss@x.com').data.today,
  from = day(-9),
  rs = c('dashboard', { ranges: { week: { from, to: t } } }, 'boss@x.com');
assert(rs.ok, rs.error);
let n = 0;
for (const rk of ['week', 'lastweek', 'month'])
  for (const m of rs.data.mis[rk]) {
    const o = c('person', { name: m.name, ...rs.data.span[rk] }, 'boss@x.com');
    assert(o.ok, o.error);
    const p = o.data;
    assert.deepStrictEqual(
      [
        p.chk.length,
        p.chk.filter(x => x.a).length,
        p.del.length,
        p.del.filter(x => x.done).length,
        p.fms.length,
        p.fms.filter(x => x.a).length,
        p.att.filter(x => x.i).length
      ],
      [m.chk.p, m.chk.d, m.del.p, m.del.d, m.fms.p, m.fms.d, m.att.p],
      m.name
    );
    n++;
  }
assert(n > 2, 'people compared ' + n);
assert(!c('person', { name: 'Pera', from, to: t }, 'b@x.com').ok, 'staff cannot');
assert(!c('person', { name: 'Pera', from: 'x', to: t }, 'boss@x.com').ok);
console.log('search + person OK, people compared', n);
