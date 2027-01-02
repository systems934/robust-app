const { load, D, P, day, ymd, assert } = require('../lib/backend');
const X = ['', '', '', '', '', '', '', ''];
const row = (d, p, a, b, r) => ['', '', d, p, a, b, 1, r || ''];
const S = [
  X,
  X,
  X,
  X,
  ['', '', 'Date', 'Particulars', 'Cash IN', 'Cash OUT', 'Balance ', 'Remarks'],
  row('09/02/2026', 'Opening Balance', '', 1000),
  row('02/09/2026', 'Bike Fuel', '', 250),
  row('13/12/2026', 'Porter', '', 80.5, 'Shop'),
  X.slice(),
  X.slice()
].map(x => x.slice());
let locked = false; // true: the sheet refuses the save
/** What the formulas of the tab "Expense Sheet" make out of the entries */
const view = () => {
  const o = Array.from({ length: 8 }, () => Array(10).fill(''));
  S.forEach((x, i) => {
    if (i < 5) return;
    const [d, p, a, b, , r] = x.slice(2);
    if ([d, p, a, b, r].every(z => z === '' || z === undefined)) return o.push(['']);
    const m = String(d).match(/(\d+)\/(\d+)\/(\d+)/),
      w = (p + ' ' + (r || '')).toLowerCase(),
      plain = z => String(z || '').replace(/^'/, '');
    const kind = /opening/i.test(p) ? 'Opening balance' : !b ? 'Cash received' : /fuel/.test(w) ? 'Fuel' : 'Other';
    o.push([i + 1, m ? new Date(+m[3], m[2] - 1, +m[1]) : '', plain(p), kind, a || '', b || '', 0, plain(r), d ? '' : 'Date missing']);
  });
  return o;
};
const w = load({
  sheets: { expense: 'exp' },
  config: { EXPENSE_EMAILS: ['B@x.com ', 'd@x.com'], EXPENSE_VIEW_EMAILS: ['c@x.com'] },
  view: (book, tab) => (tab === 'Expense Sheet' ? view() : null),
  formula: tab => (tab === 'Expense Sheet' ? "=IFERROR(COUNTA(INDEX('Office Expense-2026'!$C:$F,1,0)))" : ''),
  onSet: (tab, r, c, x, many) => {
    if (locked && (!many || c === 8)) throw Error('protected');
  }
});
const sheet = w.meta('exp', 'Office Expense-2026');
w.T.exp = {
  'Office Expense-2026': S,
  'Expense Summary': [
    ...Array(9).fill(Array(12).fill('')),
    ['', '', '', '', '', '', '', '', '', '', 'Fuel ', 'Fuel'],
    ['', '', '', '', '', '', '', '', '', '', 'vrl', 'VRL & courier']
  ]
};
const me = 'b@x.com',
  c = (a, p, e = me) => w.call(a, p, e),
  no = (r, x) => {
    assert(!r.ok, 'should be refused');
    assert(x.test(r.error), r.error);
  };
const iso = day,
  dmy = s => s.split('-').reverse().join('/');
// who sees it
assert.deepEqual(c('home', {}).data.expense, { edit: true });
assert.deepEqual(c('home', {}, 'c@x.com').data.expense, { edit: false });
{
  const q = c('exp', {}, 'boss@x.com').data;
  assert.deepEqual(c('home', {}, 'boss@x.com').data.expense, { edit: false });
  assert.equal(q.people.length, 2);
  assert(/^Perb/.test(q.people[0]) && /^Perd/.test(q.people[1]));
  assert.equal(q.edit, false);
  assert.equal(q.rows.length, 3);
}
for (const e of ['a@x.com', 'boss@x.com']) {
  if (e[0] === 'a') {
    assert(!('expense' in c('home', {}, e).data));
    no(c('exp', {}, e), /not open for your email/);
  }
  no(c('expAdd', { dir: 'Out', amt: 5, what: 'x', date: iso(0) }, e), /cannot add/);
  assert(!c('batch', { items: [{ action: 'expAdd', payload: { dir: 'Out', amt: 5, what: 'x', date: iso(0) } }] }, e).data.results[0].ok);
}
assert(!c('exp', {}, 'nobody').ok);
let d = c('exp', {}, 'c@x.com').data;
assert.equal(d.edit, false);
assert.equal(d.rows.length, 3);
assert.deepEqual(d.rules, [
  ['fuel', 'Fuel'],
  ['vrl', 'VRL & courier']
]);
no(c('expAdd', { dir: 'Out', amt: 5, what: 'x', date: iso(0) }, 'c@x.com'), /cannot add/);
assert.deepEqual(d.rows[2], { i: 8, d: '2026-12-13', p: 'Porter', c: 'Other', a: 0, o: 80.5, r: 'Shop', k: '', by: '' });
const old = () => JSON.stringify(S.slice(0, 8).map((x, i) => (i === 4 ? x.slice(0, 8) : x))),
  before = old();
// money out: first empty row, the same columns as by hand
let r = c('expAdd', { dir: 'Out', amt: 120.456, what: '  Fuel ', why: '=1+1', date: iso(-3), rid: 'r1' });
assert(r.ok, r.error);
assert.deepEqual(S[8].slice(2, 8), [dmy(iso(-3)), 'Fuel', '', 120.46, 1, "'=1+1"]);
assert.equal(sheet.formats['9,3'], '@');
const f = sheet.formulas;
assert.equal(f['9,7'], '=(G8+E9)-F9');
assert(/Added in the app by Perb.* · App r1$/.test(sheet.notes['9,4']));
// this person sees only the own entry, admin sees all
assert.equal(r.data.rows.length, 1);
assert.equal(r.data.rows[0].o, 120.46);
assert.equal(r.data.rows[0].d, iso(-3));
assert.equal(c('exp', {}, 'boss@x.com').data.rows.length, 4);
assert.equal(S[4][8], 'Added By');
assert(/^Perb/.test(S[8][8]), S[8][8]);
assert(/^Perb/.test(r.data.rows[0].by));
// money in, no text = Cash received
r = c('expAdd', { dir: 'In', amt: 5000, what: '', why: '', date: iso(0), rid: 'r2' });
assert(r.ok, r.error);
assert.deepEqual(S[9].slice(2, 8), [dmy(iso(0)), 'Cash received', 5000, '', 1, '']);
assert.equal(f['10,7'], '=(G9+E10)-F10');
// sent twice (also when the short memory is gone): saved once
c('expAdd', { dir: 'In', amt: 5000, what: '', date: iso(0), rid: 'r2' });
assert.equal(S.length, 10);
for (const k of w.keys()) if (/^rid_/.test(k)) w.cs.remove(k);
r = c('expAdd', { dir: 'In', amt: 5000, what: '', date: iso(0), rid: 'r2' });
assert(r.ok);
assert.equal(r.data.rows.length, 2);
assert.equal(S.length, 10);
// offline work: several at once, once each
S.push(X.slice());
let b = c('batch', {
  items: [1, 2, 2].map(i => ({ action: 'expAdd', payload: { dir: 'Out', amt: i * 10, what: 'Porter', date: iso(-1), rid: 'b' + i, at: new Date().toISOString() } }))
});
assert(
  b.data.results.every(x => x.ok),
  JSON.stringify(b.data.results)
);
assert.equal(S.filter(x => /Porter/.test(x[3])).length, 3);
assert.deepEqual([S[10][5], S[11][5]], [10, 20]);
assert.equal(c('exp', {}).data.rows.length, 4);
// refused
const n0 = S.length,
  bad = (p, x) => no(c('expAdd', { dir: 'Out', amt: 5, what: 'x', date: iso(0), ...p }), x);
bad({ amt: 0 }, /amount/);
bad({ amt: 'abc' }, /amount/);
bad({ amt: -5 }, /amount/);
bad({ amt: 2e7 }, /amount/);
bad({ what: '' }, /what the money/);
bad({ date: iso(1) }, /90 days/);
bad({ date: iso(-120) }, /90 days/);
bad({ date: '2026-02-31' }, /date/);
bad({ date: 'x' }, /date/);
bad({ what: 'Opening shop' }, /opening/);
locked = true;
bad({ rid: 'z' }, /Nothing was saved/);
locked = false;
assert((S[n0] || X).slice(2, 6).every(x => !x) && !(S[n0] || X)[7] && !(S[n0] || X)[8]);
S[4][4] = 'Other';
bad({}, /columns of the expense sheet/);
S[4][4] = 'Cash IN';
assert(c('expAdd', { dir: 'Out', amt: 7, what: '12/5 bill', date: iso(0), rid: 'z2' }).ok);
assert.equal(S[n0][3], "'12/5 bill");
assert.equal(old(), before, 'old rows untouched');
{
  assert.deepEqual(c('home', {}, 'd@x.com').data.expense, { edit: true });
  const n = S.length,
    q = c('expAdd', { dir: 'Out', amt: 33, what: 'Tea', date: iso(0), rid: 'd1' }, 'd@x.com');
  assert(q.ok, q.error);
  assert(/^Perd/.test(S[n][8]));
  const B = c('exp', {}, 'boss@x.com').data.rows,
    l = B[B.length - 1];
  assert(/^Perd/.test(l.by) && l.p === 'Tea', 'admin sees who');
  assert.equal(B[1].by, '', 'old rows have no name');
  const m = S.length;
  c('batch', { items: [{ action: 'expAdd', payload: { dir: 'Out', amt: 4, what: 'Pen', date: iso(0), rid: 'd2' } }] }, 'd@x.com');
  assert(/^Perd/.test(S[m][8]));
  S[4][8] = 'Bill no';
  bad({}, /columns of the expense sheet/);
  S[4][8] = '';
  assert(c('expAdd', { dir: 'Out', amt: 2, what: 'Pin', date: iso(0), rid: 'd3' }, 'd@x.com').ok);
  assert.equal(S[4][8], 'Added By');
}
assert(/expense: connected/.test(w.raw('doGet({}).t')));
console.log('EXPENSE BACKEND OK');
