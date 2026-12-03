// 1.6.2: memory editor (white text, never resets, merges AI additions), Settings panel (move/resize/pop out/dock), AI keybinds
const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e7-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'ai-memory.md'), '# About me\n\n## Health\n- Achilles tendinitis in left leg\n');
const MEM = () => fs.readFileSync(path.join(DATA, 'ai-memory.md'), 'utf8');
const prompts = [];
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
    const j = JSON.parse(body || '{}');
    prompts.push(j.messages[0].content);
    const user = (j.messages || []).filter((m) => m.role === 'user').pop()?.content || '';
    let out = { reply: 'Okay.', ops: [] };
    if (/unknown shortcut/i.test(user)) out = { reply: 'Fixed.', ops: [{ keybind: 'win.fullscreen', set: 'F9' }] };
    else if (/what.*compact/i.test(user)) out = { reply: 'Ctrl+E switches between the compact widget and the full view.', ops: [] };
    else if (/compact.*ctrl j/i.test(user)) out = { reply: 'Done.', ops: [{ keybind: 'win.compact', set: 'ctrl + j' }] };
    else if (/also.*today/i.test(user)) out = { reply: 'Added.', ops: [{ keybind: 'Go to today', add: 'alt+y' }] };
    else if (/week.*ctrl t/i.test(user)) out = { reply: 'Moved.', ops: [{ keybind: 'nav.week', set: 'Ctrl+T' }] };
    else if (/reset compact/i.test(user)) out = { reply: 'Reset.', ops: [{ keybind: 'win.compact', reset: true }] };
    else if (/bogus/i.test(user)) out = { reply: 'Trying.', ops: [{ keybind: 'win.teleport', set: 'F8' }] };
    else if (/eggs/i.test(user)) out = { reply: 'Added eggs.', ops: [{ add: 'Eggs', to: 'Meals', days: 'mon' }] };
    else if (/vegetarian/i.test(user)) out = { reply: 'Noted.', ops: [], remember: ['Diet: Vegetarian'] };
    setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] })), 150);
  });
});

srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push('main: ' + e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(500);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 40, width: 720, height: 860 }));
  await win.waitForTimeout(300);
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  await win.evaluate(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);
  const rect = () => win.$eval('#settings-panel', (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; });
  const tab = async (p, t) => { await p.click(`#settings-panel .seg.tabs button:has-text("${t}")`); await p.waitForTimeout(250); };

  /* ---------------- Settings panel: non-modal, move, resize, remember ---------------- */
  await win.click('#btn-settings'); await win.waitForTimeout(300);
  ok(await win.isVisible('#settings-panel') && await win.isHidden('#modal'), 'gear opens the Settings panel (not a blocking dialog)');
  const r0 = await rect();
  const head = await win.$eval('#settings-panel .sp-head', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + 60, y: r.top + 16 }; });
  await win.mouse.move(head.x, head.y); await win.mouse.down();
  for (let i = 1; i <= 6; i++) await win.mouse.move(head.x + i * 5, head.y + i * 4);
  await win.mouse.up(); await win.waitForTimeout(150);
  const r1 = await rect();
  ok(r1.x === r0.x + 30 && r1.y === r0.y + 24 && r1.w === r0.w, `drag the header to move it (${r0.x},${r0.y} → ${r1.x},${r1.y})`);
  const se = { x: r1.x + r1.w - 4, y: r1.y + r1.h - 4 };
  await win.mouse.move(se.x, se.y); await win.mouse.down();
  for (let i = 1; i <= 5; i++) await win.mouse.move(se.x - i * 30, se.y - i * 20);
  await win.mouse.up(); await win.waitForTimeout(150);
  const r2 = await rect();
  ok(r2.w === r1.w - 150 && r2.h === r1.h - 100 && r2.x === r1.x, `resize from the corner (${r1.w}×${r1.h} → ${r2.w}×${r2.h})`);
  const w0 = await rect();
  const wEdge = { x: w0.x + 2, y: w0.y + w0.h / 2 };
  await win.mouse.move(wEdge.x, wEdge.y); await win.mouse.down(); await win.mouse.move(wEdge.x - 40, wEdge.y); await win.mouse.up();
  const r3 = await rect();
  ok(r3.x === w0.x - 40 && r3.w === w0.w + 40, 'resize from the left edge');
  await win.mouse.move(wEdge.x - 40, wEdge.y); await win.mouse.down(); await win.mouse.move(wEdge.x + 2000, wEdge.y); await win.mouse.up();
  ok((await rect()).w >= 360, 'never smaller than its minimum: ' + (await rect()).w);
  await win.mouse.move(wEdge.x + 2000 - 100, wEdge.y); // (pointer may sit anywhere)
  // put it back where r3 was
  await win.evaluate((g) => { placePanel(g); saveGeom(); }, { x: r3.x, y: r3.y, w: r3.w, h: r3.h });
  // planner still usable while Settings is open
  await win.click('#content', { position: { x: 30, y: 30 } }).catch(() => {});
  await win.keyboard.press('ArrowDown');
  ok(await win.isVisible('#settings-panel'), 'clicking the planner keeps Settings open (it is a panel, not a dialog)');
  await win.click('#settings-panel .sp-close'); await win.waitForTimeout(150);
  ok(await win.isHidden('#settings-panel'), '× closes it');
  await win.keyboard.press('Control+,'); await win.waitForTimeout(250);
  const r4 = await rect();
  ok(r4.x === r3.x && r4.y === r3.y && r4.w === r3.w && r4.h === r3.h, 'reopens where you left it, same size');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 40, width: 520, height: 600 }));
  await win.waitForTimeout(400);
  const r5 = await rect();
  ok(r5.x >= 0 && r5.y >= 0 && r5.x + r5.w <= 520 && r5.y + r5.h <= 600, `shrinks to stay fully inside when the app shrinks (${JSON.stringify(r5)})`);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 40, width: 720, height: 860 }));
  await win.waitForTimeout(400);
  await win.evaluate(() => { placePanel({ x: 40, y: 56, w: 640, h: 760 }); saveGeom(); });
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  ok(await win.isHidden('#settings-panel') && await win.evaluate(() => !document.hidden), 'Esc closes Settings (and does not hide the app)');

  /* ---------------- memory editor ---------------- */
  await win.evaluate(() => openMemoryEditor()); await win.waitForTimeout(700);
  const col = await win.$eval('.mem-ta', (t) => getComputedStyle(t).color);
  ok(col === 'rgb(255, 255, 255)', 'memory text is white: ' + col);
  await win.click('.mem-ta'); await win.keyboard.press('Control+End');
  await win.keyboard.type('\n\n## Diet\n- Likes oats');
  await tab(win, 'Keys'); await tab(win, 'AI'); await win.waitForTimeout(500);
  ok(/Likes oats/.test(await win.inputValue('.mem-ta')) && /Achilles/.test(await win.inputValue('.mem-ta')), 'switching tabs mid-typing keeps everything you typed');
  ok(/Likes oats/.test(MEM()), '…and it is saved');
  await win.click('.mem-ta'); await win.keyboard.press('Control+End'); await win.keyboard.type('\n- No mushrooms');
  await win.evaluate(() => settingsDraw()); await win.waitForTimeout(400); // something redraws the tab
  ok(/No mushrooms/.test(await win.inputValue('.mem-ta')), 'a redraw never resets the editor');
  await win.click('.mem-ta'); await win.keyboard.press('Control+End'); await win.keyboard.type('\n- Coffee in the morning');
  await win.click('#settings-panel .sp-close'); await win.waitForTimeout(400);
  ok(/Coffee in the morning/.test(MEM()), 'closing Settings right after typing still saves it');
  // the AI remembers something while you're typing
  await win.evaluate(() => openMemoryEditor()); await win.waitForTimeout(700);
  await win.evaluate(() => document.querySelector('#ai-mode').click()); await win.waitForTimeout(100); // Auto
  await win.evaluate(() => { sendAI('I am vegetarian'); });
  await win.click('.mem-ta'); await win.keyboard.press('Control+End'); await win.keyboard.type('\n- Walks 10k steps', { delay: 60 });
  await win.waitForTimeout(1200);
  const both = await win.inputValue('.mem-ta');
  ok(/Walks 10k steps/.test(both) && /Coffee in the morning/.test(both), 'your typing survives the AI writing memory at the same time');
  await win.evaluate(() => document.activeElement.blur()); await win.waitForTimeout(400);
  const disk = MEM();
  ok(/Walks 10k steps/.test(disk) && /Vegetarian/.test(disk) && /Likes oats/.test(disk), 'file keeps both your lines and the AI\'s new fact');
  ok(/Vegetarian/.test(await win.inputValue('.mem-ta')), 'the AI\'s fact appears in the editor too');
  await win.screenshot({ path: SHOTS + '/r7-memory.png' });
  await win.click('#settings-panel .sp-close');

  /* ---------------- AI: look at and change keybinds ---------------- */
  const ask = async (t, wait = 900) => { await win.evaluate((x) => sendAI(x), t); await win.waitForTimeout(wait); };
  await ask('add eggs to monday');
  ok(!/Keyboard shortcuts/.test(prompts.at(-1)), 'shortcut list is NOT sent for ordinary requests (tokens)');
  await ask("what's the shortcut for compact mode?");
  ok(/Keyboard shortcuts/.test(prompts.at(-1)) && /win\.compact: Ctrl\+E — Compact widget/.test(prompts.at(-1)) && /global\.toggle: .*\(anywhere\)/.test(prompts.at(-1)), 'shortcut list is sent when you ask about keys');
  ok(/Ctrl\+E switches/.test(await win.textContent('#ai-panel')), 'answers the question');
  await ask('set compact to ctrl j');
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+J"]', 'AI changes a shortcut ("ctrl + j" → Ctrl+J)');
  ok(/Shortcut for “Compact widget \/ full view”: Ctrl \+ J/.test(await win.textContent('#ai-panel')), 'says what it changed');
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
  ok(JSON.stringify(saved.keybinds['win.compact']) === '["Ctrl+J"]', 'saved to settings');
  await win.evaluate(() => { hideAIPanel(); content.focus(); }); await win.waitForTimeout(100);
  await win.keyboard.press('Control+J'); await win.waitForTimeout(500);
  ok(await win.evaluate(() => document.body.classList.contains('compact')), 'the new key works right away');
  await win.keyboard.press('Control+J'); await win.waitForTimeout(500);
  ok(await win.evaluate(() => !document.body.classList.contains('compact')), '…both ways');
  await ask('also use alt y for go to today');
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('nav.today'))) === '["T","Alt+Y"]', 'adds a key by action name ("Go to today")');
  await ask('make week view ctrl t instead');
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('nav.week'))) === '["Ctrl+T"]' && !(await win.evaluate(() => bindingsOf('win.onTop'))).includes('Ctrl+T'), 'taking a key from another action moves it');
  ok(/Ctrl \+ T moved from “Keep on top on \/ off”/.test(await win.textContent('#ai-panel')), 'and says so');
  await win.click('#ai-panel .ex-actions .link-btn:has-text("Undo")'); await win.waitForTimeout(200);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('nav.week'))) === '["W"]' && JSON.stringify(await win.evaluate(() => bindingsOf('win.onTop'))) === '["Ctrl+T"]', 'Undo puts both shortcuts back');
  ok(/Eggs/.test(JSON.stringify(await win.evaluate(() => db.weeks))), '…without undoing the earlier planner change (eggs still there)');
  const undoBefore = await win.evaluate(() => undoStack.length);
  await ask('reset compact shortcut');
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E"]', 'reset to default');
  ok(await win.evaluate(() => undoStack.length) === undoBefore, 'shortcut changes don’t add empty undo steps');
  const before = prompts.length;
  await ask('bogus shortcut please', 1600);
  ok(prompts.length === before + 2 && /Keyboard shortcuts/.test(prompts.at(-1)), 'bad id → one repair retry, still with the shortcut list');
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.fullscreen'))) === '["F9"]', 'repair applied');
  // Review mode: nothing changes until Apply
  await win.evaluate(() => document.querySelector('#ai-mode').click()); await win.waitForTimeout(100);
  await ask('set compact to ctrl j');
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E"]', 'Review: not changed yet');
  await win.click('#ai-panel .ex-actions .pill-btn.accent'); await win.waitForTimeout(300);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+J"]', 'Review: changed after Apply');
  await win.screenshot({ path: SHOTS + '/r7-keybind-ai.png' });
  await win.evaluate(() => document.querySelector('#ai-mode').click());
  await win.evaluate(() => hideAIPanel());
  ok(win && (await win.evaluate(() => normalizeCombo('Control+Left'))) === 'Ctrl+ArrowLeft' && (await win.evaluate(() => normalizeCombo('?'))) === 'Shift+/' && (await win.evaluate(() => normalizeCombo('shift+f2'))) === 'Shift+F2' && (await win.evaluate(() => normalizeCombo('esc'))) === 'Escape', 'key names are normalized');

  /* ---------------- pop out into its own window, sync, dock ---------------- */
  await win.evaluate(() => content.focus());
  await win.keyboard.press('Control+,'); await win.waitForTimeout(250);
  await tab(win, 'Keys');
  const [sw] = await Promise.all([app.waitForEvent('window'), win.click('#settings-panel .sp-pop')]);
  sw.on('pageerror', (e) => errs.push('settings: ' + e.message));
  await sw.waitForSelector('#settings-panel .seg.tabs'); await sw.waitForTimeout(400);
  ok(/#settings\/keys/.test(sw.url()) && await sw.isVisible('#settings-panel') && await sw.isHidden('#shell'), 'pop-out button opens Settings in its own window');
  ok(await win.isHidden('#settings-panel'), 'and it leaves the app');
  ok((await sw.textContent('#settings-panel .seg.tabs button.on')) === 'Keys', 'same tab');
  const info = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ t: w.getTitle(), top: w.isAlwaysOnTop(), b: w.getBounds() })));
  ok(info.length === 2 && info.some((w) => /Settings/.test(w.t) && w.top), 'it is a real window that follows Keep on top: ' + JSON.stringify(info.map((w) => w.t)));
  await sw.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  await sw.screenshot({ path: SHOTS + '/r7-popout.png' });
  // change keys in the popped-out window → the app uses them
  await sw.evaluate(async () => { await assignCombo('nav.today', 'Alt+U'); });
  await win.waitForTimeout(300);
  ok((await win.evaluate(() => bindingsOf('nav.today'))).includes('Alt+U'), 'a shortcut changed in the Settings window works in the app');
  // AI changes keys in the app → the open Keys page refreshes
  await ask('reset compact shortcut');
  await sw.waitForTimeout(400);
  ok(JSON.stringify(await sw.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E"]', 'the Settings window sees the AI’s change');
  await win.evaluate(() => hideAIPanel());
  // drag / resize the window by its own edges
  const sb0 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /Settings/.test(w.getTitle())).getBounds());
  await sw.evaluate(() => api.setBounds({ x: window.screenX, y: window.screenY, width: window.outerWidth + 50, height: window.outerHeight - 40 }));
  await sw.waitForTimeout(300);
  const sb1 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /Settings/.test(w.getTitle())).getBounds());
  ok(sb1.width === sb0.width + 50 && sb1.height === sb0.height - 40, 'the Settings window resizes from its edges');
  ok(await win.evaluate(() => { const b = { x: window.screenX, y: window.screenY }; return b.x === 300; }), 'resizing it does not touch the app window');
  ok(await sw.evaluate(() => getComputedStyle(document.querySelector('.sp-head')).webkitAppRegion || getComputedStyle(document.querySelector('.sp-head')).getPropertyValue('app-region')) === 'drag', 'its header drags the window');
  // Ctrl+, in the app focuses the window instead of opening a second copy
  await win.evaluate(() => content.focus()); await win.keyboard.press('Control+,'); await win.waitForTimeout(300);
  ok(await win.isHidden('#settings-panel') && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 2, 'Ctrl+, brings the Settings window forward (no duplicate)');
  // memory typed in the window is saved
  await tab(sw, 'AI');
  await sw.evaluate(() => { aiMemoryOpen = true; settingsDraw(); }); await sw.waitForTimeout(600);
  ok(await sw.$eval('.mem-ta', (t) => getComputedStyle(t).color) === 'rgb(255, 255, 255)', 'white memory text in the window too');
  await sw.click('.mem-ta'); await sw.keyboard.press('Control+End'); await sw.keyboard.type('\n- Prefers morning workouts');
  // dock it back
  const closed = new Promise((r) => sw.on('close', r));
  await sw.click('#settings-panel .sp-dock'); await closed; await win.waitForTimeout(500);
  ok(await win.isVisible('#settings-panel') && (await win.textContent('#settings-panel .seg.tabs button.on')) === 'AI', 'Dock puts it back in the app on the same tab');
  ok(/Prefers morning workouts/.test(MEM()), 'memory typed in the window was saved before it closed');
  ok((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, 'window gone');

  // drag the header out of the app → it becomes its own window
  const h2 = await win.$eval('#settings-panel .sp-head', (e) => { const r = e.getBoundingClientRect(); return { x: r.left + 80, y: r.top + 16 }; });
  const px0 = (await rect()).x;
  await win.mouse.move(h2.x, h2.y); await win.mouse.down();
  for (let i = 1; i <= 6; i++) await win.mouse.move(h2.x - i * Math.ceil((px0 + 10) / 6), h2.y);
  ok((await rect()).x === 6 && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, 'pulled a little past the edge, it rests against it (never cut off)');
  const wp = app.waitForEvent('window');
  await win.mouse.move(-60, h2.y);
  const sw2 = await wp;
  await win.mouse.move(-120, h2.y + 20); await win.waitForTimeout(200);
  await win.mouse.move(-140, h2.y + 30); await win.waitForTimeout(200);
  await win.mouse.up(); await win.waitForTimeout(600);
  ok(await win.isHidden('#settings-panel'), 'dragging the header outside the app pops it out');
  await sw2.waitForSelector('#settings-panel .seg.tabs');
  ok((await sw2.textContent('#settings-panel .seg.tabs button.on')) === 'AI', 'popped-out window opens on the same tab');
  const sb2 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /Settings/.test(w.getTitle())).getBounds());
  console.log('     dragged-out window bounds:', JSON.stringify(sb2));
  ok(sb2.x < 300 && sb2.x >= 0, 'it followed the mouse out of the app, and was pulled back fully on screen');
  // × on the window closes it; app keeps running
  const closed2 = new Promise((r) => sw2.on('close', r));
  await sw2.click('#settings-panel .sp-close'); await closed2; await win.waitForTimeout(300);
  ok((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1 && await win.isVisible('#content'), '× closes the Settings window; the app stays');
  const wp3 = app.waitForEvent('window', { timeout: 5000 }).catch(() => null);
  await win.evaluate(() => content.focus()); await win.keyboard.press('Control+,');
  const sw3 = await wp3;
  ok(sw3 && await win.isHidden('#settings-panel'), 'after closing the window, Settings reopens as a window (it remembers)');
  if (sw3) { await sw3.waitForSelector('#settings-panel .sp-dock'); const c3 = new Promise((r) => sw3.on('close', r)); await sw3.click('#settings-panel .sp-dock'); await c3; await win.waitForTimeout(400); }
  ok(await win.isVisible('#settings-panel'), 'Dock → back in the app');

  // the case from the bug report: saved spot is mostly outside the app → opens as its own window, fully visible
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  await win.evaluate(() => { localStorage.setItem('wp-settings-geom', JSON.stringify({ x: -420, y: 60, w: 640, h: 700 })); localStorage.setItem('wp-settings-where', 'app'); content.focus(); });
  const wp4 = app.waitForEvent('window');
  await win.keyboard.press('Control+,');
  const sw4 = await wp4; await sw4.waitForSelector('#settings-panel .seg.tabs'); await sw4.waitForTimeout(300);
  const b4 = await app.evaluate(({ BrowserWindow, screen }) => { const w = BrowserWindow.getAllWindows().find((x) => /Settings/.test(x.getTitle())); const b = w.getBounds(); return { b, wa: screen.getDisplayMatching(b).workArea }; });
  ok(await win.isHidden('#settings-panel') && b4.b.x >= b4.wa.x && b4.b.y >= b4.wa.y && b4.b.x + b4.b.width <= b4.wa.x + b4.wa.width && b4.b.y + b4.b.height <= b4.wa.y + b4.wa.height,
    'a spot that would be cut off opens as its own window, fully on screen: ' + JSON.stringify(b4.b));
  ok(b4.b.x < 300, '…on the side where you left it');
  const c4 = new Promise((r) => sw4.on('close', r)); await sw4.click('#settings-panel .sp-dock'); await c4; await win.waitForTimeout(400);
  const r6 = await rect();
  ok(await win.isVisible('#settings-panel') && r6.x >= 0 && r6.x + r6.w <= 720, 'Dock brings it back fully inside the app: ' + JSON.stringify(r6));
  // the app turns into the compact widget while Settings is open → no room → its own window
  const wp5 = app.waitForEvent('window');
  await win.evaluate(() => api.cmd('compact', true));
  const sw5 = await wp5; await sw5.waitForSelector('#settings-panel .seg.tabs'); await win.waitForTimeout(400);
  ok(await win.isHidden('#settings-panel') && await win.evaluate(() => document.body.classList.contains('compact')), 'compact widget + Settings open → Settings moves to its own window instead of being cut off');
  await win.screenshot({ path: SHOTS + '/r8-compact-main.png' });
  await sw5.screenshot({ path: SHOTS + '/r8-compact-settings.png' });
  await win.evaluate(() => api.cmd('compact', false)); await win.waitForTimeout(400);
  const c5 = new Promise((r) => sw5.on('close', r)); await sw5.click('#settings-panel .sp-close'); await c5;

  // the planner data was never written by the Settings window
  const plan = JSON.parse(fs.readFileSync(path.join(DATA, 'planner.json'), 'utf8'));
  ok(plan && plan.weeks && Object.keys(plan.weeks).length > 0, 'planner data intact');
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
