// Done on the phone: shown at once, never jumps back, saved once, also when the server is down or the app is closed.
const { screen, serve, pin, assert, START } = require('../lib/app');
const { fakeServer, home, enter } = require('../lib/fake-server');

screen('DONE AND SYNC', async ({ context }) => {
  const web = await serve(),
    today = START.slice(0, 10);
  let slow = 300,
    down = false;
  const done = new Set();
  const now = () =>
    home(today, {
      checklist: [1, 2, 3, 4, 5, 6].map(i => ({
        id: '' + i,
        task: 'Task ' + i,
        freq: 'Daily',
        day: today,
        planned: today + ' 11:00',
        done: done.has('' + i),
        doneAt: '10:00'
      }))
    });
  const c = await context({ serviceWorkers: 'block' });
  const calls = await fakeServer(
    c,
    (action, q) => {
      if (down) return null;
      if (action !== 'batch') return { ok: true, data: now() };
      q.items.forEach(i => done.add(i.payload.taskId));
      return { ok: true, data: { results: q.items.map(() => ({ ok: true })), home: now() } };
    },
    { wait: a => (a === 'home' ? slow : 600) }
  );
  const p = await c.newPage();
  await enter(p, web.url, pin);
  await p.evaluate(() => go('checklist'));
  const shown = id => p.evaluate(id => S.home.checklist.find(c => c.id === id).done, id);
  const waiting = () => p.evaluate(() => queue().length);
  const tick = async n => {
    await p.click(`[aria-label="Done: Task ${n}"]`);
    await p.waitForTimeout(280);
    await p.click('#go');
    await p.waitForTimeout(120);
  };

  // the app asked for new data before the tick, the answer comes after it
  slow = 1500;
  p.evaluate(() => {
    refreshQuiet();
  });
  await p.waitForTimeout(100);
  await tick(1);
  for (let i = 0; i < 25; i++) {
    assert(await shown('1'), 'the tick jumped back');
    await p.waitForTimeout(100);
  }

  // three quick ones are all saved
  slow = 300;
  for (const n of [2, 3, 4]) await tick(n);
  await p.waitForFunction(() => !queue().length);
  assert.deepEqual([...done].sort(), ['1', '2', '3', '4']);

  // a tick made with the Data Studio link shows by itself
  done.add('5');
  await p.evaluate(() => {
    S.dataAt = Date.now() - 60000;
  });
  await p.waitForFunction(() => S.home.checklist.find(c => c.id === '5').done, null, { timeout: 25000 });

  // the server is busy, the app is closed and opened again: saved while the PIN is still asked
  down = true;
  await tick(6);
  await p.waitForTimeout(500);
  assert(!done.has('6') && (await waiting()) === 1);
  down = false;
  await p.reload();
  for (let i = 0; i < 40 && !done.has('6'); i++) await p.waitForTimeout(100);
  assert(done.has('6') && (await p.evaluate(() => S.locked)));
  await p.waitForFunction(() => !queue().length);
  assert.equal(calls.filter(x => x === 'batch').length > 0, true);
  web.close();
});
