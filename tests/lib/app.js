// Opens docs/index.html in a real browser, on the app's own sample data (or on a backend of the test).
// The people of the sample data are found by their job, so no name stands in a test.
const fs = require('fs'),
  http = require('http'),
  path = require('path'),
  assert = require('assert');
const { chromium, devices } = require('playwright');

const DOCS = path.join(__dirname, '../../docs');
const html = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8');
const person = re => {
  const m = html.match(new RegExp(`'([a-z]+@robust\\.demo)':\\{email:'[^']+',name:'([^']+)',${re}`));
  assert(m, 'sample person not found: ' + re);
  return { email: m[1], name: m[2] };
};
const ADMIN = person("dept:'Management'"),
  EA = person("dept:'EA'"),
  STAFF = person("dept:'Team ROBUST'"),
  ACCOUNTS = person("dept:'Accounts'");

/** The app always opens at this moment: a Wednesday, 3:40 pm in India. Another one: TEST_NOW=2026-12-20T15:40:00+05:30 */
const START = process.env.TEST_NOW || '2026-12-16T15:40:00+05:30';
const PHONE = devices['Pixel 7'];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };

/** Small web server for docs/, for tests that need http. change(name, text) => text of index.html and sw.js */
function serve(change) {
  const srv = http.createServer((q, r) => {
    const u = q.url.split('?')[0],
      f = path.join(DOCS, u === '/' ? 'index.html' : u);
    if (!f.startsWith(DOCS) || !fs.existsSync(f)) {
      r.writeHead(404);
      return r.end();
    }
    const name = path.basename(f),
      body = change && /^(index\.html|sw\.js)$/.test(name) ? change(name, fs.readFileSync(f, 'utf8')) : fs.readFileSync(f);
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'max-age=600' });
    r.end(q.method === 'HEAD' ? '' : body);
  });
  return new Promise(ok => srv.unref().listen(0, () => ok({ url: `http://localhost:${srv.address().port}/`, close: () => srv.close() })));
}

/** Enter the PIN 1111, as often as asked (the first time it is asked twice) */
async function pin(p, times) {
  for (let k = 0; k < times; k++) {
    for (let i = 0; i < 4; i++) {
      await p.click('.pad >> text="1"');
      await p.waitForTimeout(40);
    }
    await p.waitForTimeout(600);
  }
}
/** Log in to the sample data with the email, the sample code and a new PIN */
async function login(p, email) {
  await p.fill('#lemail', email);
  await p.click('#lbtn');
  await p.fill('#lcode', '123456');
  await p.click('#lbtn');
  await p.waitForSelector('.pad');
  await p.waitForTimeout(300);
  await pin(p, 2);
  await p.waitForSelector('.tabbar button');
  await p.waitForTimeout(400);
}

/**
 * Runs one screen test: fn({ open, context }). Any error inside the page also fails the test.
 * open(email, o) gives a page where this person is logged in. o: options of the browser window, and
 *   time of the phone, lang 'hi' for Hindi, login false to stay at the login page
 */
async function screen(name, fn) {
  const browser = await chromium.launch(),
    errors = [];
  const context = async ({ time = START, ...o } = {}) => {
    const c = await browser.newContext({ timezoneId: 'Asia/Kolkata', ...(o.viewport ? {} : PHONE), ...o });
    c.setDefaultTimeout(8000);
    await c.route(
      u => /^https?:/.test(u.protocol) && u.hostname !== 'localhost',
      r => r.abort()
    ); // nothing leaves the computer
    c.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    await c.clock.install({ time: new Date(time).getTime() });
    return c;
  };
  const open = async (email, { lang, login: log = true, ...o } = {}) => {
    const c = await context(o);
    await c.addInitScript(l => {
      Object.defineProperty(window, 'API_URL', { get: () => '', set: () => {} }); // empty = sample data
      if (l && location.protocol === 'file:') localStorage.robust_lang = JSON.stringify(l);
    }, lang);
    const p = await c.newPage();
    await p.goto('file://' + path.join(DOCS, 'index.html'));
    if (log) await login(p, email);
    return p;
  };
  try {
    await fn({ open, context });
    assert.deepEqual(errors, [], 'errors inside the page');
    console.log(name + ' OK');
  } catch (e) {
    console.error(name + ' FAILED\n' + e.stack);
    if (errors.length) console.error('errors inside the page: ' + errors.join(' | '));
    process.exitCode = 1;
  }
  await browser.close();
}
/** The page is not wider than the screen */
const fits = async (p, what) => assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), (what || 'page') + ' is wider than the screen');
/** All text of the app as the person sees it */
const text = p => p.evaluate(() => document.querySelector('#app').innerText);

module.exports = { screen, serve, pin, login, fits, text, assert, ADMIN, EA, STAFF, ACCOUNTS, START, DOCS };
