// What admin sees on each page, and what staff sees.
const { screen, assert, text, ADMIN, STAFF } = require('../lib/app');

screen('ADMIN PAGES', async ({ open }) => {
  let p = await open(ADMIN.email);
  await p.waitForTimeout(700);
  const tabs = async () => (await p.$$eval('.tabbar button', b => b.map(x => x.lastChild.textContent))).join('|');
  assert.equal(await tabs(), 'Overview|Team|FMS|Stock|Expense|Reports');

  const bad = async w => {
    const t = await p.textContent('#app');
    if (w !== 'home') assert(!/Check IN|Check OUT/.test(t), w); // on the overview an admin of the Employees tab has Check IN / OUT
    assert(!/My tasks/.test(t), w);
    assert.equal(await p.locator('#app .donebtn').count(), 0, w);
  };
  await bad('home');
  await p.click('.trend button >> nth=1');
  await p.waitForTimeout(200);
  assert(/22 of 24 done/.test(await p.textContent('.card >> nth=0 >> xpath=//ancestor::main')));
  await p.click('.wbar >> nth=0');
  assert(/Check courier pickups/.test(await p.textContent('#bsheet')));
  await p.click('text=Close');
  await p.waitForTimeout(400);
  for (const [k, l] of [
    ['work', 'PENDING WORK'],
    ['att', 'IN OFFICE NOW'],
    ['score', 'TEAM SCORE']
  ]) {
    await p.evaluate(() => go('home'));
    await p.waitForTimeout(200);
    await p.click('text=' + l);
    await bad(k);
  }
  await p.evaluate(() => go('fms'));
  await bad('board');
  await p.click('.seg >> text=List');
  await bad('orders');
  await p.click('.range.wrap button >> nth=3');
  await p.waitForTimeout(200);
  assert(/Happy Paws/.test(await p.textContent('main')));
  await p.evaluate(() => go('dash'));
  await bad('reports');
  await p.evaluate(() => {
    go('checklist');
  });
  await p.waitForTimeout(200);
  assert(/Company overview/.test(await p.textContent('#app')));
  await p.evaluate(() => {
    const c = LS.get(ck('dashall'));
    delete c.base.work;
    delete c.base.trend;
    delete c.base.did;
    LS.set(ck('dashall'), c);
    S.dash = dashPick();
    render();
  });
  assert(/Deploy the newest/.test(await p.textContent('main')));

  p = await open(STAFF.email);
  assert.equal(await tabs(), 'Home|Checklist|FMS|All Tasks|Dashboard');
  assert(/Check IN/.test(await p.textContent('#app')));
  await p.evaluate(() => go('fms'));
  await p.waitForTimeout(300);
  assert((await p.locator('.donebtn').count()) > 0);
  await p.evaluate(() => go('dash'));
  await p.waitForTimeout(300);
});
