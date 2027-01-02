// Office expense: who sees it, a new entry, no internet, an entry made twice, and what admin sees.
const { screen, fits, text, assert, ADMIN, STAFF, ACCOUNTS, EA } = require('../lib/app');

screen('EXPENSE', async ({ open }) => {
  const rows = p => p.locator('.erow').count(),
    balance = p => p.evaluate(() => expSum(expRows(), 'all').close);
  const page = async p => {
    await p.evaluate(() => go('expense'));
    await p.waitForFunction(() => S.exp);
    await p.waitForTimeout(300);
  };

  const notOpen = async () => {
    const p = await open(STAFF.email);
    assert(!/Office Expense/.test(await text(p)));
    await p.evaluate(() => go('expense'));
    assert.equal(await p.evaluate(() => S.tab), 'home');
  };

  const admin = async () => {
    const p = await open(ADMIN.email);
    await page(p);
    await p.evaluate(() => {
      S.expM = 'all';
      render();
    });
    const t = await text(p);
    assert(!/Add expense|Add money in/.test(t), 'admin only looks');
    for (const x of [ACCOUNTS, EA]) assert(t.includes('Added by ' + x.name), 'who added it');
    const all = await rows(p);
    await p.fill('#expq', EA.name.toLowerCase());
    await p.waitForTimeout(200);
    assert.equal(await p.evaluate(() => document.activeElement.id), 'expq', 'typing goes on');
    const own = await rows(p);
    assert(own > 0 && own < all);
    await p.fill('#expq', '');
    await p.waitForTimeout(200);
    await p.click('.lrange >> text=Money in');
    await p.waitForTimeout(200);
    assert.equal(await p.locator('.erow .neg').count(), 0);
    await fits(p);
  };

  const entries = async () => {
    const p = await open(ACCOUNTS.email);
    await page(p);
    const before = await balance(p),
      n = await p.evaluate(() => expRows().length);
    const own = await p.evaluate(() => S.exp.rows.map(x => x.by));
    assert(
      own.every(x => x === ACCOUNTS.name),
      'only the own entries'
    );

    await p.click('text=Add expense');
    await p.waitForTimeout(400);
    await p.click('#go');
    assert(/Enter the amount/.test(await p.textContent('#ex')));
    await p.fill('#ea', '350.5');
    await p.click('#go');
    assert(/what the money/.test(await p.textContent('#ex')));
    await p.click('#ek .chip >> nth=0');
    await p.fill('#er', 'Shop <b>');
    assert(/Porter & local delivery/.test(await p.textContent('#ec')));
    await p.evaluate(() => {
      const o = rawCall;
      rawCall = async (a, q) => {
        if (a === 'batch') await new Promise(r => setTimeout(r, 900));
        return o(a, q);
      };
    });
    await p.click('#go');
    await p.waitForTimeout(150);
    assert(/Saving in the sheet/.test(await text(p)), 'shown at once');
    assert.equal(await balance(p), before - 350.5);
    await p.waitForFunction(() => !queue().length && !/Saving in the sheet/.test(document.querySelector('#app').innerText));
    assert.equal(await balance(p), before - 350.5, 'counted once');
    assert.equal(await p.evaluate(() => expRows().length), n + 1);

    // the same entry again: the app asks first
    await p.click('text=Add expense');
    await p.waitForTimeout(400);
    await p.fill('#ea', '350.5');
    await p.fill('#ew', 'porter');
    await p.fill('#er', 'Shop <b>');
    await p.click('#go');
    assert(/already there/.test(await p.textContent('#ex')));
    await p.evaluate(() => closeSheet());
    await p.waitForTimeout(400);

    // money in with an older date and no internet, saved later
    await p.evaluate(() => {
      window.K = [rawCall, hasInternet];
      hasInternet = async () => false;
      rawCall = async () => {
        throw new NetError('x', 'offline');
      };
    });
    await p.click('.two >> text=Add money in');
    await p.waitForTimeout(400);
    await p.fill('#ea', '2000');
    const date = await p.evaluate(() => ymd(new Date(Date.now() - 40 * 864e5)));
    await p.fill('#ed', date);
    await p.click('#go');
    await p.waitForTimeout(500);
    assert(/Saving in the sheet/.test(await text(p)));
    assert.equal(await p.evaluate(() => S.expM), date.slice(0, 7), 'the month of the entry opens');
    assert.equal(await balance(p), before + 1649.5);
    await p.evaluate(() => {
      [rawCall, hasInternet] = K;
      S.offline = false;
      return syncQueue();
    });
    await p.waitForFunction(() => !queue().length && !/Saving in/.test(document.querySelector('#app').innerText));
    assert.equal(await balance(p), before + 1649.5);
  };

  const sizes = async () => {
    const p = await open(ACCOUNTS.email, { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    assert(await p.evaluate(() => [...document.querySelectorAll('.tabbar button')].every(b => b.scrollWidth <= b.clientWidth + 1)), 'the words of the tabs fit');
    await page(p);
    await fits(p, 'small phone');
    await p.evaluate(() => setLang('hi'));
    await p.waitForTimeout(400);
    await fits(p, 'small phone, Hindi');
  };
  await Promise.all([notOpen(), admin(), entries(), sizes()]);
});
