// 1.8.1: Unresolve with "Remove it" set; click = resolve, double-click = open; key hints toggle + ×; notifications
const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e12-'));
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ tutorialDone: true, aiTourDone: true, settingsVersion: 3, startupAsked: true, animations: false }));
const SET = () => JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 30, width: 720, height: 900 }));
  await win.waitForTimeout(300);
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  const J = (f, a) => win.evaluate(f, a);
  const go = (path) => J((p) => { nav.weekKey = '2026-11-29'; const w = curWeek(); nav.path = p.map((x, i) => (i === 0 ? w.days[x].id : x)); render(); }, path);
  const meals = () => J(() => { const m = curWeek().days[0].children.find((c) => c.title === 'Meals'); return m ? { done: !!m.done, kids: m.children.map((c) => !!c.done) } : null; });
  const mealsCard = '.card:has(.card-head:has-text("Meals"))';

  /* ---- Unresolve all with "Remove it" set ---- */
  await go([0]);
  await win.hover(mealsCard); await win.click(mealsCard + ' .card-foot .resolve-btn'); await win.waitForTimeout(200);
  ok((await meals()).done && (await meals()).kids.every(Boolean), 'Resolve all (check mode) ticks it all off');
  // switch to "Remove it" from the popped-out Settings window, like a user would
  const wp = app.waitForEvent('window');
  await J(() => api.settingsWin.open({ tab: 'general' }));
  const sw = await wp; await sw.waitForSelector('#settings-panel .seg.tabs'); await sw.waitForTimeout(300);
  await sw.click('.field:has-text("Resolve all") .seg button:has-text("Remove it")'); await sw.waitForTimeout(400);
  ok(SET().resolveMode === 'remove', 'set to “Remove it” in the Settings window');
  await win.hover(mealsCard);
  ok((await win.textContent(mealsCard + ' .card-foot .resolve-btn')) === 'Unresolve all', 'the resolved section still offers “Unresolve all”');
  await win.click(mealsCard + ' .card-foot .resolve-btn'); await win.waitForTimeout(250);
  const m1 = await meals();
  ok(m1 && !m1.done && m1.kids.every((x) => !x), 'Unresolve all un-checks everything — it does NOT delete it (was the bug): ' + JSON.stringify(m1));
  await win.hover(mealsCard);
  ok((await win.textContent(mealsCard + ' .card-foot .resolve-btn')) === 'Resolve all' && /Remove “Meals”/.test(await win.getAttribute(mealsCard + ' .card-foot .resolve-btn', 'title')), 'then “Resolve all” would remove it (tooltip says so)');
  const c = new Promise((r) => sw.on('close', r)); await sw.click('#settings-panel .sp-close'); await c;
  await J(() => api.setSettings({ resolveMode: 'check' }).then((s) => { settings = s; render(); }));

  /* ---- click = resolve, double-click = open ---- */
  await go([0]);
  const chicken = '.card-body .row:has-text("Chicken rice bowl")';
  const chickenDone = () => J(() => curWeek().days[0].children.find((c) => c.title === 'Meals').children.find((c) => c.title === 'Chicken rice bowl').done);
  await win.click(chicken + ' .label'); await win.waitForTimeout(400);
  ok(await chickenDone() === true && await J(() => nav.path.length) === 1, 'clicking a task resolves it (and doesn’t open it)');
  await win.click(chicken + ' .label'); await win.waitForTimeout(400);
  ok(await chickenDone() === false, 'clicking again un-resolves it');
  await win.dblclick(chicken + ' .label'); await win.waitForTimeout(300);
  ok((await J(() => resolve().nodes.at(-1).title)) === 'Chicken rice bowl', 'double-clicking opens it');
  ok(await chickenDone() === false, '…without resolving it');
  ok(await J(() => window.getSelection().toString()) === '', '…and without selecting a word');
  // categories too (week view)
  await go([]);
  const proj = '.week-row[data-day="1"] .row:has-text("Team meeting")';
  await win.click(proj + ' .label'); await win.waitForTimeout(400);
  ok(await win.$eval(proj, (r) => r.classList.contains('done')) && await J(() => nav.path.length) === 0, 'clicking a category resolves it (struck through in the week view)');
  await win.click(proj + ' .label'); await win.waitForTimeout(400);
  await win.dblclick(proj + ' .label'); await win.waitForTimeout(300);
  ok(await J(() => nav.path.length) === 2 && !(await J(() => curWeek().days[1].children[0].done)), 'double-clicking a category opens it, not resolved');
  // a day name still opens with one click
  await go([]);
  await win.click('.week-row[data-day="2"] .day-name'); await win.waitForTimeout(250);
  ok(await J(() => nav.path.length) === 1, 'a day name still opens with one click');
  // with "Remove it": a click removes (after the double-click window); a double-click opens and removes nothing
  await J(() => api.setSettings({ resolveMode: 'remove' }).then((s) => { settings = s; }));
  await go([0]);
  await win.dblclick('.card-body .row:has-text("Greek yogurt") .label'); await win.waitForTimeout(700);
  ok((await J(() => resolve().nodes.at(-1).title)) === 'Greek yogurt' && (await J(() => curWeek().days[0].children.find((c) => c.title === 'Meals').children.some((c) => c.title === 'Greek yogurt'))), '“Remove it”: a double-click opens it and removes nothing');
  await go([0]);
  await win.click('.card-body .row:has-text("Greek yogurt") .label'); await win.waitForTimeout(1000);
  ok(!(await J(() => curWeek().days[0].children.find((c) => c.title === 'Meals').children.some((c) => c.title === 'Greek yogurt'))) && /Resolved “Greek yogurt”/.test(await win.textContent('#toast')), '“Remove it”: a single click removes it (with Undo)');
  await J(() => undo());
  await J(() => api.setSettings({ resolveMode: 'check' }).then((s) => { settings = s; render(); }));
  // the checkbox still just ticks
  await win.click('.card-body .row:has-text("Oatmeal") .check'); await win.waitForTimeout(150);
  ok(await J(() => nav.path.length) === 1, 'the circle still ticks (no navigation)');

  /* ---- key hints: × and the toggle ---- */
  await go([0]);
  ok(await win.isVisible('#hint') && /2 clicks\s*Open/.test(await win.textContent('#hint')), 'key hints show (incl. click / double-click)');
  await win.screenshot({ path: SHOTS + '/r13-hints.png' });
  await win.hover('#hint'); await win.click('#hint .hint-x'); await win.waitForTimeout(300);
  ok(await win.isHidden('#hint') && SET().showHints === false, '× hides the key hints and turns the setting off');
  ok(/Key hints hidden/.test(await win.textContent('#toast')), 'toast offers to show them again');
  await J(() => settingsModal('general')); await win.waitForTimeout(300);
  const hintToggle = '.field:has-text("Key hints at the bottom") .toggle';
  ok(!(await win.$eval(hintToggle, (t) => t.classList.contains('on'))), 'Settings → General: “Key hints at the bottom” is off');
  await win.click(hintToggle); await win.waitForTimeout(300);
  ok(await win.isVisible('#hint') && SET().showHints === true, 'turning it on brings them back');
  await win.click(hintToggle); await win.waitForTimeout(300);
  ok(await win.isHidden('#hint') && SET().showHints === false, 'and off again hides them');
  await win.click(hintToggle); await win.waitForTimeout(200);

  /* ---- notifications ---- */
  await win.click('.field:has-text("Reminders") .pill-btn:has-text("Test notification")');
  await win.waitForTimeout(4500);
  const msg = await win.textContent('.rem-box .fd:last-child');
  ok(/Sent|refused|aren’t available/.test(msg), 'Test notification button reports back: ' + msg);
  ok(fs.existsSync(path.join(DATA, 'notify-icon.png')), 'notifications use a real PNG icon file (Windows can’t read the old .ico inside the app)');
  await win.screenshot({ path: SHOTS + '/r13-general.png' });
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
