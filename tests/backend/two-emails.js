const { load, D, P, day, ymd, assert } = require('../lib/backend');
const { addStock, forgetStock, clock, RM, PM, FG } = require('../lib/stock');
const w = load({ sheets: { stock: 'stk' }, tables: T => addStock(T) }),
  T = w.T;
// a@x.com has checklist / FMS; the same person has delegation + room under a2@x.com
T.del['Doer List'].forEach(r => {
  if (r[1] === 'a@x.com') r[1] = 'a2@x.com';
});
T.stk['Room Admins'][1][2] = 'a2@x.com';
const own = ['b', 'c', 'd', 'e', 'f'].map(x => x + '@x.com'),
  cnt = e => {
    const r = w.call('home', { fresh: true }, e);
    assert(r.ok, r.error);
    const d = r.data;
    return [d.checklist.length, d.delegations.length, d.fms.length, d.stock ? d.stock.rooms.length : 0].join();
  };
const s2 = w.raw('PropertiesService.getScriptProperties()');
s2.setProperty('s_a2@x.com', JSON.stringify({ e: 'a2@x.com', t: Date.now() }));
const before = own.map(cnt),
  a0 = cnt('a@x.com'),
  b0 = cnt('a2@x.com');
console.log('before  main', a0, '| other', b0);
T.stk['Same Person'] = [
  ['Name', 'Main Email', 'Other Email'],
  ['Pera', 'a@x.com', 'A2@x.com '],
  ['Bad', 'boss@x.com', 'b@x.com'],
  ['Bad2', 'c@x.com', 'boss@x.com']
];
w.cs.removeAll(w.keys().filter(k => /^(s|dir)/.test(k)));
const a1 = cnt('a@x.com'),
  b1 = cnt('a2@x.com');
console.log('after   main', a1, '| other', b1);
assert.strictEqual(a1, b1);
const n = a1.split(',').map(Number);
assert(
  n.every((x, i) => (i === 1 ? x === 0 : x > 0)),
  'three parts show, no delegation'
);
assert.deepStrictEqual(own.map(cnt), before, 'others unchanged');
assert(!w.call('dashboard', { ranges: {} }, 'b@x.com').ok, 'no admin rights by alias');
assert(w.call('dashboard', { ranges: {} }, 'boss@x.com').ok);
const d = w.call('home', {}, 'a2@x.com').data,
  k = w.call('stock', {}, 'a2@x.com').data.items[0].k;
assert(w.call('stockOut', { k, qty: 1, unit: 'Pcs', rid: 'q' }, 'a2@x.com').ok);
assert(w.call('stock', {}, 'a@x.com').data.entries[0].own);
const c = d.checklist.find(x => !x.done);
if (c) assert(w.call('tickChecklist', { taskId: c.id }, 'a2@x.com').ok);
assert(w.call('fmsDone', { orderId: d.fms[0].orderId, stepCode: d.fms[0].stepCode }, 'a2@x.com').ok);
assert(/Only the EA/.test(w.call('doneDelegation', { taskId: T.del.Master[1][0] }, 'a2@x.com').error));
const wk = w.call('dashboard', { ranges: {} }, 'boss@x.com').data.base.work.filter(x => /^Pera/.test(x.name));
assert.strictEqual(wk.length, 1);
console.log('two emails OK');
