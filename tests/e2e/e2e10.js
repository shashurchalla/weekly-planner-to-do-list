// 1.7.0: general Back button, selectable/copyable text, start with Windows (+ first-run question), open/close animation
const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e10-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
const SET = () => JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
const launch = (extra = []) => _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu', ...extra], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '', WEEKLY_PLAN_FAKE_STARTUP: '1' } });
const spyLogin = (app) => app.evaluate(({ app: a }) => { a.__login = []; const o = a.setLoginItemSettings.bind(a); a.setLoginItemSettings = (x) => { a.__login.push(x); try { o(x); } catch (_) {} }; });
const logins = (app) => app.evaluate(({ app: a }) => a.__login);

(async () => {
  let app = await launch();
  await spyLogin(app);
  let win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 40, width: 700, height: 860 }));
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });

  /* ---- opening: grows in, then settles ---- */
  await win.waitForTimeout(600);
  ok(await win.evaluate(() => !document.body.style.transform && !document.body.classList.contains('win-anim')), 'open animation finishes and leaves no trace');
  ok((await win.evaluate(() => playWinAnim.log || [])).includes('in'), 'it grew in when it opened');

  /* ---- first-run question: start with Windows? ---- */
  await win.waitForSelector('.setup-card', { timeout: 3000 }).catch(() => {});
  ok(await win.isVisible('.setup-card') && /Start Weekly Plan with Windows\?/.test(await win.textContent('.setup-card')), 'first launch asks: start with Windows?');
  await win.screenshot({ path: SHOTS + '/r11-setup.png' });
  await win.click('.setup-card .pill-btn.accent'); await win.waitForTimeout(500);
  let L = await logins(app);
  ok(L.length && L.at(-1).openAtLogin === true && L.at(-1).args[0] === '--startup' && L.at(-1).name === 'Weekly Plan' && L.at(-1).path, 'turned on: registered to open at sign-in → ' + JSON.stringify(L.at(-1)));
  ok(SET().startWithWindows === true && SET().startupAsked === true && await win.isHidden('.setup-card'), 'saved; the question goes away');
  ok(/start with Windows/.test(await win.textContent('#toast')), 'confirmation toast with Undo');
  // Settings → General
  await win.evaluate(() => settingsModal('general')); await win.waitForTimeout(400);
  ok(await win.evaluate(() => document.querySelector('.start-win .toggle').classList.contains('on')) && await win.isVisible('.sub-field'), 'Settings → General shows it on, with “When it starts with Windows”');
  await win.click('.sub-field .seg button:has-text("Start hidden")'); await win.waitForTimeout(300);
  ok(SET().startHidden === true, 'Start hidden saved');
  await win.click('.start-win .toggle'); await win.waitForTimeout(400);
  L = await logins(app);
  ok(L.at(-1).openAtLogin === false && SET().startWithWindows === false && await win.isHidden('.sub-field'), 'turned off: removed from sign-in');
  await win.click('.start-win .toggle'); await win.waitForTimeout(400);
  ok((await logins(app)).at(-1).openAtLogin === true, 'and back on');
  await win.screenshot({ path: SHOTS + '/r11-general.png' });
  await win.keyboard.press('Escape'); await win.waitForTimeout(200);

  /* ---- Back button: one level up ---- */
  await win.evaluate(() => { const d = curWeek().days[1]; open(d.children[0].id); }); await win.waitForTimeout(400);
  const depth = await win.evaluate(() => nav.path.length);
  ok(depth === 2 && (await win.textContent('.tb-back')).trim() === 'Back' && /Back to “Monday”|Back to “/.test(await win.getAttribute('.tb-back', 'title')), 'it says “Back” (tooltip: back to the day) — ' + await win.getAttribute('.tb-back', 'title'));
  await win.click('.tb-back'); await win.waitForTimeout(300);
  ok(await win.evaluate(() => nav.path.length) === 1, 'Back → the day (one level up)');
  ok(/Back to the week/.test(await win.getAttribute('.tb-back', 'title')), 'from a day it goes back to the week');
  await win.click('.tb-back'); await win.waitForTimeout(300);
  ok(await win.evaluate(() => nav.path.length) === 0 && await win.isHidden('.tb-back'), 'Back → week; button hides');

  /* ---- selecting and copying text ---- */
  const drag = async (sel, from = 0.05, to = 0.95) => {
    const b = await win.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; });
    await win.mouse.move(b.x + b.w * from, b.y); await win.mouse.down();
    for (let i = 1; i <= 6; i++) await win.mouse.move(b.x + b.w * (from + (to - from) * i / 6), b.y);
    await win.mouse.up(); await win.waitForTimeout(150);
  };
  await drag('.week-list .row .label >> nth=0');
  const s1 = await win.evaluate(() => window.getSelection().toString());
  const lab = await win.textContent('.week-list .row .label >> nth=0');
  ok(s1.length > 2 && lab.includes(s1.trim().slice(0, 3)), `drag selects a category name in the week view: “${s1}”`);
  ok(await win.evaluate(() => nav.path.length) === 0, 'selecting doesn’t open the row');
  await win.keyboard.press('Control+c'); await win.waitForTimeout(150);
  ok((await app.evaluate(({ clipboard }) => clipboard.readText())) === s1, 'Ctrl+C copies it');
  // right-click → Copy
  await app.evaluate(({ clipboard }) => clipboard.writeText('—'));
  const lb = await win.$eval('.week-list .row .label >> nth=0', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await win.mouse.click(lb.x, lb.y, { button: 'right' }); await win.waitForTimeout(200);
  ok(await win.isVisible('#menu') && (await win.$$eval('#menu .mi', (m) => m.map((x) => x.textContent))).join('|').startsWith('Copy'), 'right-click on selected text → Copy');
  await win.click('#menu .mi:has-text("Copy")'); await win.waitForTimeout(200);
  ok((await app.evaluate(({ clipboard }) => clipboard.readText())) === s1, 'menu Copy copies it');
  await win.evaluate(() => window.getSelection().removeAllRanges());
  // a plain click still opens the row
  await win.dblclick('.week-list .row >> nth=0'); await win.waitForTimeout(300);
  ok(await win.evaluate(() => nav.path.length) === 2, 'a double-click still opens it');
  // right-click with nothing selected → the usual row menu
  await win.click('.content .row >> nth=0', { button: 'right' }).catch(async () => { const r = await win.$('.view .row'); await r.click({ button: 'right' }); });
  await win.waitForTimeout(200);
  ok(!(await win.$$eval('#menu .mi', (m) => m.map((x) => x.textContent))).join('|').startsWith('Copy'), 'right-click without a selection → the normal menu');
  await win.keyboard.press('Escape'); await win.waitForTimeout(100);
  // the big title / date in the header
  ok(await win.$eval('.h-title', (e) => getComputedStyle(e).webkitAppRegion || getComputedStyle(e).getPropertyValue('app-region')) !== 'drag', 'title is not part of the drag area');
  await drag('.h-sub', 0.02, 0.6);
  const s2 = await win.evaluate(() => window.getSelection().toString());
  ok(/\w{3}/.test(s2), `header date can be selected: “${s2}”`);
  ok(await win.$eval('.head', (e) => getComputedStyle(e).webkitAppRegion || getComputedStyle(e).getPropertyValue('app-region')) === 'drag', 'empty header space still drags the window');
  await win.keyboard.press('Control+c'); await win.waitForTimeout(100);
  ok((await app.evaluate(({ clipboard }) => clipboard.readText())) === s2, 'and copied');
  await win.evaluate(() => window.getSelection().removeAllRanges());
  // Settings text too
  await win.evaluate(() => settingsModal('general')); await win.waitForTimeout(300);
  await drag('#settings-panel .fd >> nth=0', 0.02, 0.5);
  ok((await win.evaluate(() => window.getSelection().toString())).length > 5, 'Settings descriptions can be selected');
  await win.evaluate(() => { window.getSelection().removeAllRanges(); closeSettings(); });
  // text boxes: right-click Cut / Copy / Paste / Select all
  await win.evaluate(() => settingsModal('keys')); await win.waitForTimeout(300);
  const box = '.keys-top .text-in';
  await app.evaluate(({ clipboard }) => clipboard.writeText('oatmeal'));
  await win.click(box, { button: 'right' }); await win.waitForTimeout(200);
  ok(JSON.stringify(await win.$$eval('#menu .mi', (m) => m.map((x) => x.querySelector('span').textContent))) === '["Cut","Copy","Paste","Select all"]', 'right-click in a text box → Cut / Copy / Paste / Select all');
  await win.click('#menu .mi:has-text("Paste")'); await win.waitForTimeout(250);
  ok((await win.inputValue(box)) === 'oatmeal', 'Paste works');
  await win.click(box, { button: 'right' }); await win.click('#menu .mi:has-text("Select all")'); await win.waitForTimeout(100);
  await win.click(box, { button: 'right' }); await win.click('#menu .mi:has-text("Cut")'); await win.waitForTimeout(250);
  ok((await win.inputValue(box)) === '' && (await app.evaluate(({ clipboard }) => clipboard.readText())) === 'oatmeal', 'Select all + Cut work');
  await win.screenshot({ path: SHOTS + '/r11-select.png' });
  await win.evaluate(() => closeSettings());

  /* ---- hide / show animation ---- */
  await win.evaluate(() => content.focus());
  const t0 = Date.now();
  await win.evaluate(() => api.cmd('hide'));
  await win.waitForTimeout(60);
  const mid = await win.evaluate(() => ({ t: document.body.style.transform, o: document.body.style.opacity, origin: document.body.style.transformOrigin }));
  ok(/scale\(0\.6\)/.test(mid.t) && mid.o === '0', 'hide: shrinks and fades (' + mid.t + ', origin ' + mid.origin + ')');
  const [ox, oy] = mid.origin.split(' ').map(parseFloat);
  ok(oy >= 800, 'it shrinks toward the bottom edge (where the taskbar is): origin y=' + oy);
  ok(!(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized())), 'not minimized while it animates');
  await win.waitForTimeout(400);
  const minimized = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized());
  console.log('     minimized after the animation:', minimized, '(xvfb has no window manager, so this may stay false)');
  // bring it back
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; if (w.isMinimized()) w.restore(); else w.emit('restore'); });
  await win.waitForTimeout(80);
  const back = await win.evaluate(() => ({ t: document.body.style.transform, cls: document.body.classList.contains('win-anim') }));
  ok(back.cls && (back.t === 'none' || /scale/.test(back.t)), 'show: grows back (' + back.t + ')');
  await win.waitForTimeout(450);
  ok(await win.evaluate(() => !document.body.style.transform && !document.body.style.opacity), 'and settles at full size');
  // animation off
  await win.evaluate(() => api.setSettings({ animations: false }));
  await win.evaluate(() => api.cmd('hide')); await win.waitForTimeout(40);
  ok(await win.evaluate(() => !document.body.style.transform), 'with “Open and close animation” off it hides instantly');
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; if (w.isMinimized()) w.restore(); });
  await win.evaluate(() => api.setSettings({ animations: true }));
  await win.evaluate(() => settingsModal('look')); await win.waitForTimeout(300);
  ok(await win.isVisible('.anim-row') && await win.evaluate(() => document.querySelector('.anim-row .toggle').classList.contains('on')), 'Look tab has the animation switch');
  await win.evaluate(() => closeSettings());
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  // close: shrinks, then quits
  const closed = new Promise((r) => app.once('close', r));
  await win.evaluate(() => api.cmd('close'));
  await win.waitForTimeout(60);
  const c = await win.evaluate(() => document.body.style.transform).catch(() => 'gone');
  ok(/scale\(0\.6\)/.test(c), 'close (×) shrinks into the taskbar before quitting');
  await closed;
  ok(true, 'app closed');

  /* ---- next launch: no question; started at sign-in + "start hidden" ---- */
  app = await launch(['--startup']);
  win = await app.firstWindow();
  await win.waitForSelector('#content .view'); await win.waitForTimeout(1500);
  ok(await win.isHidden('.setup-card'), 'already answered: not asked again');
  const log = await win.evaluate(() => playWinAnim.log || []);
  const isMin = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMinimized());
  ok(log[0] === 'pose', 'opened at sign-in with “Start hidden”: starts tucked into the taskbar (first step: ' + log.join(' → ') + ', minimized=' + isMin + ')');
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
