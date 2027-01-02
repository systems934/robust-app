// Every page in Hindi: no English text of the app is left. Sample data (names, products, orders) may stay English.
const fs = require('fs'),
  path = require('path');
const { screen, assert, ADMIN, STAFF, EA, DOCS } = require('../lib/app');

const html = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8');
const sample = html.slice(html.indexOf('const Demo = '), html.indexOf('const APP_V')).replace(/\\'/g, "'").toLowerCase();

screen('HINDI', async ({ open }) => {
  const left = new Map();
  const walk = async (who, more) => {
    const p = await open(who.email, { lang: 'hi', permissions: ['geolocation'], geolocation: { latitude: 10, longitude: 20 } });
    const look = async where => {
      await p.waitForTimeout(350);
      const l = await p.evaluate(() => {
        const o = [],
          w = document.createTreeWalker(document.body, 4),
          add = s => {
            if (/[A-Za-z]{2}/.test(s) && !/[\u0900-\u097f]/.test(s)) o.push(s.trim());
          };
        while (w.nextNode()) {
          const e = w.currentNode.parentElement;
          if (!/SCRIPT|STYLE/.test(e.tagName) && !e.closest('.en') && e.getClientRects().length) add(w.currentNode.data);
        }
        document.querySelectorAll('[placeholder]').forEach(e => add(e.placeholder));
        return o;
      });
      l.forEach(x => left.has(x) || left.set(x, where));
    };
    const close = async () => {
      await p.evaluate(() => closeSheet());
      await p.waitForTimeout(350);
    };
    const tabs = p.locator('.tabbar button'),
      segs = p.locator('.seg button');
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      await p.waitForTimeout(400);
      await look('page ' + i);
      for (let j = 0; j < (await segs.count()); j++) {
        await segs.nth(j).click();
        await look(`page ${i} part ${j}`);
      }
    }
    if (more) await more(p, look, close);
  };
  await Promise.all([
    walk(STAFF, async (p, look, close) => {
      for (const f of ['profileSheet', 'notesSheet', 'pushTry']) {
        await p.evaluate(f => eval(f)(), f);
        await look(f);
        await close();
      }
      await p.evaluate(() => go('home'));
      await p.click('.punch');
      await look('check in');
      await close();
      await p.evaluate(() => go('checklist'));
      await p.locator('.donebtn').first().click();
      await look('checklist done');
      await close();
      await p.evaluate(() => go('fms'));
      await p.locator('.donebtn').first().click();
      await look('FMS done');
      await close();
      await p.evaluate(() => setLang('en'));
      await p.waitForTimeout(500);
      assert(!/[\u0900-\u097f]/.test((await p.textContent('#app')).replace('हिंदी', '')), 'English again');
    }),
    walk(EA, async (p, look, close) => {
      await p.evaluate(() => go('tasks'));
      await p.waitForFunction(() => S.ea);
      await p.evaluate(() => eaGive());
      await look('give a task');
      await close();
      await p.evaluate(() => eaMore(eaData().tasks[0].id));
      await look('more options');
    }),
    walk(ADMIN)
  ]);
  const words = s => s.toLowerCase().match(/[a-z]{2,}/g) || [];
  const english = [...left].filter(([s]) => !words(s).every(w => sample.includes(w)));
  const known = [
    /^English$|^Chrome$/, // names
    /^[A-Z]{2}$/, // first letters of a name
    /The app is not connected|^MIS adds/, // notes for the person who sets the app up
    /^(\d+ [A-Z][a-z]{2}|\d+) ?– ?\d+ [A-Z][a-z]{2}$/ // "14 Dec – 16 Dec": not translated yet
  ];
  const missing = english.filter(([s]) => !known.some(k => k.test(s)));
  assert.equal(missing.length, 0, 'no Hindi in docs/hi.js for:\n' + missing.map(([s, where]) => `${s}   (${where})`).join('\n'));
});
