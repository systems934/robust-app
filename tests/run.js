// Runs the tests. All: node tests/run.js   Only one folder or file: node tests/run.js backend   node tests/run.js screen/hindi
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  { spawn } = require('child_process');

const want = process.argv.slice(2).map(x => x.replace(/^tests\//, ''));
const files = ['backend', 'screen']
  .flatMap(d =>
    fs
      .readdirSync(path.join(__dirname, d))
      .filter(f => f.endsWith('.js'))
      .map(f => d + '/' + f)
  )
  .filter(f => !want.length || want.some(w => f.startsWith(w)));
if (!files.length) {
  console.error('No test found for: ' + want.join(' '));
  process.exit(1);
}

const LIMIT = 120000,
  failed = [];
const one = f =>
  new Promise(done => {
    const t = Date.now(),
      c = spawn(process.execPath, [path.join(__dirname, f)]);
    let out = '',
      late = false;
    const timer = setTimeout(() => {
      late = true;
      c.kill('SIGKILL');
    }, LIMIT);
    c.stdout.on('data', d => (out += d));
    c.stderr.on('data', d => (out += d));
    c.on('close', code => {
      clearTimeout(timer);
      const ok = code === 0;
      console.log(`${ok ? 'ok    ' : 'FAILED'} ${f} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
      if (!ok) {
        failed.push(f);
        console.log((late ? 'stopped after 2 minutes\n' : '') + out.trim() + '\n');
      }
      done();
    });
  });
(async () => {
  const queue = [...files];
  await Promise.all(
    Array.from({ length: Math.min(4, os.cpus().length) }, async () => {
      while (queue.length) await one(queue.shift());
    })
  );
  console.log(failed.length ? `\n${failed.length} of ${files.length} tests failed: ${failed.join(', ')}` : `\nAll ${files.length} tests passed`);
  process.exit(failed.length ? 1 : 0);
})();
