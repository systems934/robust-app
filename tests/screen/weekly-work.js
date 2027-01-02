// Weekly work shows with its day.
const { screen, assert, ADMIN, STAFF, START } = require('../lib/app');

screen('WEEKLY WORK', async ({ open }) => {
  let p = await open(STAFF.email);
  const T = x => p.innerText(x);
  const set = () =>
    p.evaluate(() => {
      const t = S.home.today,
        d = k => {
          const x = new Date(t + 'T12:00');
          x.setDate(x.getDate() + k);
          return ymd(x);
        };
      S.home.today = t;
      S.home.checklist.unshift({ id: 'q1', task: 'Clean Sir Car', freq: 'Weekly', planned: t, day: t, done: false, overdue: false, doneAt: '', doneOn: '' });
      S.home.week = [
        { id: 'q1', t: 'Clean Sir Car', f: 'Weekly', d: t, done: false },
        { id: 'q2', t: "Clean Ma'am Car", f: 'Weekly', d: d(3), done: false },
        { id: 'q3', t: 'Clean Sir Car', f: 'Weekly', d: d(7), done: false }
      ];
      render();
    });
  await set();
  const dow = new Date(START).getDay(),
    in3 = dow >= 1 && dow <= 4;
  let t = await T('main');
  assert(/This week's work/.test(t));
  assert(/Clean Sir Car\s+Today\s+Weekly/.test(t), t);
  assert.equal(/Clean Ma'am Car\s+In 3 days/.test(t), in3);
  assert.equal(await p.locator('.wk').count(), in3 ? 2 : 1);
  await p.evaluate(() => document.querySelector('.wkc').scrollIntoView({ block: 'center' }));
  await p.evaluate(() => go('checklist'));
  await p.waitForTimeout(700);
  const pos = await p.evaluate(() => [...document.querySelectorAll('main .item')].map(e => e.innerText));
  const i1 = pos.findIndex(x => /Clean Sir Car/.test(x));
  assert(!/Late by/.test(pos[i1]), 'not late on its own day');
  assert(!pos.slice(0, i1).some(x => /Daily/.test(x) && !/Late/.test(x)), 'weekly first');
  await p.evaluate(() => {
    const c = S.home.checklist.find(c => c.id === 'q1');
    c.done = true;
    c.doneOn = S.home.today + ' 10:00';
    render();
  });
  await p.waitForTimeout(300);
  t = await T('.wkc');
  assert(/Done\s+Weekly\s+Next: \w{3}, \d+ \w+/.test(t), t);
  await p.evaluate(() => {
    S.home.week = undefined;
    render();
  });
  assert.equal(await p.locator('.wkc').count(), 0, 'older backend');
  await set();
  await p.evaluate(() => {
    setLang('hi');
  });
  await p.waitForTimeout(700);
  t = await T('.wkc');
  assert(!/Next|Today|In 3|Weekly/.test(t));
  // admin: not on the overview, but on the page of each person
  p = await open(ADMIN.email);
  await p.waitForFunction(() => team());
  assert.equal(await p.locator('.wkc').count(), 0);
  const who = await p.evaluate(() => {
    S.logP = S.home.week[0].n;
    goTeam('chk');
    return S.logP;
  });
  await p.waitForSelector('.wkc');
  t = await T('main');
  assert(t.includes(who) && /This week's work/.test(t), t.slice(0, 300));
});
