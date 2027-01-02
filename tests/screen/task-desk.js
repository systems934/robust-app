// Give a task: the card shows at once although the server needs 2 seconds; changes, no internet, and a refused change. Uses the real Code.gs.
const path = require('path');
const { load, P, assert } = require('../lib/backend');
const { screen, pin, DOCS } = require('../lib/app');
const { enter } = require('../lib/fake-server');

screen('TASK DESK', async ({ context }) => {
  const w = load({ unquote: true, config: { EA_EMAILS: ['F@x.com'] } }),
    M = w.T.del.Master,
    rows = t => M.filter(r => r[2] === t);
  const c = await context({ time: new Date() });
  let down = false;
  await c.route('https://www.gstatic.com/**', r => (down ? r.abort() : r.fulfill({ status: 204 }))); // the app asks here if there is internet
  await c.route('https://script.google.com/**', async r => {
    if (down) return r.abort();
    const q = JSON.parse(r.request().postData()),
      a = w.call(q.action, q.payload || {}, P[5].e);
    await new Promise(ok => setTimeout(ok, 2000));
    await r.fulfill({ contentType: 'application/json', body: JSON.stringify(a) }).catch(() => {});
  });
  const p = await c.newPage();
  await enter(p, 'file://' + path.join(DOCS, 'index.html'), pin);
  await p.evaluate(() => {
    S.taskTab = 'team';
    go('tasks');
  });
  await p.waitForFunction(() => S.ea && document.querySelectorAll('.item.ea').length > 5, null, { timeout: 15000 });
  const card = t => p.locator('.item.ea', { hasText: t });
  const give = async (task, who) => {
    await p.click('text=Give a task');
    await p.waitForTimeout(350);
    await p.fill('#at', task);
    await p.selectOption('#au', who);
    await p.click('#go');
    await card(task).waitFor({ timeout: 1500 }); // the server is not finished yet
  };
  const saved = () => p.waitForFunction(() => !queue().length && !syncing && !eaP && S.ea && !S.ea.tasks.some(x => x.pending), null, { timeout: 25000 });

  await give('FAST ONE', P[1].n);
  assert(/Saving/.test(await card('FAST ONE').textContent()));
  // another doer before the first save is finished
  await p.waitForTimeout(350);
  await card('FAST ONE').locator('text=More options').click();
  await p.waitForTimeout(350);
  await p.click('text=Change doer');
  await p.waitForTimeout(350);
  await p.selectOption('#au', P[2].n);
  await p.click('#go');
  await p.waitForTimeout(300);
  assert((await card('FAST ONE').textContent()).includes(P[2].n));
  let busy = true;
  const all = saved().finally(() => (busy = false));
  while (busy) {
    assert.equal(await p.evaluate(() => S.ea.tasks.filter(x => x.task === 'FAST ONE').length), 1, 'never disappears or doubles');
    await p.waitForTimeout(150);
  }
  await all;
  assert.equal(rows('FAST ONE').length, 1);
  assert.equal(rows('FAST ONE')[0][1].trim(), P[2].n);
  assert.equal(rows('FAST ONE')[0][M[0].indexOf('Given By')], P[5].n);

  down = true;
  await give('NO NET', P[3].n);
  await p.waitForTimeout(1000);
  assert.equal(rows('NO NET').length, 0);
  down = false;
  await p.evaluate(() => checkNet());
  await saved();
  assert.equal(rows('NO NET').length, 1, 'saved once after the internet is back');

  // the row was deleted in the sheet: the change is refused, the app says so and shows the true list
  await p.fill('#eaq', 'NO NET');
  M.splice(M.indexOf(rows('NO NET')[0]), 1);
  await card('NO NET').locator('text=Revise date').click();
  await p.waitForTimeout(300);
  await p.fill('#nd', await p.evaluate(() => ymd(new Date(Date.now() + 6 * 864e5))));
  await p.click('#go');
  await p.waitForFunction(() => /could not be saved/.test(document.querySelector('#toast').textContent), null, { timeout: 12000 });
  await saved();
  assert.equal(await card('NO NET').count(), 0);
});
