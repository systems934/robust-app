// The tests always run at the same moment, so they give the same answer on every day of the week.
// Another day: TEST_NOW=2026-12-20T11:00:00+05:30 node tests/run.js backend
process.env.TZ = 'Asia/Kolkata';
const RealDate = Date;
const START = process.env.TEST_NOW || '2026-12-16T11:00:00+05:30'; // a Wednesday
const offset = new RealDate(START).getTime() - RealDate.now();

class TestDate extends RealDate {
  constructor(...a) {
    if (a.length) super(...a);
    else super(TestDate.now());
  }
  static now() {
    return RealDate.now() + offset;
  }
}
globalThis.Date = TestDate;

module.exports = { START };
