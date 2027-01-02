const { load, D, P, day, ymd, assert } = require('../lib/backend');
const { addStock, forgetStock, clock, RM, PM, FG } = require('../lib/stock');
const w = load({
    sheets: { stock: 'stk' },
    unquote: true,
    config: {
      EA_EMAILS: ['F@x.com'],
      REPORTS: [
        { name: 'Checklist', url: 'u1' },
        { name: 'PC', url: 'u2', only: ['f@x.com'] }
      ]
    },
    tables: T => addStock(T)
  }),
  T = w.T;
const c = (a, p, e = 'f@x.com') => w.call(a, p, e),
  ok = r => {
    assert(r.ok, r.error);
    return r.data;
  },
  no = (r, x) => {
    assert(!r.ok, 'should fail');
    assert(x.test(r.error), r.error);
  };
const M = T.del.Master,
  HD = () => M[0];
const n0 = M.length,
  row = id => M.find(r => String(r[0]).replace("'", '') === id),
  col = h => HD().indexOf(h);
const f = n => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  },
  ds = v => v.getFullYear() + '-' + String(v.getMonth() + 1).padStart(2, '0') + '-' + String(v.getDate()).padStart(2, '0');
for (const a of ['eaTasks', 'eaWork', 'eaAdd', 'eaDelete', 'eaRevise']) no(c(a, { taskId: 't1' }, 'b@x.com'), /Only the EA/);
assert(ok(c('eaTasks', {}, 'boss@x.com')).tasks.length);
let h = ok(c('home', {}));
assert(h.user.ea);
assert.deepStrictEqual(
  h.config.reports.map(x => x.name),
  ['PC', 'Checklist']
);
assert.deepStrictEqual(
  ok(c('home', {}, 'b@x.com')).config.reports.map(x => x.name),
  ['Checklist']
);
assert.strictEqual(ok(c('home', {}, 'b@x.com')).user.ea, false);
let d = ok(c('eaTasks', {}));
assert.strictEqual(d.tasks.filter(x => !x.done).length, M.slice(1).filter(r => r[8] === 'Pending').length);
// give (EA + admin + retry)
d = ok(c('eaAdd', { task: '=SUM(1)', name: 'Perb Mam', date: f(2), remark: 'urgent', rid: 'g1' }));
ok(c('eaAdd', { task: '=SUM(1)', name: 'Perb Mam', date: f(2), remark: 'urgent', rid: 'g1' }));
assert.strictEqual(M.length, n0 + 1, 'retry saved once');
let r = M[M.length - 1],
  id = r[0];
assert.strictEqual(r[col('Task')], '=SUM(1)');
assert.strictEqual(r[col('Remarks')], 'urgent');
assert.strictEqual(r[col('Given By')], 'Perf Mam');
{
  const was = JSON.stringify(M);
  for (const e of ['boss@x.com', 'b@x.com'])
    for (const a of [
      ...(e === 'b@x.com' ? ['eaAdd'] : []),
      'eaRevise',
      'eaDoer',
      'eaRemark',
      'eaDone',
      'eaDelete',
      'eaRestore',
      'doneDelegation',
      'reviseDelegation',
      'addDelegation'
    ]) {
      const p = { taskId: id, task: 'x', name: 'Perb Mam', date: f(6), remark: 'z' };
      no(c(a, p, e), /Only the EA/);
      assert(/Only the EA/.test(ok(c('batch', { items: [{ action: a, payload: p }] }, e)).results[0].error), a + e);
    }
  assert.strictEqual(JSON.stringify(M), was, 'nobody else changes the sheet');
}
ok(c('eaAdd', { task: 'From boss', name: 'Perb Mam', date: f(1) }, 'boss@x.com'));
assert.strictEqual(M[M.length - 1][col('Given By')], 'Admin (boss)');
assert(ok(c('batch', { items: [{ action: 'eaAdd', payload: { task: 'Boss two', name: 'Perc', date: f(1) } }] }, 'boss@x.com')).results[0].ok);
{
  const T2 = ok(c('eaTasks', {})).tasks.find(x => x.task === 'Boss two');
  assert.strictEqual(T2.by, 'Admin (boss)');
  no(c('eaDelete', { taskId: T2.id }, 'c@x.com'), /Only the EA/);
  const n0 = M.length,
    g = ok(c('eaDelete', { taskId: T2.id }, 'boss@x.com'));
  assert(M.length === n0 - 1 && !M.some(x => x[0] === T2.id) && M.some(x => x[0] === id));
  assert(g.gone.some(x => x.id === T2.id));
  assert.strictEqual(ok(c('home', { fresh: true }, 'c@x.com')).delegations.length, 0);
  ok(c('eaRestore', { taskId: T2.id }));
  assert(M.some(x => x[0] === T2.id));
}
{
  const D = ok(c('home', { fresh: true }, 'b@x.com')).delegations;
  assert.deepStrictEqual(
    D.map(x => x.task),
    ['From boss'],
    'only what admin gave'
  );
  no(c('reviseDelegation', { taskId: D[0].id, date: f(3) }, 'b@x.com'), /Only the EA/);
  assert(c('doneDelegation', { taskId: D[0].id }, 'c@x.com').error, 'not of another');
  ok(c('doneDelegation', { taskId: D[0].id }, 'b@x.com'));
  assert.strictEqual(M.find(x => x[0] === D[0].id)[col('Status')], 'Completed');
  assert.strictEqual(ok(c('home', { fresh: true }, 'b@x.com')).delegations.length, 0);
}
assert.strictEqual(ok(c('eaTasks', {}, 'boss@x.com')).me, 'Admin (boss)');
for (const e of ['b@x.com', 'c@x.com', 'boss@x.com']) {
  const h2 = ok(c('home', { fresh: true }, e));
  assert(h2.delegations.every(x => /^Admin/.test(x.by)));
  assert(!JSON.stringify(h2).includes('SUM(1)'), 'not sent to ' + e);
}
assert(
  ok(c('eaTasks', {}, 'boss@x.com')).tasks.some(x => x.id === id),
  'admin can look'
);
no(c('eaAdd', { task: 'x', name: 'Nobody', date: f(1) }), /person/);
// revise twice + third keeps history
no(c('eaRevise', { taskId: id, date: f(-1) }), /past/);
no(c('eaRevise', { taskId: id, date: f(2) }), /already the date/);
for (const k of [3, 4, 5]) ok(c('eaRevise', { taskId: id, date: f(k), remark: 'r' + k }));
r = row(id);
assert.strictEqual(ds(r[col('First Date')]), f(2));
assert.strictEqual(ds(r[col('Revision 1')]), f(3));
assert.strictEqual(ds(r[col('Latest Revision')]), f(5));
assert.strictEqual(r[col('Total Revisions')], 3);
let x = ok(c('eaTasks', {})).tasks.find(z => z.id === id);
assert.strictEqual(x.hist.filter(z => z.act === 'Date changed').length, 3);
assert.deepStrictEqual(
  x.hist.filter(z => z.act === 'Date changed').map(z => z.now),
  [f(3), f(4), f(5)]
);
assert.strictEqual(x.remark, 'r5');
// doer
ok(c('eaDoer', { taskId: id, name: 'Perc' }));
assert.strictEqual(row(id)[1].trim(), 'Perc');
no(c('eaDoer', { taskId: id, name: 'Perc' }), /already with/);
ok(c('eaRemark', { taskId: id, remark: '' }));
assert.strictEqual(row(id)[col('Remarks')], '');
ok(c('eaRemark', { taskId: id, remark: 'final' }));
// delete only that row, then bring back
const before = JSON.stringify(M.filter(z => z[0] !== id)),
  copy = JSON.stringify(row(id));
d = ok(c('eaDelete', { taskId: id, remark: 'mistake' }));
assert(!row(id));
assert.strictEqual(JSON.stringify(M), before, 'other rows untouched');
assert.strictEqual(d.gone[0].id, id);
assert.strictEqual(d.gone[0].note, 'mistake');
no(c('eaDelete', { taskId: id }), /not found/);
d = ok(c('eaRestore', { taskId: id }));
assert(!d.gone.length);
assert.strictEqual(JSON.stringify(row(id)).replace(/,""\]$/, ']'), copy.replace(/,""\]$/, ']'), 'same row back');
no(c('eaRestore', { taskId: id }), /already/);
ok(c('eaDone', { taskId: id }));
assert.strictEqual(row(id)[8], 'Completed');
assert(row(id)[col('Completed On')]);
no(c('eaRevise', { taskId: id, date: f(9) }), /completed/);
assert(ok(c('eaTasks', {})).tasks.find(z => z.id === id).doneOn);
const hw = HD();
assert.strictEqual(new Set(hw.filter(String)).size, hw.filter(String).length, 'no double heading: ' + hw);
console.log('headings', hw.slice(9).join('|'));
const a = ok(c('eaWork', {})).work,
  b = ok(c('dashboard', { ranges: {} }, 'boss@x.com')).base.work;
assert.deepStrictEqual(a.map(z => [z.name, z.items.length]).sort(), b.map(z => [z.name, z.items.length]).sort());
assert(T.stk['Task History'].length > 8);
console.log('EA backend OK');
