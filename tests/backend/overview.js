const { load, D, P, day, ymd, assert } = require('../lib/backend');
const { addStock, forgetStock, clock, RM, PM, FG } = require('../lib/stock');
const w = load({ sheets: { stock: 'stk' }, tables: T => addStock(T) });
let r = w.call('dashboard', { ranges: {} }, 'boss@x.com');
assert(r.ok, r.error);
const b = r.data.base;
assert(!w.call('dashboard', { ranges: {} }, 'a@x.com').ok);
const T = w.T,
  t0 = new Date();
t0.setHours(23, 59, 59, 0);
const on = d => ymd(new Date(d)),
  today = day(0);
const pend = T.chk.Master.slice(1).filter(x => x[6] <= t0 && !x[7] && on(x[6]) >= on(Date.now() - 30 * 864e5));
const cnt = k => b.work.reduce((a, p) => a + p.items.filter(i => i.k === k).length, 0);
assert.strictEqual(cnt('c'), pend.length);
assert.strictEqual(cnt('d'), T.del.Master.slice(1).filter(x => x[8] === 'Pending').length);
assert.strictEqual(cnt('f'), b.fms.pending.length);
assert.strictEqual(b.trend.length, 7);
b.trend.forEach(x => {
  const l = T.chk.Master.slice(1).filter(y => on(y[6]) === x.d);
  assert.strictEqual(x.p, l.length);
  assert.strictEqual(x.n, l.filter(y => y[7]).length);
});
assert.strictEqual(b.did.chk, T.chk.Master.slice(1).filter(x => x[7] && on(x[7]) === today).length);
P.forEach(p => {
  const h = w.call('home', {}, p.e).data,
    m = b.work.find(x => x.name === p.n);
  assert.strictEqual(h.checklist.filter(x => !x.done).length + h.fms.length, m ? m.items.filter(z => z.k !== 'd').length : 0, p.n);
  assert.strictEqual(h.delegations.length, 0);
});
const M = T.chk.Master.slice(1),
  wk = b.trend.map(x => x.d);
assert.strictEqual(b.log.length, M.filter(x => wk.includes(on(x[6])) || (x[7] && on(x[7]) === today)).length);
b.log.filter(x => x.a).forEach(x => assert(/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(x.a) && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(x.p)));
const hc = w.call('home', {}, 'a@x.com').data.checklist,
  op = hc.find(x => x.overdue);
let z = w.call('tickChecklist', { taskId: op.id }, 'a@x.com').data.checklist.find(x => x.id === op.id);
assert(z && z.done && z.doneOn.slice(0, 10) === today && z.planned === op.planned, 'old task done today stays with both dates');
forgetStock(w);
z = w.call('home', { fresh: true }, 'a@x.com').data.checklist.find(x => x.id === op.id);
assert(z && z.done && z.doneOn.slice(0, 10) === today, 'also after a full read');
console.log('overview OK: people', b.work.length, 'pending c/d/f', cnt('c'), cnt('d'), cnt('f'), 'bytes', JSON.stringify(b).length);
