// What a phone sees right after a Done, and how often the sheets are read for it.
const { load, P, assert } = require('../lib/backend');
const N = load(),
  me = P[1].e;
const H = (p, e = me) => {
  const r = N.call('home', p || {}, e);
  assert(r.ok, r.error);
  return r.data;
};
const batch = (action, payload) => N.call('batch', { items: [{ action, payload }] }, me).data;
/** Every saved copy is s seconds older */
const age = s => {
  for (const k of N.keys()) {
    if (/^(bl_|lc_)/.test(k)) {
      N.cs.remove(k);
      continue;
    }
    let o = null;
    try {
      o = JSON.parse(N.cs.get(k));
    } catch (e) {
      continue;
    }
    if (o && o.at) {
      o.at -= s * 1000;
      N.cs.put(k, JSON.stringify(o));
    }
  }
};

H();
age(1200);
H({ quick: true });
assert.equal(N.n.calls, 0, 'the first picture comes from the saved copies, no sheet is read');
let h = H();
assert(!N.n.tabs['chk/Master'], 'a phone never reads the big Master tab');

// checklist: done at once, and still done in the next answer
const t = h.checklist.find(c => !c.done),
  done = (d, id) => d.checklist.every(c => c.id !== id || c.done);
let b = batch('tickChecklist', { taskId: t.id, rid: 'q1' });
assert(b.results[0].ok, b.results[0].error);
assert(done(b.home, t.id) && done(H(), t.id));

// FMS: the order leaves the list at once and does not come back
const f = h.fms[0],
  open = d => d.fms.some(x => x.orderId === f.orderId && x.stepCode === f.stepCode);
b = batch('fmsDone', { orderId: f.orderId, stepCode: f.stepCode, rid: 'q2' });
assert(b.results[0].ok, b.results[0].error);
H({ quick: true }, P[3].e);
assert(!open(b.home) && !open(H()));

// a tick made with the Data Studio link shows after the background check
age(60);
const y = H().checklist.find(c => !c.done);
age(30);
N.T.chk.Consolidated.push([+y.id, new Date()]);
H({ quick: true });
assert(done(H(), y.id), 'tick from Data Studio');

assert(/Version/.test(N.raw("doGet({parameter:{speed:'1'}}).t")));
N.run('warmUp');
assert(/5-minute timer/.test(N.raw('doGet({}).t')));
console.log('SPEED OK');
