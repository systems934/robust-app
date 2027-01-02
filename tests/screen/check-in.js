// Check IN away from the office: the message, a new location, and then it works.
const { screen, assert, STAFF } = require('../lib/app');

screen('CHECK IN', async ({ open }) => {
  const p = await open(STAFF.email, { permissions: ['geolocation'], geolocation: { latitude: 10, longitude: 20, accuracy: 12 } });
  await p.evaluate(() => {
    const o = call;
    window.__n = 0;
    call = async (a, ...r) => {
      if (a === 'punch' && __n++ === 0) {
        const m = 'You are 5.9 km from the office. Check IN works only at the office.';
        toast(m, 'err');
        throw new Error(m);
      }
      return o(a, ...r);
    };
  });
  await p.click('.punch');
  await p.waitForTimeout(900);
  await p.click('#go');
  await p.waitForTimeout(500);
  assert(/You are 5.9 km from the office/.test(await p.textContent('#locmsg')));
  assert(/Check IN/i.test(await p.textContent('.punch')), 'still out');
  await p.click('#go');
  await p.waitForTimeout(1500);
  assert(/Location found/.test(await p.textContent('#locmsg')), 'new location');
  await p.click('#go');
  await p.waitForTimeout(800);
  assert(/Checked IN/.test(await p.textContent('#toast')));
});
