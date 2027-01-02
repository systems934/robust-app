// Tap on an order: every step with planned and actual time.
const { screen, assert, ADMIN, STAFF } = require('../lib/app');

screen('ORDER HISTORY', async ({ open }) => {
  let p = await open(ADMIN.email);
  await p.waitForTimeout(700);
  await p.evaluate(() => go('fms'));
  await p.waitForTimeout(900);
  const X = async o => {
    await p.locator('.kc', { hasText: o }).first().click();
    await p.waitForTimeout(500);
    return p.innerText('#bsheet');
  };
  let t = await X('ORD-0061');
  for (const w of ['Pet Point', 'Order received', '3 of 5 steps done', 'Answer: Yes', 'Waiting now', 'Not started', 'Planned', 'Done'])
    assert(t.includes(w), w + '\n' + t);
  assert(/On time/.test(t) && /late/.test(t));
  assert.equal(await p.locator('.ot').count(), 6);
  assert.equal(await p.locator('.ot.now').count(), 1);
  await p.evaluate(() => closeSheet());
  await p.waitForTimeout(500);
  t = await X('ORD-0060');
  assert(/Advance: waiting for payment/.test(t));
  await p.evaluate(() => {
    closeSheet();
    S.fmsList = true;
    render();
  });
  await p.waitForTimeout(600);
  await p.locator('.ohd').first().click();
  await p.waitForTimeout(500);
  assert(/steps done/.test(await p.innerText('#bsheet')));
  await p.evaluate(() => closeSheet());
  await p.waitForTimeout(500);
  await p.evaluate(() => {
    setLang('hi');
  });
  await p.waitForTimeout(500);
  await p.locator('.ohd').first().click();
  await p.waitForTimeout(700);
  t = await p.innerText('#bsheet');
  assert(!/Waiting now|Not started|steps done|Order received|Answer|Planned/.test(t), t);
  p = await open(STAFF.email);
  await p.evaluate(() => go('fms'));
  await p.waitForTimeout(700);
  await p.locator('.ohd').first().click();
  await p.waitForTimeout(500);
  assert(/Order received/.test(await p.innerText('#bsheet')));
  await p.evaluate(() => {
    closeSheet();
    S.home.fms.forEach(f => {
      delete f.h;
      delete f.ts;
    });
  });
  await p.waitForTimeout(400);
  await p.evaluate(() => orderSheet(S.home.fms[0].orderId));
  await p.waitForTimeout(400);
  assert(/Other steps will show/.test(await p.innerText('#bsheet')));
});
