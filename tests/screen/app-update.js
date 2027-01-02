// A new version of the app: comes by itself when the app opens, asks first while somebody works, and opens without internet.
const fs = require('fs'),
  path = require('path');
const { screen, serve, login, pin, assert, ADMIN, DOCS } = require('../lib/app');

screen('APP UPDATE', async ({ context }) => {
  const V = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8').match(/const APP_V = '(v\d+)'/)[1];
  assert.equal(
    fs.readFileSync(path.join(DOCS, 'sw.js'), 'utf8').match(/const CACHE = 'robust-(v\d+)'/)[1],
    V,
    'APP_V in index.html and CACHE in sw.js must be the same number'
  );
  let live = 'v0';
  const web = await serve((name, s) => (name === 'sw.js' ? s.replace('robust-' + V, 'robust-' + live) : s.replace(`const APP_V = '${V}'`, `const APP_V = '${live}'`)));
  const c = await context();
  await c.addInitScript(() => Object.defineProperty(window, 'API_URL', { get: () => '', set: () => {} }));
  const version = p => p.evaluate(() => APP_V).catch(() => '');
  const becomes = async (p, v) => {
    for (let i = 0; i < 60; i++) {
      if ((await version(p)) === v) return;
      await p.waitForTimeout(200);
    }
    assert.equal(await version(p), v);
  };
  let p = await c.newPage();
  await p.goto(web.url);
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
  await becomes(p, 'v0');
  await p.waitForSelector('#lemail');
  await login(p, ADMIN.email);
  await p.close();

  live = V;
  p = await c.newPage();
  await p.goto(web.url);
  await becomes(p, V); // by itself, because the PIN is not entered yet
  await p.waitForSelector('.pad');
  await p.waitForTimeout(500);
  await pin(p, 1);
  await p.waitForSelector('.tabbar button');
  live = 'v9999';
  await p.evaluate(() =>
    navigator.serviceWorker
      .getRegistration()
      .then(r => r.update())
      .then(() => 1)
  );
  await p.waitForSelector('#newver');
  await p.waitForTimeout(1500);
  assert.equal(await version(p), V, 'no reload while working');
  await p.click('#newver');
  await becomes(p, 'v9999');
  await c.setOffline(true);
  await p.reload();
  await becomes(p, 'v9999');
  web.close();
});
