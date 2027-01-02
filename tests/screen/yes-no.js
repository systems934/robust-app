// FMS steps with Yes / No: payment, stock, lead time and product.
const { screen, assert, text, ADMIN, STAFF } = require('../lib/app');

screen('YES / NO', async ({ open }) => {
  const staff = async () => {
    const p = await open(STAFF.email, { viewport: { width: 390, height: 844 } });
    await p.evaluate(() => go('fms'));
    await p.waitForTimeout(500);
    await p.locator('.item', { hasText: 'ORD-0062' }).locator('.donebtn >> text=Yes').click();
    await p.waitForTimeout(400);
    assert(!(await p.isVisible('#needs')));
    assert.equal(await p.locator('.opt.on').innerText(), 'Yes');
    await p.evaluate(() => closeSheet());
    await p.locator('.item', { hasText: 'ORD-0062' }).locator('.donebtn.no').click();
    await p.waitForTimeout(400);
    assert(await p.isVisible('#needs'));
    await p.click('#go');
    await p.waitForTimeout(200);
    assert(await p.isVisible('#needs'), 'empty form is not saved');
    await p.fill('input[data-col=F]', '0');
    await p.fill('input[data-col=G]', 'Sample Mix');
    await p.click('#go');
    await p.waitForTimeout(200);
    assert(await p.isVisible('#needs'), '0 days refused');
    await p.fill('input[data-col=F]', '3');
    await p.click('.opt[data-v=Yes]');
    assert(!(await p.isVisible('#needs')));
    await p.click('.opt[data-v=No]');
    await p.click('#go');
    await p.waitForTimeout(900);
    const o = await p.evaluate(() =>
      S.home.fms
        .filter(f => f.f !== 'P')
        .map(f => f.stepCode + (f.need ? f.need.lead : ''))
        .join()
    );
    assert.equal(o, 'S4,S43,S43');
    assert(/Lead time 3 days/.test(await text(p)));
  };
  const admin = async () => {
    const p = await open(ADMIN.email, { viewport: { width: 390, height: 844 } });
    await p.evaluate(() => go('fms'));
    await p.waitForTimeout(900);
    let t = await text(p);
    assert(/Payment waiting: 1/.test(t) && /Stock No: 1/.test(t) && /Puppy Cereal/.test(t));
    assert.equal(await p.locator('.kcol').count(), 5);
    await p.evaluate(() => document.querySelectorAll('.kcol')[3].scrollIntoView({ inline: 'start' }));
    const w = await p.evaluate(() => document.documentElement.scrollWidth);
    assert(w <= 390, 'page width ' + w);
    await p.click('.seg >> text=List');
    await p.waitForTimeout(300);
    assert(/Stock: No/.test(await text(p)));
    assert(/2 orders are stopped/.test(await text(p)) && /Stopped: payment not received/.test(await text(p)) && /Stopped: stock not available/.test(await text(p)));
    await p.click('.stop button >> nth=1');
    await p.waitForTimeout(500);
    t = await text(p);
    assert(/ORD-0059/.test(t) && !/ORD-0060/.test(t), 'tap shows that order');
    await p.evaluate(() => {
      S.fq = '';
      S.fmsList = false;
      go('home');
    });
    await p.waitForTimeout(3000);
    assert(/2 orders are stopped/.test(await text(p)));
    // a new order: advance stops it, then payment received sends it on
    await p.evaluate(() => {
      const f = S.home.fms.find(f => f.stepCode === 'S2');
      window._f = ynBtns({ ...f, ans: undefined });
    });
    assert(/Yes, credit/.test(await p.evaluate(() => _f)) && /No, advance/.test(await p.evaluate(() => _f)));
    assert(
      await p.evaluate(() => {
        const h = ynBtns(S.home.fms.find(f => f.stepCode === 'S2'));
        return /payment received/.test(h) && !/advance/.test(h);
      })
    );
    await p.evaluate(() => {
      S.home.fms.find(f => f.stepCode === 'S2').ans = '';
      fmsDoneSheet('ORD-0060', 'S2', 'No');
    });
    await p.waitForTimeout(500);
    assert(await p.isVisible('#payno'));
    await p.click('#go');
    await p.waitForTimeout(900);
    assert.equal(await p.evaluate(() => S.home.fms.find(f => f.stepCode === 'S2').ans), 'No');
    await p.evaluate(() => fmsDoneSheet('ORD-0060', 'S2', 'Yes'));
    await p.waitForTimeout(500);
    assert.equal(await p.innerText('#go'), 'Payment received');
    assert(!(await p.isVisible('.opt')));
    await p.click('#go');
    await p.waitForTimeout(900);
    assert(!(await p.evaluate(() => S.home.fms.some(f => f.stepCode === 'S2'))), 'went on');
  };
  const wide = async () => {
    const p = await open(ADMIN.email, { viewport: { width: 1440, height: 800 } });
    await p.evaluate(() => go('fms'));
    assert(
      await p.evaluate(() => {
        const k = document.querySelector('#kan');
        return k.scrollWidth <= k.clientWidth + 1;
      }),
      'all columns fit'
    );
  };
  const hi = async () => {
    const p = await open(STAFF.email, { viewport: { width: 390, height: 844 }, lang: 'hi' });
    await p.evaluate(() => go('fms'));
    await p.waitForTimeout(500);
    await p.locator('.item', { hasText: 'ORD-0062' }).locator('.donebtn.no').click();
    await p.waitForTimeout(400);
    await p.fill('input[data-col=F]', '3');
    await p.fill('input[data-col=G]', 'Sample Mix');
    await p.click('#go');
    await p.waitForTimeout(3500);
    await p.evaluate(() => notesSheet());
    await p.waitForSelector('#bsheet.show');
  };
  await Promise.all([staff(), admin(), wide(), hi()]);
});
