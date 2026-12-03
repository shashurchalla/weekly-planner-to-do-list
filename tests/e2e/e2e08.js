// 1.6.4: Settings formatting doesn't depend on the browser's built-in styles; sliders; centred tabs; every tab looks right
const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e8-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'ai-memory.md'), '# About me\n\n## Health\n- Achilles tendinitis in left leg\n');

// Finds elements whose layout only works because of the browser's built-in stylesheet
// (display / text-align that none of our own CSS rules sets).
const AUDIT = () => {
  const rules = [];
  const collect = (r) => { if (r.cssRules && !r.selectorText) { for (const x of r.cssRules) collect(x); return; } if (r.selectorText && r.style) rules.push(r); };
  for (const sh of document.styleSheets) { try { for (const r of sh.cssRules) collect(r); } catch (_) {} }
  const m = (e, sel) => { try { return e.matches(sel); } catch (_) { return false; } };
  const sets = (e, prop) => !!e.style.getPropertyValue(prop) || rules.some((r) => r.style.getPropertyValue(prop) && m(e, r.selectorText));
  const bad = [];
  const scope = [document.head, ...document.head.querySelectorAll('*'), ...document.querySelectorAll('#settings-panel, #settings-panel *')];
  for (const e of scope) {
    const cs = getComputedStyle(e);
    const name = e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '');
    if (cs.display !== 'inline' && !sets(e, 'display')) bad.push(name + ' display=' + cs.display);
    if (e.tagName === 'BUTTON' && cs.textAlign !== 'start' && !sets(e, 'text-align') && !sets(e, 'justify-content')) bad.push(name + ' text-align');
  }
  return [...new Set(bad)];
};

(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push('main: ' + e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 700, y: 40, width: 560, height: 760 }));
  await win.evaluate(async () => { const s = await api.ai.save({ provider: 'gemini' }); await api.ai.save({ id: s.savedId, key: 'AIzaFAKEKEYFORTESTS0000XcgU' }); });

  // ---- open Settings as its own window, sized like the screenshots ----
  const wp = app.waitForEvent('window');
  await win.evaluate(() => api.settingsWin.open({ tab: 'general', x: 60, y: 40, width: 516, height: 652 }));
  const sw = await wp; sw.on('pageerror', (e) => errs.push('settings: ' + e.message));
  await sw.waitForSelector('#settings-panel .seg.tabs'); await sw.waitForTimeout(400);
  ok(/#settings\/general/.test(sw.url()) && !/\?/.test(sw.url()), 'Settings window URL uses a #hash, not a ?query: ' + sw.url().slice(-40));
  await sw.evaluate(() => { document.documentElement.style.background = 'linear-gradient(160deg,#2b3550,#1b2030 55%,#3a3047)'; });

  const tabs = ['General', 'Look', 'Position', 'Context', 'AI', 'Keys', 'Plugins'];
  for (const t of tabs) {
    await sw.click(`#settings-panel .seg.tabs button:has-text("${t}")`); await sw.waitForTimeout(350);
    if (t === 'AI') { await sw.evaluate(() => { aiMemoryOpen = true; aiHistoryOpen = true; settingsDraw(); }); await sw.waitForTimeout(500); await sw.click('.disc.adv:not(.mem-details):not(.history) > .disc-sum').catch(() => {}); await sw.waitForTimeout(200); }
    const bad = await sw.evaluate(AUDIT);
    ok(bad.length === 0, `${t}: nothing relies on built-in browser styles` + (bad.length ? ' → ' + bad.slice(0, 8).join(', ') : ''));
    await sw.screenshot({ path: `${SHOTS}/r9-${t.toLowerCase()}.png`, fullPage: false });
    if (t === 'AI') { await sw.evaluate(() => document.querySelector('#settings-panel .tab-body').scrollTop = 99999); await sw.waitForTimeout(200); await sw.screenshot({ path: `${SHOTS}/r9-ai-bottom.png` }); }
  }
  // tabs: text centred, equal widths
  const tb = await sw.$$eval('#settings-panel .seg.tabs button', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(b); const t = range.getBoundingClientRect(); return { w: Math.round(r.width), mid: r.left + r.width / 2, tmid: t.left + t.width / 2 }; }));
  ok(tb.every((b) => Math.abs(b.mid - b.tmid) < 1.5), 'every tab label is centred: ' + tb.map((b) => (b.tmid - b.mid).toFixed(1)).join(' '));
  ok(new Set(tb.map((b) => b.w)).size <= 2, 'tabs share the width evenly: ' + tb.map((b) => b.w).join(' '));
  // no stray text from <head> or built-in shadow styles anywhere
  const txt = await sw.evaluate(() => document.body.innerText);
  ok(!/:host|list-style|Weekly Plan · Settings/.test(txt), 'no stray CSS / window title showing as text');
  ok(await sw.evaluate(() => !document.querySelector('details, summary, input[type=range]')), 'no <details>/<input type=range> left (their look isn’t reliable)');

  // ---- sliders: aligned, accurate, draggable, keyboard ----
  await sw.click('#settings-panel .seg.tabs button:has-text("Look")'); await sw.waitForTimeout(300);
  const sl = await sw.$$eval('.field:not(.fs-row) .slider', (ss) => ss.map((s) => { const t = s.querySelector('.sl-track').getBoundingClientRect(); const v = s.querySelector('.val').getBoundingClientRect(); return { l: Math.round(t.left), w: Math.round(t.width), vr: Math.round(v.right), val: s.querySelector('.val').textContent }; }));
  ok(sl.length === 4 && new Set(sl.map((s) => s.l)).size === 1 && new Set(sl.map((s) => s.w)).size === 1 && new Set(sl.map((s) => s.vr)).size === 1, 'all four sliders line up exactly: ' + JSON.stringify(sl));
  const thumbAt = () => sw.$$eval('.field:not(.fs-row) .slider', (ss) => ss.map((s) => { const rail = s.querySelector('.sl-rail').getBoundingClientRect(); const th = s.querySelector('.sl-thumb').getBoundingClientRect(); return Math.round(((th.left + th.width / 2 - rail.left) / rail.width) * 100); }));
  const pos0 = await thumbAt();
  console.log('     thumb positions (% of rail):', pos0.join(', '), ' values:', sl.map((s) => s.val).join(', '));
  ok(Math.abs(pos0[0] - 50) <= 1, 'thumb sits where the value says (50% → middle)');
  // drag the first slider to ~80%
  await sw.$eval('.field:not(.fs-row) .slider', (s) => s.scrollIntoView({ block: 'center' })); await sw.waitForTimeout(150);
  const rail = await sw.$eval('.field:not(.fs-row) .slider .sl-rail', (r) => { const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2, w: b.width }; });
  await sw.mouse.move(rail.x + rail.w * 0.5, rail.y); await sw.mouse.down();
  for (let i = 1; i <= 5; i++) await sw.mouse.move(rail.x + rail.w * (0.5 + i * 0.06), rail.y);
  await win.waitForTimeout(250);
  const liveMain = await win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-a').trim());
  await sw.mouse.up(); await sw.waitForTimeout(300);
  const v1 = await sw.textContent('.field:not(.fs-row) .slider .val');
  ok(v1 === '80%', 'dragging the slider sets the value: ' + v1);
  ok(Math.abs(Number(liveMain) - 0.8) < 0.07, 'the app previews it live while you drag: --bg-a=' + liveMain);
  ok(JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8')).bgOpacity === 0.8, 'saved on release');
  await sw.focus('.field:not(.fs-row) .slider .sl-track'); await sw.keyboard.press('ArrowLeft'); await sw.keyboard.press('Shift+ArrowLeft'); await sw.waitForTimeout(200);
  ok((await sw.textContent('.field:not(.fs-row) .slider .val')) === '69%', 'arrow keys nudge it (−1, Shift −10)');
  await sw.keyboard.press('End'); await sw.waitForTimeout(150);
  const posEnd = await thumbAt();
  ok((await sw.textContent('.field:not(.fs-row) .slider .val')) === '100%' && posEnd[0] === 100, 'End → 100%, thumb at the very end (still inside the track)');
  const box = await sw.$eval('.field:not(.fs-row) .slider', (s) => { const a = s.querySelector('.sl-track').getBoundingClientRect(); const t = s.querySelector('.sl-thumb').getBoundingClientRect(); return { inside: t.right <= a.right + 0.5 && t.left >= a.left - 0.5 }; });
  ok(box.inside, 'thumb never pokes out of the slider');
  // inactive opacity min 15
  const s2 = await sw.$$('.field:not(.fs-row) .slider .sl-track');
  await s2[1].focus(); await sw.keyboard.press('Home'); await sw.waitForTimeout(150);
  ok((await sw.$$eval('.field:not(.fs-row) .slider .val', (v) => v[1].textContent)) === '15%', 'minimums respected (not in focus: 15%)');
  await s2[2].focus(); await sw.keyboard.press('Home'); await sw.waitForTimeout(300);
  ok((await sw.$$eval('.field:not(.fs-row) .slider .val', (v) => v[2].textContent)) === '1%' && JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8')).clickThroughOpacity === 0.01, 'click-through opacity goes down to 1% (saved)');
  const ctPos = await thumbAt();
  ok(ctPos[2] === 0, 'thumb at the very start for 1%');
  // solid glass disables the darkness slider
  await sw.click('.seg button:has-text("Solid")'); await sw.waitForTimeout(400);
  ok(await sw.evaluate(() => document.querySelector('.field:not(.fs-row) .slider').classList.contains('disabled')), 'Solid glass greys out Background darkness');
  await sw.click('.seg button:has-text("Clear")'); await sw.waitForTimeout(300);

  // ---- Keys: search box placeholder fits ----
  await sw.click('#settings-panel .seg.tabs button:has-text("Keys")'); await sw.waitForTimeout(300);
  const ph = await sw.$eval('.keys-top .text-in', (i) => ({ ph: i.placeholder, h: Math.round(i.getBoundingClientRect().height) }));
  ok(ph.ph === 'Search actions or keys' && ph.h < 40, 'shorter search placeholder, one line: ' + JSON.stringify(ph));

  // ---- AI: collapsible sections work ----
  await sw.click('#settings-panel .seg.tabs button:has-text("AI")'); await sw.waitForTimeout(500);
  const advOpen = () => sw.evaluate(() => [...document.querySelectorAll('.disc.adv')].map((d) => d.classList.contains('open') + ':' + d.querySelector('.disc-sum').textContent));
  console.log('     sections:', JSON.stringify(await advOpen()));
  await sw.evaluate(() => { aiMemoryOpen = false; aiHistoryOpen = false; settingsDraw(); }); await sw.waitForTimeout(400);
  await sw.click('.disc.mem-details > .disc-sum'); await sw.waitForTimeout(500);
  ok(await sw.isVisible('.mem-ta') && /Achilles/.test(await sw.inputValue('.mem-ta')), 'memory section opens and loads');
  await sw.click('.disc.mem-details > .disc-sum'); await sw.waitForTimeout(200);
  ok(await sw.isHidden('.mem-ta'), 'and closes');

  // ---- in-app panel passes the same audit ----
  const c = new Promise((r) => sw.on('close', r)); await sw.click('#settings-panel .sp-dock'); await c; await win.waitForTimeout(500);
  for (const t of tabs) {
    await win.click(`#settings-panel .seg.tabs button:has-text("${t}")`); await win.waitForTimeout(300);
    const bad = await win.evaluate(AUDIT);
    ok(bad.length === 0, `in the app, ${t}: nothing relies on built-in browser styles` + (bad.length ? ' → ' + bad.slice(0, 8).join(', ') : ''));
  }
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
