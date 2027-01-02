// Sunday is the weekly off.
const { screen, assert, ADMIN, STAFF, START } = require('../lib/app');

screen('SUNDAY', async ({ open }) => {
  const sun = p =>
    p.evaluate(() => {
      const d = new Date(S.home.today + 'T12:00');
      d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
      S.home.today = ymd(d);
      render();
    });
  let p = await open(STAFF.email);
  assert(new Date(START).getDay() === 0 || !/Week off/.test(await p.innerText('main')));
  await sun(p);
  assert(/Sunday · Week off/.test(await p.innerText('.att')));
  await p.evaluate(() => setLang('hi'));
  await p.waitForTimeout(600);
  assert(/रविवार · छुट्टी/.test(await p.innerText('.att')));
  p = await open(ADMIN.email);
  await p.waitForTimeout(900);
  await sun(p);
  assert(/IN OFFICE NOW[\s\S]{0,30}Week off/.test(await p.innerText('.kpis')));
  await p.evaluate(() => goTeam('att'));
  await p.waitForTimeout(800);
  const t = await p.innerText('main');
  assert(/Sunday · Week off/.test(t) && !/no entry|LATE/.test(t), t);
});
