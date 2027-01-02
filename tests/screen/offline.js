// Done without internet: waits on the phone and is saved once when the internet is back. The backend here is an old one without "batch".
const path = require('path');
const { screen, pin, assert, START, DOCS } = require('../lib/app');
const { fakeServer, home, enter } = require('../lib/fake-server');

screen('OFFLINE', async ({ context }) => {
  const t = START.slice(0, 10),
    task = (id, name) => ({ id, task: name, freq: 'Daily', day: t, planned: t + ' 11:00', done: false });
  const data = home(t, { checklist: [task('1', 'Stock count'), task('2', 'Dispatch register')] });
  const c = await context();
  let offline = false; // setOffline alone does not stop the made-up server
  const calls = await fakeServer(
    c,
    (action, q) => {
      if (action === 'batch') return { ok: false, error: 'Unknown action: batch' };
      if (action === 'tickChecklist')
        Object.assign(
          data.checklist.find(x => x.id === q.taskId),
          { done: true, doneAt: '13:30' }
        );
      return { ok: true, data };
    },
    { offline: () => offline }
  );
  const p = await c.newPage();
  await enter(p, 'file://' + path.join(DOCS, 'index.html'), pin);
  await p.evaluate(() => go('checklist'));
  await p.waitForTimeout(600);
  offline = true;
  await c.setOffline(true);
  await p.click('[aria-label="Done: Stock count"]');
  await p.waitForTimeout(300);
  await p.click('#go');
  await p.waitForTimeout(400);
  assert.equal(await p.evaluate(() => queue().length), 1);
  assert(await p.evaluate(() => S.home.checklist.find(c => c.id === '1').done), 'shown as done');
  assert(!calls.includes('tickChecklist'));
  offline = false;
  await c.setOffline(false);
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await p.waitForFunction(() => !queue().length);
  assert.equal(calls.filter(x => x === 'tickChecklist').length, 1, 'saved once');
  assert(data.checklist[0].done && !data.checklist[1].done);
});
