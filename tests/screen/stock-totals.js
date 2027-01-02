// Totals of stock in and out: number of products and quantity for each period.
const { screen, assert, ADMIN } = require('../lib/app');

screen('STOCK TOTALS', async ({ open }) => {
  const run = async (lang, w) => {
    const p = await open(ADMIN.email, { time: '2026-12-26T15:40:00+05:30', lang, viewport: { width: w, height: 900 } });
    const T = (d, h) => +new Date(`2026-${d}T${h || '11:00'}:00+05:30`);
    await p.evaluate(
      ({ E, M }) => {
        S.stkF = 'rooms';
        go('stock');
        window._set = () => {
          S.stock.entries = E;
          S.stock.moves = M;
          render();
        };
        loadStock = () => Promise.resolve();
      },
      {
        E: [
          { id: 'a', at: T('12-26', '15:16'), t: 'RM', r: 'RM-2', n: 'Treats', q: 60, u: 'Kg', d: 'Out', by: 'L', m: true, ap: true },
          { id: 'b', at: T('12-26'), t: 'PM', r: 'P', n: 'Tape', q: 5, u: 'Roll', d: 'Out', by: 'Y' },
          { id: 'c', at: T('12-26'), t: 'PM', r: 'P', n: 'Tape', q: 99, u: 'Roll', d: 'Out', by: 'Y', c: true },
          { id: 'd', at: T('12-26'), t: 'PM', r: 'P', n: 'Sleeve', q: 1601, u: 'Shrink', d: 'In', by: 'Y', m: true }
        ],
        M: [
          { at: T('12-26'), h: true, t: 'RM', n: 'Powder', d: 'Out', q: 300, u: 'Gm', r: 'RM-1' },
          { at: T('12-20', '23:59'), t: 'RM', n: 'Sugar', d: 'Out', q: 4, u: 'Kg', r: 'RM-1' },
          { at: T('12-14', '00:00'), t: 'RM', n: 'sugar', d: 'Out', q: 2.5, u: 'Kg', r: 'RM 1' },
          { at: T('12-13', '23:59'), t: 'RM', n: 'Milk', d: 'Out', q: 7, u: 'Kg', r: 'RM-1' },
          { at: T('12-01', '00:00'), t: 'RM', n: 'Milk', d: 'In', q: 25, u: 'Kg', r: 'RM-1' },
          { at: T('11-30', '23:59'), t: 'RM', n: 'Milk', d: 'In', q: 500, u: 'Kg', r: 'RM-1' }
        ].concat([...Array(12)].map((_, i) => ({ at: T('12-09'), t: 'FG', n: 'Item ' + i, d: 'Out', q: 1, u: 'Pcs', r: 'FG' })))
      }
    );
    await p.waitForFunction(() => S.stock);
    await p.waitForTimeout(800);
    await p.evaluate(() => _set());
    const get = q =>
      p.evaluate(q => {
        const d = stockSum(q),
          f = x => x.count + ' ' + x.tot.map(t => +t[1].toFixed(3) + t[0]).join('+');
        return f(d.Out) + ' / ' + f(d.In);
      }, q);
    assert.equal(await get('today'), '3 60.3Kg+5Roll / 1 1601Shrink');
    assert.equal(await get('lastweek'), '1 6.5Kg / 0 ');
    assert.equal(await get('month'), '17 73.8Kg+12Pcs+5Roll / 2 1601Shrink+25Kg');
    assert.equal(await p.evaluate(() => stockToday()), 4);
    const tx = () => p.innerText('.stot');
    let t = await tx();
    if (lang === 'en') {
      assert(/3 products/.test(t) && /60\.3 Kg/.test(t) && /300 Gm/.test(t) && /1 to approve/.test(t) && /counted too/.test(t) && /26 Dec/.test(t), t);
    }
    await p.click('.stot .st.in');
    t = await tx();
    assert(/1,601 Shrink/.test(t) && /Sleeve/.test(t));
    await p.click('.stot .lrange button >> nth=2');
    await p.click('.stot .st.ot');
    assert.equal(await p.locator('.stot tr').count(), 9 + (await p.locator('.stot .tt,.stot .ty').count()));
    await p.click('.stot > .btn');
    assert.equal(await p.locator('.stot tr').count(), 18 + (await p.locator('.stot .tt,.stot .ty').count()));
    await p.click('.stot > .btn');
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await p.evaluate(() => {
      S.stock.items = [
        { k: '1', t: 'RM', n: 'Treats', s: '', u: 'Kg', st: 140, p: 65, r: 'RM-2', out: 0, inn: 0 },
        { k: '2', t: 'RM', n: 'Powder', s: '', u: 'Gm', st: 500, p: 3.2, r: 'RM-1', out: 0, inn: 0 },
        { k: '3', t: 'PM', n: 'Tape', s: '', u: 'roll', st: 40, r: 'P', out: 5, inn: 0 },
        { k: '4', t: 'FG', n: 'Soap', s: '', u: 'Pcs', st: 900, p: 80, sp: 1, r: 'FG', out: 0, inn: 0 },
        { k: '5', t: 'FG', n: 'None', s: '', u: 'Pcs', st: null, r: 'FG', out: 0, inn: 0 }
      ];
      S.stkDir = 'Out';
      render();
    });
    await p.click('.stot .st.al');
    const o = await p.evaluate(() => {
      const d = stockSum('month');
      return [
        d.units.map(x => [x.b, +x.In.toFixed(3), +x.Out.toFixed(3), x.left].join()).join(' '),
        d.all.find(x => x.n === 'Treats').left,
        d.all.find(x => x.n === 'Powder').left,
        d.all.find(x => x.n === 'Tape').left
      ];
    });
    assert.deepEqual(o, ['Pcs,0,12,900 Kg,25,73.8,140.5 Roll,0,5,40 Shrink,1601,0,', 140, 0.5, 40]);
    const cs = await p.evaluate(() => {
      const d = stockSum('month');
      return JSON.stringify([d.cash, d.noRate]);
    });
    assert.equal(cs, '[{"c":{"In":0,"Out":4860,"left":10700},"s":{"In":0,"Out":0,"left":72000}},{"In":2,"Out":15,"All":1}]');
    t = await tx();
    if (lang === 'en') assert(/₹10,700/.test(t) && /₹72,000/.test(t) && !/Total/.test(t) && /1 product has no rate/.test(t), t);
    assert.equal(await p.evaluate(() => stockSum('month').all.find(x => x.n === 'Treats').amt), 9100);
    if (lang === 'en') assert(/−48\.8/.test(t) && /140\.5/.test(t) && /\+1,601/.test(t) && /Left now/i.test(t), t);
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.stot table')].every(e => e.scrollWidth <= e.parentNode.clientWidth)
      )
    );
    await p.setViewportSize({ width: w, height: 1500 });
    await p.click('.stot .st.ot');
    {
      const keep = await p.evaluate(() => {
        const e = S.stock.entries,
          m = S.stock.moves,
          t = Date.now() - 36e5;
        S.stock.entries = [
          { id: '1', at: t, t: 'RM', r: 'RM-2', n: 'Treats', q: 60, u: 'Kg', d: 'Out', by: 'Perb', m: true },
          { id: '2', at: t, t: 'RM', r: 'RM-2', n: 'Fish Oil', q: 500, u: 'ml', d: 'Out', by: 'Pera', m: true },
          { id: '3', at: t, t: 'RM', r: 'RM-2', n: 'Fish Oil', q: 2, u: 'Ltr', d: 'Out', by: 'Perb', m: true },
          { id: '4', at: t, t: 'PM', r: 'P', n: 'Sleeve', q: 9, u: 'Pcs', d: 'In', by: '<b>Pera', m: true }
        ];
        S.stock.moves = [
          { at: t, h: true, t: 'RM', n: 'Fish Oil', d: 'Out', q: 4, u: 'Ltr', r: 'RM-2', why: 'Sample Shop' },
          { at: t, h: true, t: 'PM', n: 'Tape', d: 'Out', q: 3, u: 'Roll', r: 'P' },
          { at: t, h: true, t: 'FG', n: 'Soap', d: 'Out', q: 2, u: 'Pcs', r: 'FG' },
          { at: t, h: true, t: 'RM', n: 'Oats', d: 'Out', q: 4, u: 'Kg', r: 'RM-2', why: 'Taken by Perc · Approved by Admin · App S1' }
        ];
        S.stock.items.find(x => x.n === 'Tape').p = 10;
        S.stkPer = 'today';
        S.stkDir = 'Out';
        render();
        return 1;
      });
      let w1 = await tx();
      if (lang === 'en')
        assert(
          /Out by Perb\n/.test(w1) &&
            /Out by Perb 2 Ltr, Pera 500 ml/.test(w1) &&
            /no name · 4 Ltr · Sample Shop/.test(w1) &&
            /Out by Perc/.test(w1) &&
            !/Total/.test(w1),
          w1
        );
      await p.click('.stot .st.in');
      if (lang === 'en') assert(/In by <b>Pera/.test(await tx()));
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    // long list: asks for the long history, once
    const r = await p.evaluate(async () => {
      let n = 0;
      const old = call;
      const now = Date.now();
      S.stock.moves = [...Array(300)].map((_, i) => ({ at: now - i * 6e4, t: 'RM', n: 'X', d: 'Out', q: 1, u: 'Kg', r: 'R' }));
      call = async a => {
        n++;
        return {
          entries: S.stock.entries,
          moves: [...Array(700)].map((_, i) => ({ at: now - i * 6e4, t: 'RM', n: 'X', d: 'Out', q: 1, u: 'Kg', r: 'R', app: i === 0 })),
          more: false
        };
      };
      render();
      await 0;
      await 0;
      await 0;
      await 0;
      await 0;
      await 0;
      const q = stockSum('month');
      call = old;
      return [n, q.part, q.Out.items.find(x => x.n === 'X').q];
    });
    assert.deepEqual(r, [1, false, 699]);
  };
  await Promise.all([run('en', 390), run('hi', 390), run('en', 1300)]);
});
