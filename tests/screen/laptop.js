// Every page on a laptop: nothing is wider than the screen; keyboard works at login and in forms.
const { screen, fits, assert, ADMIN, STAFF, EA } = require('../lib/app');

screen('LAPTOP', async ({ open }) => {
  const size = { viewport: { width: 1366, height: 768 } };
  const everyPage = async (email, more) => {
    const p = await open(email, size);
    const tabs = p.locator('.tabbar button'),
      segs = p.locator('.seg button');
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      await p.waitForTimeout(300);
      await fits(p, `${email} page ${i}`);
      for (let j = 0; j < (await segs.count()); j++) {
        await segs.nth(j).click();
        await p.waitForTimeout(200);
        await fits(p, `${email} page ${i} part ${j}`);
      }
    }
    if (more) await more(p);
  };
  const keyboard = async () => {
    const p = await open('', { ...size, login: false });
    await p.fill('#lemail', ADMIN.email);
    await p.keyboard.press('Enter');
    await p.fill('#lcode', '123456');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.pad');
    for (let k = 0; k < 2; k++) {
      await p.waitForTimeout(600);
      for (const d of '1111') {
        await p.keyboard.press(d);
        await p.waitForTimeout(40);
      }
    }
    await p.waitForSelector('.tabbar button');
  };
  await Promise.all([
    everyPage(ADMIN.email, async p => {
      await p.evaluate(() => go('team'));
      await p.locator('.seg button').first().click();
      await p.click('text=Give a task');
      await p.waitForSelector('#bsheet.show');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('#bsheet').classList.contains('show'));
    }),
    everyPage(STAFF.email),
    everyPage(EA.email),
    keyboard()
  ]);
});
