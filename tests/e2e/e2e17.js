// 1.10.0: first-run tutorial (practice week, spotlight, only the spotlit thing clickable) + Settings/picker glass = app glass
const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e17-'));
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const SEED = fs.readFileSync(require('path').join(__dirname, 'seed.json'), 'utf8');
fs.writeFileSync(path.join(DATA, 'planner.json'), SEED);
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, animations: false, aiTourDone: true })); // a first run: no tutorialDone (the AI guide is tested in e2e18)
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
const plannerWeeks = () => JSON.stringify(JSON.parse(fs.readFileSync(path.join(DATA, 'planner.json'), 'utf8')).weeks);
(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message)); win.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await win.waitForSelector('#content .view');
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  const J = (f, a) => win.evaluate(f, a);
  const step = () => J(() => (tour ? tour.i : -1));
  const title = () => J(() => (tour ? document.querySelector('.tour-title').textContent : ''));
  const advanced = async (from, ms = 2500) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const s = await step(); if (s !== from) { await win.waitForTimeout(320); return s; } await win.waitForTimeout(80); } return await step(); };
  const weeks0 = plannerWeeks();

  /* ===== it starts by itself on the first run ===== */
  await win.waitForSelector('.tour-card', { timeout: 5000 });
  await win.waitForTimeout(600);
  ok(await win.isVisible('.tour-card') && /Welcome/.test(await title()), 'first run: the tutorial opens with a welcome card');
  ok(await win.isVisible('.tour-skip') && (await win.textContent('.tour-skip')) === 'Skip tutorial', '…with a Skip tutorial button');
  ok(await J(() => !!sandbox && Object.keys(sandbox.weeks).length > 0 && !curWeek().days.some((d) => d.children.length)), 'it runs on an empty practice week; your plan is set aside');
  ok(await J(() => getComputedStyle(document.querySelector('.tour-card')).backdropFilter === 'none' && getComputedStyle(document.querySelector('.tour-card'), '::before').backdropFilter.includes('blur')), 'the card is the app’s frosted glass');
  await win.screenshot({ path: SHOTS + '/r21-welcome.png' });
  // nothing else can be clicked or pressed
  await win.mouse.click(await J(() => { const r = document.getElementById('btn-settings').getBoundingClientRect(); return r.left + r.width / 2; }), await J(() => { const r = document.getElementById('btn-settings').getBoundingClientRect(); return r.top + r.height / 2; }));
  await win.waitForTimeout(250);
  ok(!(await J(() => settingsOpen)) && await J(() => document.querySelector('.tour-card').classList.contains('nudge')), 'clicking elsewhere does nothing (the card gives a little shake)');
  await J(() => content.focus()); await win.keyboard.press('n'); await win.waitForTimeout(150);
  ok(!(await J(() => editing)), 'planner keys are off during the tour');

  await win.click('.tour-next'); let s = await advanced(0);
  ok(/This is your week/.test(await title()), 'Start → “This is your week”');
  await win.waitForTimeout(450);
  ok(await J(() => { const r = document.querySelector('.tour-ring').getBoundingClientRect(), w = document.querySelector('#content .week').getBoundingClientRect(); return Math.abs(r.left - (w.left - 6)) < 3 && Math.abs(r.width - (w.width + 12)) < 4; }), 'the spotlight frames the week');
  await win.click('.tour-next'); s = await advanced(s);
  // open today's day
  const day = await J(() => tour.day);
  ok(/Open /.test(await title()) && await J(() => document.querySelector('.tour-do') !== null), 'a “Your turn” step: open today');
  await win.click(`.week-row[data-day="${day === 0 ? 1 : 0}"] .day-name`); await win.waitForTimeout(250);
  ok(await J(() => nav.path.length === 0), 'another day can’t be opened (only the lit one)');
  await win.click(`.week-row[data-day="${day}"] .day-name`); s = await advanced(s);
  ok(await J(() => nav.path.length === 1) && /Add a category/.test(await title()), 'clicking it opens the day and the tour moves on');
  await win.screenshot({ path: SHOTS + '/r21-add-category.png' });

  /* ===== categories ===== */
  await win.click('#content .empty-state .pill-btn.accent'); s = await advanced(s);
  ok(/Name it/.test(await title()) && await win.isVisible('.tour-type'), '“Name it” shows exactly what to type');
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  ok(await J(() => !!editing), 'Esc can’t throw the new category away by accident here');
  await win.keyboard.type('Workout'); await win.keyboard.press('Enter'); s = await advanced(s);
  ok(/Done adding/.test(await title()), 'Enter → a new line is ready; the tour explains Esc');
  await win.keyboard.press('Escape'); s = await advanced(s);
  ok(/Everything about a category/.test(await title()) && await J(() => curWeek().days[tour.day].children.map((c) => c.title).join() === 'Workout'), 'one category, “Workout”');
  await win.click('#content .card-head', { button: 'right' }); s = await advanced(s);
  ok(await J(() => !menuEl.hidden) && /Rename it/.test(await title()), 'right-click opens the menu; the tour points at Rename');
  await win.screenshot({ path: SHOTS + '/r21-menu.png' });
  await win.click('#menu .mi:has-text("Delete")').catch(() => {}); await win.waitForTimeout(200);
  ok(await J(() => curWeek().days[tour.day].children.length === 1), 'other menu items can’t be clicked');
  await win.click('#menu .mi:has-text("Rename")'); s = await advanced(s);
  ok(/new name/.test(await title()), 'Rename → type the new name');
  await win.keyboard.press('Control+a'); await win.keyboard.type('Morning workout'); await win.keyboard.press('Enter'); s = await advanced(s);
  ok(await J(() => curWeek().days[tour.day].children[0].title === 'Morning workout') && /Add a task/.test(await title()), 'renamed to “Morning workout”');

  /* ===== tasks ===== */
  await win.click('#content .card-foot .ghost'); s = await advanced(s);
  await win.keyboard.type('Bench press 4×8'); await win.keyboard.press('Enter'); s = await advanced(s);
  ok(/One more/.test(await title()), 'first task added');
  await win.keyboard.type('Stretch'); await win.keyboard.press('Enter'); await win.waitForTimeout(150); await win.keyboard.press('Escape'); s = await advanced(s);
  ok(await J(() => curWeek().days[tour.day].children[0].children.map((c) => c.title).join('|') === 'Bench press 4×8|Stretch') && /Check it off/.test(await title()), 'two tasks: Bench press 4×8, Stretch');
  await win.click('#content .card-body .row:has-text("Bench press") .label'); s = await advanced(s);
  ok(await J(() => curWeek().days[tour.day].children[0].children[0].done) && /type/.test(await title()), 'clicking checks it off');
  ok(await win.isVisible('.tour-kinds'), 'the four types are explained (with their colours)');
  await win.screenshot({ path: SHOTS + '/r21-types.png' });
  await win.click('#content .card-body .row:has-text("Stretch") .kind-chip'); s = await advanced(s);
  ok(/reminder/i.test(await title()), 'clicking the chip changes the type');
  await win.hover('#content .card-body .row:has-text("Stretch") .label'); await win.keyboard.press('4'); s = await advanced(s);
  ok(await J(() => curWeek().days[tour.day].children[0].children[1].kind === 'remind') && /time|Set it/i.test(await title()), 'hover + 4 → Reminder');
  if (!/Set it/.test(await title())) { await win.click('#content .card-body .row:has-text("Stretch") .kind-chip', { button: 'right' }); s = await advanced(s); }
  ok(await win.isVisible('.time-pop') && /Set it/.test(await title()), 'the time box opens (pressing 4 opens it straight away; or right-click the chip)');
  await win.fill('.time-pop .text-in', '7:30 pm'); await win.click('.time-pop .pill-btn'); s = await advanced(s);
  ok(await J(() => curWeek().days[tour.day].children[0].children[1].at === '19:30') && /Notifications/.test(await title()), 'reminder at 7:30 pm');
  ok(/notification/i.test(await win.textContent('.tour-body')), '…and what the notification does');
  await win.screenshot({ path: SHOTS + '/r21-notifications.png' });
  await win.click('.tour-next'); s = await advanced(s);
  await win.click('#content .card-body .row:has-text("Bench press") .label', { button: 'right' }); await win.waitForTimeout(300);
  await win.click('#menu .mi:has-text("Rename")'); s = await advanced(s);
  await win.keyboard.press('Control+a'); await win.keyboard.type('Bench press 5×5'); await win.keyboard.press('Enter'); s = await advanced(s);
  ok(await J(() => curWeek().days[tour.day].children[0].children[0].title === 'Bench press 5×5') && /Move, delete/.test(await title()), 'renaming a task works the same way');
  await win.click('.tour-next'); s = await advanced(s);

  /* ===== no AI section any more: it goes straight on to Settings ===== */
  ok(!(await J(() => tour.steps.some((x) => x.part === 'AI'))), 'the AI section is gone from this tour (it has its own guide in Settings → AI)');
  await win.waitForTimeout(450);
  ok(/Settings/.test(await title()) && await J(() => { const r = document.querySelector('.tour-ring').getBoundingClientRect(), g = document.getElementById('btn-settings').getBoundingClientRect(); return Math.abs(r.left + r.width / 2 - (g.left + g.width / 2)) < 3; }), 'ends by pointing at Settings…');
  ok(/Settings → AI/.test(await win.textContent('.tour-body')), '…and mentions the AI guide in Settings → AI');
  await win.click('.tour-next'); s = await advanced(s);
  ok(/keys/i.test(await title()), '…and the keys');
  await win.click('.tour-foot .pill-btn:has-text("Back")'); s = await advanced(s, 1500);
  ok(/Settings/.test(await title()), 'Back goes to the previous step');
  await win.click('.tour-next'); s = await advanced(s);
  await win.screenshot({ path: SHOTS + '/r21-keys.png' });
  await win.click('.tour-next'); s = await advanced(s);
  ok(/all set/.test(await title()), 'finish card');
  await win.screenshot({ path: SHOTS + '/r21-done.png' });
  await win.click('.tour-next'); await win.waitForTimeout(800);

  /* ===== afterwards: your plan, untouched ===== */
  ok(!(await J(() => !!tour)) && !(await win.$('.tour')), 'the tutorial is gone');
  ok(await J(() => !sandbox && curWeek().days[0].children.some((c) => c.title === 'Workout') && !Object.values(db.weeks).some((w) => w.days.some((d) => d.children.some((c) => c.title === 'Morning workout')))), 'your own plan is back, without the practice items');
  await win.waitForTimeout(700);
  ok(plannerWeeks() === weeks0, 'nothing from the practice week was ever saved');
  ok(saved().tutorialDone === true, 'it won’t show again on the next start');

  /* ===== replay: Next all the way (“Do it for me”), Skip, and from the Settings window ===== */
  await J(() => startTour()); await win.waitForSelector('.tour-card'); await win.waitForTimeout(400);
  let guard = 0;
  while (await J(() => !!tour) && guard++ < 45) { await win.click('.tour-next'); await win.waitForTimeout(520); }
  ok(!(await J(() => !!tour)) && guard < 45, `Next on every step (“Do it for me”) gets through the whole tour (${guard} clicks)`);
  await win.waitForTimeout(600);
  ok(plannerWeeks() === weeks0 && await J(() => curWeek().days[0].children.some((c) => c.title === 'Workout')), 'plan still untouched');
  await J(() => mainMenu()); await win.click('#menu .mi:has-text("Tutorial")'); await win.waitForSelector('.tour-card'); await win.waitForTimeout(300);
  ok(await J(() => !!tour), 'the ••• menu → Tutorial replays it');
  await win.click('.tour-skip'); await win.waitForTimeout(700);
  ok(!(await J(() => !!tour)) && /Tutorial skipped/.test(await win.textContent('#toast')), 'Skip tutorial ends it right away');
  const wp = app.waitForEvent('window');
  await J(() => api.settingsWin.open({ tab: 'general', x: 40, y: 40, width: 520, height: 640 }));
  const sw = await wp; await sw.waitForSelector('#settings-panel .field'); await sw.waitForTimeout(300);
  const closed = new Promise((r) => sw.on('close', r));
  await sw.click('.field:has-text("Tutorial") .pill-btn'); await closed;
  await win.waitForSelector('.tour-card', { timeout: 4000 });
  ok(await J(() => !!tour), 'Settings → General → Replay tutorial (from the Settings window too)');
  await win.click('.tour-skip'); await win.waitForTimeout(600);

  /* ===== Settings and the colour picker wear exactly the app's glass ===== */
  await J(async () => { const s = await api.setSettings({ bgOpacity: 0.3, textOpacity: 0.6 }); onSettingsChanged(s); });
  await win.waitForTimeout(500);
  await J(() => settingsModal('look')); await win.waitForTimeout(400);
  const glass = await J(() => {
    const shell = getComputedStyle(document.querySelector('.shell'), '::before').backgroundImage;
    const sp = getComputedStyle(document.getElementById('settings-panel'), '::before').backgroundImage;
    const body = getComputedStyle(document.querySelector('#settings-panel .sp-body')).opacity;
    const page = getComputedStyle(document.getElementById('page')).opacity;
    return { shell, sp, body, page };
  });
  ok(glass.sp === glass.shell && /0\.3\)/.test(glass.sp), 'Settings’ glass = the app’s glass (same tint, same Background darkness 30%)');
  ok(glass.body === glass.page && Number(glass.body) === 0.6, `Settings’ text follows Text opacity like the app (${glass.body})`);
  await win.click('#settings-panel .swatch >> nth=0'); await win.waitForTimeout(300);
  ok(await J(() => getComputedStyle(document.querySelector('.cpick'), '::before').backgroundImage === getComputedStyle(document.querySelector('.shell'), '::before').backgroundImage), 'the colour picker too');
  await win.keyboard.press('Escape');
  await J(() => document.body.classList.add('inactive')); await win.waitForTimeout(450);
  const fade = await J(() => [getComputedStyle(document.getElementById('settings-panel'), '::before').opacity, getComputedStyle(document.querySelector('.shell'), '::before').opacity]);
  ok(fade[0] === fade[1] && Number(fade[0]) < 1, `not in focus: Settings fades with the app (${fade})`);
  await J(() => document.body.classList.remove('inactive'));
  await J(async () => { const s = await api.setSettings({ glass: 'solid' }); settings = s; }); await win.waitForTimeout(500);
  ok(await J(() => getComputedStyle(document.getElementById('settings-panel'), '::before').backgroundImage === getComputedStyle(document.querySelector('.shell'), '::before').backgroundImage), 'Solid glass: Settings matches too');
  await win.screenshot({ path: SHOTS + '/r21-settings-glass.png' });
  await J(() => closeSettings());

  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
