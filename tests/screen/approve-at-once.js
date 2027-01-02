// Approve changes the screen at once; the sheet is written in the background.
const { screen, assert, text, ADMIN } = require('../lib/app');

screen('APPROVE AT ONCE', async ({ open }) => {
  const p = await open(ADMIN.email);
  await p.evaluate(async () => {
    go('stock');
    await loadStock(true);
    await new Promise(r => setTimeout(r, 1500));
    // a backend of our own: slow, can fail
    window.M = {
      mode: 'ok',
      calls: [],
      st: 100,
      E: [1, 2, 3, 4].map(i => ({ id: 'e' + i, at: Date.now() - i * 6e4, t: 'PM', r: 'P', n: 'Tape', q: i, u: 'Pcs', d: i === 4 ? 'In' : 'Out', by: 'Sample', m: false }))
    };
    M.data = () => {
      const w = d => M.E.filter(x => x.d === d && !x.m && !x.c).reduce((a, x) => a + x.q, 0);
      return JSON.parse(
        JSON.stringify({
          rooms: [],
          all: [{ r: 'P', name: 'Sample', ok: true }],
          admin: true,
          canIn: true,
          errors: [],
          moves: [],
          items: [{ k: 'k', t: 'PM', n: 'Tape', u: 'Pcs', r: 'P', st: M.st, out: w('Out'), inn: w('In') }],
          entries: M.E
        })
      );
    };
    const old = rawCall;
    rawCall = async (a, q) => {
      if (!/^stock(Approve|Cancel)?$/.test(a)) return old(a, q);
      if (a !== 'stock') M.calls.push(a + ':' + q.id + ':' + q.rid);
      const mode = M.mode;
      await new Promise(r => setTimeout(r, a === 'stock' ? 50 : 900));
      if (a === 'stock') return { ok: true, data: M.data() };
      if (mode === 'net') throw new NetError('x', 'busy');
      if (mode === 'refuse') return { ok: false, error: 'Tape is not in the PM master sheet' };
      const x = M.E.find(e => e.id === q.id);
      if (!x.m && !x.c) {
        if (a === 'stockCancel') x.c = x.rj = true;
        else {
          x.m = x.ap = true;
          M.st += x.d === 'In' ? x.q : -x.q;
        }
      }
      return { ok: true, data: M.data() };
    };
    await loadStock(true);
    S.stkSeg = 'appr';
    render();
  });
  const st = () =>
    p.evaluate(() => ({
      st: S.stock.items[0].st,
      out: S.stock.items[0].out,
      inn: S.stock.items[0].inn,
      w: S.stock.entries
        .filter(x => !x.m && !x.c)
        .map(x => x.id)
        .join(),
      q: apList().length,
      sheet: M.st,
      calls: M.calls.length
    }));
  const seg = await p.evaluate(() => [...document.querySelectorAll('.range button')].map(b => b.textContent));
  const ap = seg.find(x => /To approve/.test(x));
  await p.click('text=' + ap);
  await p.waitForTimeout(300);
  // 1. the screen changes at once
  console.log(await p.evaluate(() => S.stock.entries.map(x => x.id).join()));
  await p.evaluate(() => stockApproveSheet('e1'));
  await p.waitForTimeout(350);
  const ms = await p.evaluate(() => {
    const t = performance.now();
    document.querySelector('#go').click();
    return performance.now() - t;
  });
  let s = await st();
  console.log('screen changed after', Math.round(ms), 'ms', s);
  assert(ms < 300);
  assert.deepEqual([s.st, s.out, s.w, s.q, s.sheet], [99, 5, 'e2,e3,e4', 1, 100]);
  // 2. two more while the first is still saving, and a refresh in between
  await p.evaluate(() => {
    stockDecide('e2', false);
    stockDecide('e2', false);
    stockDecide('e3', true);
  });
  await p.evaluate(() => loadStock(true));
  s = await st();
  assert.deepEqual([s.st, s.out, s.w], [97, 0, 'e4'], JSON.stringify(s));
  await p.waitForTimeout(3300);
  s = await st();
  console.log('all saved', s);
  assert.deepEqual([s.st, s.out, s.w, s.q, s.sheet, s.calls], [97, 0, 'e4', 0, 97, 3]);
  // 3. no answer: stays in the list, survives, and is sent again with the same id
  await p.evaluate(() => {
    M.mode = 'net';
    stockDecide('e4', false);
  });
  await p.waitForTimeout(1300);
  s = await st();
  assert.deepEqual([s.st, s.w, s.q, s.sheet], [101, '', 1, 97], JSON.stringify(s));
  assert(/Not saved in the sheet yet/.test(await p.textContent('body')));
  await p.evaluate(() => {
    M.mode = 'ok';
    return loadStock(true);
  });
  await p.waitForTimeout(1500);
  s = await st();
  assert.deepEqual([s.st, s.q, s.sheet], [101, 0, 101], JSON.stringify(s));
  assert(
    await p.evaluate(() => {
      const c = M.calls.filter(x => /e4/.test(x));
      return c.length >= 2 && new Set(c).size === 1;
    })
  );
  // 4. the sheet refuses: the entry comes back and the reason shows
  await p.evaluate(async () => {
    M.E.push({ id: 'e5', at: Date.now(), t: 'PM', r: 'P', n: 'Tape', q: 7, u: 'Pcs', d: 'Out', by: 'Sample', m: false });
    await loadStock(true);
    M.mode = 'refuse';
    stockDecide('e5', false);
  });
  await p.waitForTimeout(1100);
  assert(/Not approved\. Tape: Tape is not in/.test(await p.textContent('body')));
  await p.waitForTimeout(700);
  s = await st();
  console.log('refused', s);
  assert.deepEqual([s.st, s.out, s.w, s.q], [101, 7, 'e5', 0]);
});
