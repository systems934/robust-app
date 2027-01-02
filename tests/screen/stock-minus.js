// Stock out can never be more than the stock that is left.
const { screen, assert, ADMIN, STAFF } = require('../lib/app');

screen('STOCK MINUS', async ({ open }) => {
  const start = async who => {
    const p = await open(who);
    await p.evaluate(async () => {
      go('stock');
      await loadStock(true);
      const old = rawCall;
      window.N = 0;
      window.D = JSON.parse(JSON.stringify(S.stock));
      D.items[0] = Object.assign(D.items[0], { n: 'Sample Pouch 500g', u: 'Pcs', st: null, out: 0, inn: 0 });
      D.items[1].st = 9;
      D.entries = [{ id: 'z1', at: Date.now(), t: D.items[0].t, r: D.items[0].r, n: D.items[0].n, q: 22, u: 'Pcs', d: 'Out', by: 'Sample', m: false, c: false }];
      rawCall = async (a, q) => {
        if (a === 'stock') return { ok: true, data: JSON.parse(JSON.stringify(D)) };
        if (a === 'stockOut' || a === 'stockApprove') {
          N++;
          return { ok: true, data: JSON.parse(JSON.stringify(D)) };
        }
        return old(a, q);
      };
      S.stock = JSON.parse(JSON.stringify(D));
      render();
    });
    return p;
  };
  let p = await start(STAFF.email);
  await p.evaluate(() => stockOutSheet(0, 'Out'));
  await p.waitForTimeout(300);
  await p.fill('#sq', '22');
  assert(/Not enough stock: only 0 Pcs is left/.test(await p.textContent('#swarn')));
  for (let i = 0; i < 3; i++) {
    await p.click('#go');
    await p.waitForTimeout(500);
  }
  assert(await p.locator('#sq').count());
  assert.equal(await p.evaluate(() => N), 0, 'nothing sent');
  assert(!/anyway/i.test(await p.innerText('body')));
  await p.evaluate(() => {
    D.items[0].st = 22;
  });
  await p.click('#go');
  await p.waitForTimeout(900);
  assert.equal(await p.evaluate(() => N), 1, 'goods came in: works');
  // offline also blocks, and what waits on this phone is counted
  await p.evaluate(() => {
    closeSheet();
    S.offline = true;
    syncing = true;
    LS.set(ck('queue'), [
      { action: 'stockOut', payload: { k: 'x', name: S.stock.items[1].n, room: S.stock.items[1].r, qty: 5, unit: S.stock.items[1].u }, at: new Date().toISOString() }
    ]);
    stockOutSheet(1, 'Out');
  });
  await p.waitForTimeout(300);
  await p.fill('#sq', '5');
  assert(/only 4 /.test(await p.textContent('#swarn')));
  await p.fill('#sq', '4');
  assert(!(await p.isVisible('#swarn')));
  await p.evaluate(() => {
    closeSheet();
    S.stock.items[0].st = null;
    stockOutSheet(0, 'In');
  });
  await p.waitForTimeout(300);
  await p.fill('#sq', '500');
  assert(!(await p.isVisible('#swarn')), 'stock in is free');
  p = await start(ADMIN.email);
  await p.evaluate(() => stockApproveSheet('z1'));
  await p.waitForTimeout(300);
  assert(await p.isVisible('#apno'));
  assert(await p.isVisible('#rej'));
  await p.click('#go');
  await p.waitForTimeout(500);
  assert(await p.isVisible('#apno'));
  assert.equal(await p.evaluate(() => N), 0);
  await p.evaluate(() => {
    D.items[0].st = 30;
  });
  await p.click('#go');
  await p.waitForTimeout(500);
  assert(!(await p.locator('#rej').count()));
  assert.equal((await p.textContent('#go')).trim(), 'Approve');
});
