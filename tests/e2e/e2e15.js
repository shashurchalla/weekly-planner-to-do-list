// 1.8.3: the clock shows on today's page only (not when you look at another day)
const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e15-'));
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ tutorialDone: true, aiTourDone: true, settingsVersion: 3, startupAsked: true, animations: false }));
(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  const J = (f, a) => win.evaluate(f, a);
  const sub = () => J(() => document.querySelector('#head .h-sub').textContent);
  const hasTime = () => J(() => !!document.querySelector('#head .time'));
  const now = await J(() => fmtTime(new Date()));

  await J(() => goToday(true)); await win.waitForTimeout(250);
  ok(await hasTime() && (await sub()).includes(now), `today’s page shows the time: “${await sub()}”`);
  await win.screenshot({ path: SHOTS + '/r17-today.png' });
  await J(() => shiftDay(1)); await win.waitForTimeout(250);
  ok(!(await hasTime()) && !/\d:\d\d [AP]M/.test(await sub()) && !(await sub()).includes('·'), `tomorrow: just the date, no time: “${await sub()}”`);
  await win.screenshot({ path: SHOTS + '/r17-other-day.png' });
  await J(() => shiftDay(-2)); await win.waitForTimeout(250);
  ok(!(await hasTime()), `yesterday: no time either: “${await sub()}”`);
  // a different week, same weekday as today
  await J(() => { goToday(true); }); await J(() => shiftDay(7)); await win.waitForTimeout(250);
  ok(!(await hasTime()), `a day next week: no time: “${await sub()}”`);
  // inside a category on today vs another day
  await J(() => goToday(true)); await win.waitForTimeout(150);
  const inToday = await J(() => { const d = resolve().nodes[0]; if (!d.children.length) d.children.push({ id: uid(), title: 'Workout', done: false, children: [] }); open(d.children[0].id); return document.querySelector('#head .h-sub').textContent; });
  ok(await hasTime(), `inside a category on today: time shown: “${inToday}”`);
  const inOther = await J(() => { goToday(true); shiftDay(1); const d = resolve().nodes[0]; if (!d.children.length) d.children.push({ id: uid(), title: 'Workout', done: false, children: [] }); open(d.children[0].id); return document.querySelector('#head .h-sub').textContent; });
  ok(!(await hasTime()) && !/\d:\d\d [AP]M/.test(inOther), `inside a category on another day: no time: “${inOther}”`);
  // the clock keeps ticking only where it's shown
  await J(() => goToday(true)); await J(() => tick()); await win.waitForTimeout(100);
  ok(await hasTime(), 'the clock tick keeps today’s time');
  await J(() => shiftDay(1)); await J(() => tick()); await win.waitForTimeout(100);
  ok(!(await hasTime()), 'and doesn’t add one to another day');
  // compact widget's one-line header
  await J(() => api.cmd('compact', true)); await win.waitForTimeout(700);
  await J(() => goToday(true)); await win.waitForTimeout(200);
  const ct = await J(() => document.querySelector('.tb-text').textContent);
  ok(/\d:\d\d [AP]M/.test(ct), `compact widget, today: “${ct}”`);
  await J(() => shiftDay(1)); await win.waitForTimeout(200);
  const ct2 = await J(() => document.querySelector('.tb-text').textContent);
  ok(!/\d:\d\d [AP]M/.test(ct2) && !ct2.includes('·'), `compact widget, another day: “${ct2}”`);
  await J(() => api.cmd('compact', false)); await win.waitForTimeout(500);
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
