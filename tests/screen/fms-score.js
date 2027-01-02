// Score of the FMS: only for admin.
const { screen, assert, text, ADMIN, STAFF } = require('../lib/app');

screen('FMS SCORE', async ({ open }) => {
  const p = await open(ADMIN.email, { viewport: { width: 390, height: 844 } });
  await p.evaluate(() => go('fms'));
  await p.waitForTimeout(900);
  let t = await text(p);
  assert(/O2D FMS · 95%/.test(t), t.slice(0, 300));
  assert(/O2D FMS score/.test(t) && /19 of 20 done/.test(t) && /85% on time/.test(t));
  await p.click('.seg >> text=List');
  await p.click('#fsc summary');
  await p.waitForTimeout(300);
  t = await text(p);
  assert(/7\/8/.test(t) && /88%/.test(t) && !/0\/0/.test(t));
  await p.click('#fsc .lrange >> text=This month');
  await p.waitForTimeout(900);
  assert.equal(await p.evaluate(() => S.range + S.tab + S.fscOpen), 'monthfmstrue');
  await p.evaluate(() => {
    const d = team();
    d.mis.forEach(m => (m.fms = m.pur = { p: 0, d: 0, ot: 0 }));
    render();
  });
  assert(/No steps were planned/.test(await text(p)));
  assert((await p.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  const q = await open(STAFF.email, { viewport: { width: 390, height: 844 }, lang: 'hi' });
  await q.evaluate(() => go('fms'));
  await q.waitForTimeout(900);
  t = await text(q);
  assert(/O2D FMS/.test(t) && !/%/.test(t), 'staff sees no scores');
});
