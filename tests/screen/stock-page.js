// Stock in / out by staff, approval by admin.
const { screen, assert, text, ADMIN, STAFF } = require('../lib/app');

screen('STOCK PAGE', async ({ open }) => {
  let p = await open(STAFF.email);
  await p.click('#stkcard');
  await p.waitForSelector('.stkitem');
  assert.equal(await p.locator('.stkitem').count(), 2);
  await p.click('[aria-label="Out: Packing Tape"]');
  await p.waitForTimeout(400);
  await p.fill('#sq', '50');
  assert(/only 45 Roll is left/.test(await p.textContent('#swarn')));
  await p.click('#go');
  assert(await p.locator('#sq').count(), 'form stays open');
  assert(!/anyway/i.test(await p.innerText('body')));
  await p.fill('#sq', '5');
  await p.fill('#sw', 'Dispatch box');
  await p.click('#go');
  await p.waitForTimeout(1200);
  assert(/5 Roll waiting for approval/.test(await p.textContent('main')));
  assert(/Last out: 5 Roll/.test(await p.textContent('main')));
  await p.click('[aria-label="In: Packing Tape"]');
  await p.waitForTimeout(400);
  await p.fill('#sq', '500');
  await p.fill('#sw', 'Supplier');
  await p.click('#go');
  await p.waitForTimeout(1200);
  {
    const t = await p.textContent('main');
    assert(/\+500 Roll waiting for approval/.test(t) && /5 Roll waiting/.test(t) && /Last in: 500 Roll/.test(t) && /Master 45/.test(t), t.slice(0, 300));
  }
  await p.evaluate(() => {
    const q = [{ action: 'stockOut', payload: { k: 'x', name: 'Pouch 500 gm', room: 'Packing stock', qty: 20, unit: 'Pcs', why: '' }, at: new Date().toISOString() }];
    LS.set(ck('queue'), q);
    syncing = true;
    S.stkSeg = 'log';
    render();
  });
  const t = await p.textContent('main');
  assert(/Waiting to sync/.test(t) && /Today/.test(t) && /Yesterday|Dec/.test(t));
  {
    const r = await p.evaluate(() => {
      S.stock.canIn = false;
      S.stkSeg = 'items';
      render();
      const n = document.querySelectorAll('.inb').length;
      S.stock.canIn = true;
      return n;
    });
    assert.equal(r, 0, 'no In button with an old backend');
  }
  p = await open(ADMIN.email);
  await p.evaluate(() => go('stock'));
  await p.waitForTimeout(1200);
  assert(/To approve 1/.test(await p.textContent('.range')));
  await p.click('text=All rooms');
  await p.waitForTimeout(300);
  assert(/email not added/.test(await p.textContent('main')));
  await p.click('summary >> text=RM-2');
  await p.click('summary >> text=RM-1');
  assert(await p.locator('text=Last in: 5 Ltr').isVisible());
  await p.fill('#stkq', 'tape');
  await p.waitForTimeout(200);
  assert((await p.locator('text=Packing Tape >> visible=true').count()) > 0);
  await p.fill('#stkq', '');
  await p.click('text=To approve 1');
  await p.waitForTimeout(300);
  await p.click('.donebtn >> nth=0');
  await p.waitForTimeout(400);
  assert(/Stock after/.test(await p.textContent('#bsheet')));
  await p.click('#go');
  await p.waitForTimeout(1000);
  assert(/Nothing to approve/.test(await p.textContent('main')));
  await p.click('.range >> text=Stock in / out');
  assert.equal(await p.locator('text=Take out stock').count(), 0);
  await p.evaluate(async () => {
    const it = S.stock.items.find(x => x.n === 'Packing Tape');
    S.stock = await call('stockIn', { k: it.k, qty: 7, unit: 'Roll', why: 'Supplier', name: it.n, room: it.r });
    S.stkF = 'todo';
    render();
  });
  await p.waitForTimeout(300);
  await p.click('.donebtn >> nth=0');
  await p.waitForTimeout(400);
  {
    const t = await p.textContent('#bsheet');
    assert(/stock in\?/.test(t) && /\+7 Roll/.test(t) && /added in the PM/.test(t), t);
  }
  const b0 = await p.evaluate(() => S.stock.items.find(x => x.n === 'Packing Tape').st);
  await p.click('#go');
  await p.waitForTimeout(900);
  assert.equal(await p.evaluate(() => S.stock.items.find(x => x.n === 'Packing Tape').st), b0 + 7);
});
