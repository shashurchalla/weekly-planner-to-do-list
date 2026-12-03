const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e6-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'ai-memory.md'), '# About me\n\n## Health\n- Achilles tendinitis in left leg\n');
(async () => {
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(500);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 40, width: 560, height: 680 }));
  await win.waitForTimeout(300);
  const region = (sel) => win.$eval(sel, (e) => { const cs = getComputedStyle(e); return cs.getPropertyValue('app-region') || cs.getPropertyValue('-webkit-app-region') || cs.webkitAppRegion; });
  console.log('     head region before:', await region('.head'));

  await win.click('#btn-settings'); await win.waitForTimeout(300);
  await win.click('.seg.tabs button:has-text("Position")'); await win.waitForTimeout(300);
  ok(await region('#settings-panel') === 'no-drag', 'Settings panel is a no-drag layer');
  const top = await win.$eval('.seg.tabs', (t) => t.getBoundingClientRect().top);
  console.log('     tab row top on Position page:', Math.round(top), 'px (header drag area spans ~40–150px)');

  // click out of the app and back
  const w = (fn) => app.evaluate(fn);
  await w(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].blur());
  await win.evaluate(() => window.dispatchEvent(new Event('blur')));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('win:focus', false));
  await win.waitForTimeout(300);
  await w(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
  await win.evaluate(() => window.dispatchEvent(new Event('focus')));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('win:focus', true));
  await win.waitForTimeout(300);
  for (const t of ['General', 'Look', 'Context', 'AI', 'Keys', 'Plugins', 'Position']) {
    await win.click(`.seg.tabs button:has-text("${t}")`); await win.waitForTimeout(250);
    const on = await win.textContent('.seg.tabs button.on');
    ok(on === t, `after clicking away and back, "${t}" tab opens`);
  }
  await win.keyboard.press('Escape'); await win.waitForTimeout(200);
  ok(await region('.head') === 'drag' && await region('.drag') === 'drag' && await win.isHidden('#settings-panel'), 'Esc closes Settings; window still movable');

  // quick access to memory
  await win.evaluate(() => { window.__f = []; document.addEventListener('focusin', (e) => window.__f.push((e.target.className || e.target.tagName) + '@' + Math.round(performance.now()))); });
  await win.click('#btn-menu'); await win.waitForTimeout(200);
  await win.click('.menu .mi:has-text("AI memory…")'); await win.waitForTimeout(800);
  console.log('     focus log:', await win.evaluate(() => window.__f.join(' → ')));
  ok(await win.isVisible('.mem-ta') && /Achilles/.test(await win.inputValue('.mem-ta')), '••• → AI memory… opens the editor with your notes');
  console.log('     active:', await win.evaluate(() => document.activeElement.tagName + '.' + document.activeElement.className));
  ok(await win.evaluate(() => document.activeElement.classList.contains('mem-ta')), 'cursor is in the editor, ready to type');
  await win.keyboard.press('Control+End'); await win.keyboard.type('\n- Avoid box jumps');
  await win.waitForTimeout(900);
  ok(/Avoid box jumps/.test(fs.readFileSync(path.join(DATA, 'ai-memory.md'), 'utf8')), 'edits saved');
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
