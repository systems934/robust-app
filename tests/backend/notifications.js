const { load, D, P, day, ymd, assert } = require('../lib/backend');

const cr = require('crypto');
const { push, pushServices, phone, jwt } = require('../lib/push');
const SENT = push.sent;
const N = load({ config: { EA_EMAILS: ['f@x.com'] }, context: pushServices, tables: T => (T.del['Task History'] = [Array(10).fill('h')]) }),
  T = N.T,
  ok = r => {
    assert(r.ok, r.error);
    return r.data;
  };
const HR = Date.prototype.getHours;
let HH = 20;
const warm = () => {
  Date.prototype.getHours = function () {
    return Math.abs(this - Date.now()) < 5000 ? HH : HR.call(this);
  };
  try {
    N.run('warmUp');
  } finally {
    Date.prototype.getHours = HR;
  }
};
const nt = i => ok(N.call('home', { quick: true }, P[i].e)).notes,
  age = () => {
    for (const k of N.keys()) if (/^(sp_|lc_|bl_)/.test(k)) N.cs.remove(k);
  };
warm();
assert(!SENT.length);
P.forEach((p, i) => assert.equal(nt(i).length, 0, 'first look tells nobody'));
warm();
P.forEach((p, i) => assert.equal(nt(i).length, 0));
const ph = P.map(p => phone()),
  two = phone('web.push.apple.com');
P.forEach((p, i) => ok(N.call('pushOn', { sub: ph[i].sub }, p.e)));
ok(N.call('pushOn', { sub: two.sub }, P[2].e));
const F = T.o2d.FMS,
  st = [8, 12, 16, 20, 25];
const add = (id, row) => {
  const i = F.findIndex((r, k) => k > 5 && !r[6]);
  const r = F[i];
  Object.assign(r, [new Date(), 'Shop One', 'Credit', 'Z', D(3), 'Courier', id]);
  st.forEach((c, k) => (r[c - 1] = D(1, 10, k)));
  return r;
};
const last = (i, re) => {
  const n = nt(i)[0];
  assert(n && re.test(n.t + ' | ' + n.b), JSON.stringify(n) + ' ' + re);
  return n;
};
// new order -> first step
let r = add('ORD-900');
T.o2d['Data'].push(['z']);
age();
warm();
last(0, /New order: Step0 .* ORD-900 · Shop One.*first step/);
assert.equal(SENT.length, 1);
let m = ph[0].open(SENT[0].payload);
assert(/ORD-900/.test(m.b));
assert.equal(jwt(SENT[0]), ok(N.call('home', { quick: true }, P[0].e)).config.pushKey);
// step done in the app -> next person at once, both phones
const done = (o, s, i, x) => N.call('batch', { items: [{ action: 'fmsDone', payload: { orderId: o, stepCode: s, rid: cr.randomUUID() } }] }, x || P[i].e).data.results[0];
SENT.length = 0;
assert(done('ORD-900', 'S1', 0).ok);
last(1, /Your turn: Step1 .*Pera has done Step0 for ORD-900 · Shop One\. Now you have to do: Step1/);
assert.equal(SENT.length, 1);
SENT.length = 0;
assert(done('ORD-900', 'S2', 1).ok);
last(2, /Perb Mam has done Step1/);
assert.equal(SENT.length, 2);
two.open(SENT.find(x => /apple/.test(x.url)).payload);
SENT.forEach(jwt);
age();
warm();
warm();
assert.equal(nt(2).length, 1, 'told once');
// answer No -> nobody; later Yes -> told
SENT.length = 0;
F.find(x => x[6] === 'ORD-900')[17] = 'No';
F.find(x => x[6] === 'ORD-900')[16] = new Date();
T.o2d.Data.push(['q']);
const n3 = nt(3).length;
age();
warm();
assert.equal(nt(3).length, n3, 'No = wait');
F.find(x => x[6] === 'ORD-900')[17] = 'Yes';
T.o2d.Data.push(['q']);
age();
warm();
last(3, /Perc has done Step2 for ORD-900/);
// admin did it
assert(done('ORD-900', 'S4', 0, 'boss@x.com').ok);
last(4, /Admin \(boss\) has done Step3/);
assert(done('ORD-900', 'S5', 4).ok);
age();
warm();
// same person does two steps
T.o2d['Doer Emails'][2][2] = P[0].e;
age();
for (const k of N.keys()) if (/dir/.test(k)) N.cs.remove(k);
add('ORD-901');
T.o2d.Data.push(['q']);
age();
warm();
assert(done('ORD-901', 'S1', 0).ok);
last(0, /You have done Step0 for ORD-901.*Now you have to do: Step1/);
// delegation tasks: no message to anyone
const f = day;
const cnts = () => P.map((p, i) => nt(i).length).join();
const c0 = cnts();
SENT.length = 0;
ok(N.call('eaAdd', { task: 'Clean shelf', name: 'Perb Mam', date: f(2) }, P[5].e));
T.del.Master.push(['zz1', 'Perd Mam', 'From sheet', D(1), '', '', D(1), 0, 'Pending']);
age();
warm();
assert.equal(cnts(), c0);
assert.equal(SENT.length, 0);
ok(N.call('eaAdd', { task: 'Boss task', name: 'Perb Mam', date: f(2) }, 'boss@x.com'));
{
  const n = nt(1)[0];
  assert.equal(n.k, 'd');
  assert(/New task from Admin \(boss\)/.test(n.t) && /Boss task · Due \d\d\//.test(n.b));
  assert.equal(SENT.length, 1);
  assert.equal(ph[1].open(SENT[0].payload).k, 'd');
}
const bt = T.del.Master.find(x => x[2] === 'Boss task');
ok(N.call('eaDoer', { taskId: bt[0], name: 'Perd Mam' }, P[5].e));
assert(/Boss task/.test(nt(3)[0].b));
// every day once: checklist + FMS
{
  SENT.length = 0;
  const a0 = cnts();
  HH = 6;
  warm();
  assert.equal(cnts(), a0, 'not before 7');
  HH = 7;
  age();
  warm();
  P.forEach((p, i) => {
    const h = ok(N.call('home', {}, p.e)),
      today = h.today,
      t = h.checklist.filter(x => !x.done && x.day === today),
      o = h.checklist.filter(x => !x.done && x.day < today).length,
      ad = h.delegations.filter(x => /^Admin/.test(x.by)).length,
      l = nt(i).slice(0, 3),
      C = l.find(x => x.k === 'c'),
      F2 = l.find(x => x.k === 'f' && /^FMS:/.test(x.t)),
      D = l.find(x => /still open/.test(x.t));
    assert.equal(!!C, t.length + o > 0);
    if (C) {
      assert(C.t.startsWith(t.length ? 'Today: ' + t.length + ' ' : 'Checklist: ' + o + ' '), C.t + ' ' + t.length + ' ' + o);
      if (o) assert(C.b.endsWith('Pending from earlier days: ' + o), C.b);
      if (t.length)
        assert(
          t.some(x => C.b.includes(x.task.replace(/\s+/g, ' ').slice(0, 45))),
          C.b
        );
    }
    assert.equal(!!F2, h.fms.length > 0);
    if (F2) assert(F2.t.startsWith('FMS: ' + h.fms.length + ' '), F2.t + ' ' + h.fms.length);
    assert.equal(!!D, ad > 0);
    if (D) assert(D.t.startsWith(ad + ' '));
  });
  assert(SENT.length > 0, 'pushed to phones');
  const a = cnts();
  HH = 11;
  age();
  warm();
  warm();
  assert.equal(cnts(), a, 'once a day');
  HH = 8;
  SENT.length = 0;
}
// many at once: one phone message, notes kept, size limit
for (let i = 0; i < 30; i++) {
  const r = add('ORD-X' + i);
  r[1] = 'काम '.repeat(30);
}
T.o2d.Data.push(['q']);
age();
warm();
const l = nt(0);
assert(l.length > 3 && l.length <= 25);
assert.equal(SENT.length, 1);
assert(/30 new things/.test(ph[0].open(SENT[0].payload).t));
// security + removal
for (const b of [
  { endpoint: 'https://evil.com/x', keys: ph[0].sub.keys },
  { endpoint: 'http://fcm.googleapis.com/x', keys: ph[0].sub.keys },
  { endpoint: 'https://fcm.googleapis.com.evil.com/x', keys: ph[0].sub.keys },
  { endpoint: ph[0].ep, keys: { p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'), auth: ph[0].sub.keys.auth } },
  {}
])
  assert(!N.call('pushOn', { sub: b }, P[0].e).ok);
assert.equal(ok(N.call('pushTest', {}, P[2].e)), 2);
ok(N.call('pushOff', { endpoint: two.ep }, P[0].e));
assert.equal(ok(N.call('pushTest', {}, P[2].e)), 2, 'others cannot switch it off');
ok(N.call('pushOff', { endpoint: two.ep }, P[2].e));
assert.equal(ok(N.call('pushTest', {}, P[2].e)), 1);
ok(N.call('pushOn', { sub: ph[2].sub }, P[3].e));
assert(/No phone is registered/.test(N.call('pushTest', {}, P[2].e).error), 'phone belongs to the last login');
push.code = 410;
N.call('pushTest', {}, P[4].e);
push.code = 201;
assert(/No phone is registered/.test(N.call('pushTest', {}, P[4].e).error), 'removed phone forgotten');
push.code = 403;
assert(/did not take.*403/.test(N.call('pushTest', {}, P[1].e).error));
push.code = 201;
assert(
  !Object.keys(ok(N.call('home', { quick: true }, P[0].e)).config).includes('push_key') &&
    !JSON.stringify(ok(N.call('home', { quick: true }, P[0].e))).includes(N.props.push_key)
);
for (let i = 0; i < 40; i++) {
  N.cs.remove('vapid_fcm.googleapis.com');
  ok(N.call('pushTest', {}, P[1].e));
}
SENT.slice(-40).forEach(q => {
  jwt(q);
  ph[1].open(q.payload);
});
// Hindi
{
  const L = [...Array(12)].map((_, i) => 'Clean room ' + i);
  let d = ok(N.call('translate', { list: [...L, L[0], ''] }, P[1].e));
  assert.equal(d.length, 14);
  assert.equal(d[3], 'हि Clean room 3');
  assert.equal(d[12], d[0]);
  assert.equal(d[13], '');
  const n = push.translated;
  ok(N.call('translate', { list: L }, P[2].e));
  assert.equal(push.translated, n, 'remembered');
  push.merge = true;
  d = ok(N.call('translate', { list: ['a b', 'c d'] }, P[1].e));
  assert.equal(d.join(), 'हि a b,हि c d', 'one by one when lines do not match');
  push.merge = false;
  push.limit = true;
  d = ok(N.call('translate', { list: ['new one'] }, P[1].e));
  assert.equal(d[0], '');
  push.limit = false;
  assert(/log in/i.test(N.call('translate', { list: ['x'] }, '').error));
  ok(N.call('pushOn', { sub: ph[1].sub, lang: 'hi' }, P[1].e));
  SENT.length = 0;
  ok(N.call('eaAdd', { task: 'Pack it', name: 'Perb Mam', date: f(2) }, 'boss@x.com'));
  let m = ph[1].open(SENT[0].payload);
  assert(/^हि New task/.test(m.t) && /^हि Pack it/.test(m.b) && m.k === 'd', JSON.stringify(m));
  push.limit = true;
  SENT.length = 0;
  ok(N.call('eaAdd', { task: 'Pack two', name: 'Perb Mam', date: f(2) }, 'boss@x.com'));
  m = ph[1].open(SENT[0].payload);
  assert(/^Pack two/.test(m.b), 'English when no translation');
  push.limit = false;
}
console.log('notifications backend OK');
