// Admin: another period shows at once without a new request; a Data Studio report is loaded once and is hidden on other pages.
const { screen, serve, pin, assert, START } = require('../lib/app');
const { fakeServer, home, enter } = require('../lib/fake-server');

screen('REPORTS', async ({ context }) => {
  const web = await serve(),
    t = START.slice(0, 10);
  let loads = 0;
  const reports = ['Checklist', 'FMS'].map(name => ({ name, url: 'https://rep.test/reporting/' + name }));
  const data = home(t, { config: { reports, links: [], orderFormUrl: '', stepFields: {} } });
  data.user.role = 'admin';
  const base = {
    today: t,
    lateAfter: '10:30',
    attendance: [{ name: 'Pera', status: 'In office', inTime: '09:41', outTime: '', hours: 3 }],
    checklist: { due: 24, done: 15 },
    delegation: { pending: 2, overdue: 1, list: [] },
    fms: { steps: [{ code: 'S1', name: 'PI', doer: 'P', pending: 1, delayed: 0 }], pending: [], totals: { open: 1, orders: 2 } }
  };
  const zero = { p: 0, d: 0, ot: 0 },
    n = { today: 1, week: 5, lastweek: 6, month: 20 };
  const c = await context({ serviceWorkers: 'block' });
  await c.route('https://rep.test/**', r => {
    loads++;
    r.fulfill({ contentType: 'text/html', body: '<h2>Report</h2>' });
  });
  const calls = await fakeServer(c, (action, q) =>
    action !== 'dashboard'
      ? { ok: true, data }
      : {
          ok: true,
          data: {
            base,
            span: q.ranges,
            mis: Object.fromEntries(
              Object.keys(q.ranges).map(k => [k, [{ name: 'Pera', chk: { p: n[k], d: n[k], ot: n[k] }, del: zero, fms: zero, att: { p: 1, l: 0 } }]])
            )
          }
        }
  );
  const p = await c.newPage();
  await enter(p, web.url, pin);
  await p.waitForFunction(() => team());
  await p.evaluate(() => {
    S.teamSeg = 'score';
    go('team');
  });
  for (const k of ['month', 'lastweek', 'today', 'month']) {
    await p.evaluate(k => setRange(k), k);
    assert((await p.textContent('#app')).includes(`${n[k]}/${n[k]}`), k + ' shows at once');
  }
  assert.equal(calls.filter(x => x === 'dashboard').length, 1, 'one request for all periods');

  await p.evaluate(() => {
    S.rep = 0;
    go('dash');
  });
  await p.waitForSelector('#rephost', { state: 'visible' });
  await p.waitForTimeout(400);
  const first = loads,
    box = s =>
      p.evaluate(s => {
        const b = document.querySelector(s).getBoundingClientRect();
        return [b.x, b.y, b.width, b.height].map(Math.round);
      }, s);
  assert(first > 0);
  assert.deepEqual(await box('#rephost'), await box('#repslot'), 'the report stands in its place');
  await p.evaluate(() => go('home'));
  assert(!(await p.isVisible('#rephost')));
  await p.evaluate(() => go('dash'));
  await p.waitForTimeout(300);
  assert.equal(loads, first, 'not loaded again');
  await p.evaluate(() => lockApp());
  assert(!(await p.isVisible('#rephost')), 'hidden on the lock screen');
  web.close();
});
