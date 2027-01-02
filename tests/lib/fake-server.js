// A small backend for screen tests: answers the app's requests instead of Google. All data is made up.
const json = data => ({ contentType: 'application/json', body: JSON.stringify(data) });

/** answer(action, payload) => {ok, data} or {ok:false, error}, or null: Google sends a busy page. o.wait(action) => ms, o.offline() => true: no internet, calls: what was asked */
async function fakeServer(context, answer, o = {}) {
  const calls = [];
  // the app asks here if there is internet
  await context.route('https://www.gstatic.com/**', r => (o.offline && o.offline() ? r.abort() : r.fulfill({ status: 204 })));
  await context.route('https://script.google.com/**', async r => {
    if (o.offline && o.offline()) return r.abort();
    const q = JSON.parse(r.request().postData());
    calls.push(q.action);
    const a = answer(q.action, q.payload || {});
    await new Promise(ok => setTimeout(ok, o.wait ? o.wait(q.action) : 300));
    await r.fulfill(a ? json(a) : { contentType: 'text/html', body: 'busy' }).catch(() => {});
  });
  return calls;
}
/** What the home page gets */
const home = (today, more = {}) => ({
  user: { email: 'a@x.com', name: 'Pera', dept: 'T', role: 'staff', attId: '', delName: 'Pera', inSheets: true },
  today,
  config: { reports: [], links: [], orderFormUrl: '', stepFields: {} },
  attendance: { linked: false },
  checklist: [],
  delegations: [],
  fms: [],
  people: [],
  ...more
});
/** The app opens and a@x.com is logged in */
async function enter(p, url, pin) {
  await p.goto(url);
  await p.waitForFunction(() => typeof loggedIn === 'function');
  await p.waitForTimeout(300);
  await p.evaluate(() => loggedIn('a@x.com', 't'));
  await p.waitForSelector('.pad', { timeout: 15000 });
  await p.waitForTimeout(300);
  await pin(p, 2);
  await p.waitForSelector('.tabbar button');
}
module.exports = { fakeServer, home, enter };
