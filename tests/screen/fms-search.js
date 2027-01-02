// FMS of the admin: one card for each order, search and filters.
const { screen, assert, text, ADMIN } = require('../lib/app');

screen('FMS SEARCH', async ({ open }) => {
  const p = await open(ADMIN.email, { viewport: { width: 1440, height: 800 } });
  await p.waitForFunction(() => team());
  const r = await p.evaluate(() => {
    const f = {
      steps: ['S1', 'S2', 'S3', 'S4', 'S5'].map(code => ({ code })),
      pending: [
        ['A', 'S4'],
        ['A', 'S3'],
        ['B', 'S1'],
        ['B', 'S2'],
        ['C', 'S5']
      ].map(([orderId, stepCode]) => ({ orderId, stepCode }))
    };
    oneStep(f);
    return f.pending.map(x => x.orderId + x.stepCode).join();
  });
  assert.equal(r, 'AS3,BS1,CS5');
  await p.evaluate(() => {
    const d = team(),
      x = d.fms.pending.find(q => q.stepCode === 'S1');
    d.fms.pending.push({ ...x, stepCode: 'S2', step: 'Pay' });
    delete d.fms.one;
    go('fms');
  });
  await p.waitForTimeout(500);
  assert.equal(await p.locator('.kc', { hasText: 'ORD-0063' }).count(), 1);
  const n = () => p.locator('.kc').count(),
    all = await n();
  await p.fill('#fmsq', 'puppy');
  assert.equal(await n(), 1);
  assert(/ORD-0059/.test(await p.innerText('.kc')));
  assert(await p.evaluate(() => document.activeElement.id === 'fmsq'));
  await p.fill('#fmsq', 'stock no');
  assert.equal(await n(), 1);
  await p.fill('#fmsq', 'zzz');
  assert.equal(await n(), 0);
  assert(await p.isVisible('text=No order found'));
  await p.fill('#fmsq', '');
  assert.equal(await n(), all);
  await p.click('.kno >> text=Stock No');
  await p.waitForTimeout(200);
  assert.equal(await n(), 1);
  assert(/ORD-0059/.test(await p.innerText('.kc')));
  await p.click('.kno >> text=Payment waiting');
  await p.waitForTimeout(200);
  assert(/ORD-0060/.test(await p.innerText('.kc')));
  await p.click('.seg >> text=List');
  await p.waitForTimeout(200);
  assert.equal(await p.locator('.item').count(), 1);
  await p.click('text=Show all');
  await p.waitForTimeout(200);
  assert.equal(await p.locator('.item').count(), all);
  await p.fill('#fmsq', '0059');
  assert.equal(await p.locator('.item').count(), 1);
  await p.setViewportSize({ width: 390, height: 844 });
  await p.fill('#fmsq', '');
  await p.click('.seg >> text=Board');
  await p.click('.kno >> text=Stock No');
  await p.waitForTimeout(300);
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
