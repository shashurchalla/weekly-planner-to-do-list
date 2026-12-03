// 1.6.5: Week button lower; shortcuts = press keys, then wait (0–10 s), tip with "don't show again"; AI panel closes even with the cursor resting on it
const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e9-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
const SET = () => JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
    const out = { reply: 'Added eggs to Monday.', ops: [{ add: 'Eggs', to: 'Meals', days: 'mon' }] };
    setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] })), 120);
  });
});
srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 40, width: 640, height: 860 }));
  await win.waitForTimeout(300);
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });

  /* ---- Week button: a bit lower, still lined up with the window buttons ---- */
  await win.keyboard.press('ArrowDown'); await win.keyboard.press('Shift+ArrowRight'); await win.waitForTimeout(400); // into a day
  const g = await win.evaluate(() => { const b = document.querySelector('.tb-back'); const c = document.querySelector('#btn-close'); if (!b || b.offsetParent === null) return null; const r = b.getBoundingClientRect(), q = c.getBoundingClientRect(); return { top: Math.round(r.top), mid: Math.round(r.top + r.height / 2), cmid: Math.round(q.top + q.height / 2) }; });
  ok(g && g.top >= 11 && Math.abs(g.mid - g.cmid) <= 1, 'Week button moved down (top ' + (g && g.top) + 'px, was 6) and still lines up with the window buttons');
  await win.screenshot({ path: SHOTS + '/r10-week-button.png', clip: { x: 0, y: 0, width: 640, height: 150 } });
  await win.evaluate(() => { goWeek(); content.focus(); });

  /* ---- shortcuts: press, then wait ---- */
  await win.evaluate(() => settingsModal('keys')); await win.waitForTimeout(400); // Settings → Keys
  ok(await win.isVisible('.kr-delay') && (await win.textContent('.kr-delay .val')) === '5 s', 'Keys page has the wait slider, default 5 s');
  await win.fill('.keys-top .text-in', 'compact'); await win.waitForTimeout(200);
  const chip0 = '.kb-row[data-id="win.compact"] .chip >> nth=0';
  await win.click(chip0); await win.waitForTimeout(150);
  ok(await win.isVisible('.kb-tip') && /wait 5 seconds and it saves by itself/.test(await win.textContent('.kb-tip')), 'a tip pops up explaining it');
  await win.keyboard.press('Control+j'); await win.waitForTimeout(200);
  ok((await win.textContent('.kb-row[data-id="win.compact"] .chip.rec')) === 'Ctrl + J' && /Saving Ctrl \+ J in 5 s/.test(await win.textContent('.kb-tip-status')), 'shows the keys and the countdown');
  await win.screenshot({ path: SHOTS + '/r10-recording.png' });
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E"]', 'not saved yet');
  await win.waitForTimeout(1800);
  await win.keyboard.press('Control+k'); await win.waitForTimeout(200); // changed my mind → restarts the wait
  ok((await win.textContent('.kb-row[data-id="win.compact"] .chip.rec')) === 'Ctrl + K', 'pressing other keys replaces them');
  await win.waitForTimeout(4200);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E"]', 'the wait restarted (still not saved 4.4 s later)');
  await win.waitForTimeout(1000);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+K"]', 'saved by itself after 5 s of no new keys');
  ok(await win.isHidden('.kb-tip') && /Ctrl \+ K/.test(await win.textContent('.kb-note')), 'tip goes away; a note at the bottom says what changed');
  ok(await win.evaluate(() => document.querySelector('.kb-row[data-id="win.compact"]').classList.contains('flash')), 'the row flashes');
  ok(JSON.stringify(SET().keybinds['win.compact']) === '["Ctrl+K"]', 'saved to settings');
  // click the key again = save now
  await win.click(chip0); await win.keyboard.press('Control+e'); await win.waitForTimeout(150);
  await win.click('.kb-row[data-id="win.compact"] .chip.rec'); await win.waitForTimeout(400);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E"]' && await win.isHidden('.chip.rec'), 'clicking the key saves right away (and doesn’t start recording again)');
  // Save now button in the tip
  await win.click('.kb-row[data-id="win.compact"] .chip.add'); await win.keyboard.press('Alt+c'); await win.waitForTimeout(150);
  await win.click('.kb-tip .pill-btn:has-text("Save now")'); await win.waitForTimeout(300);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E","Alt+C"]', '“Save now” in the tip works');
  // Esc cancels
  await win.click('.kb-row[data-id="win.compact"] .chip.add'); await win.keyboard.press('Alt+v'); await win.waitForTimeout(150);
  await win.keyboard.press('Escape'); await win.waitForTimeout(5300);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E","Alt+C"]' && await win.isVisible('#settings-panel'), 'Esc cancels (and doesn’t close Settings)');
  // modifiers only, then let go → nothing
  await win.click('.kb-row[data-id="win.compact"] .chip.add');
  await win.keyboard.down('Control'); await win.waitForTimeout(100);
  ok((await win.textContent('.chip.rec')) === 'Ctrl + …', 'holding a modifier shows it');
  await win.keyboard.up('Control'); await win.waitForTimeout(100);
  ok((await win.textContent('.chip.rec')) === 'Press keys…', 'letting go resets');
  await win.keyboard.press('Escape');
  // shorter wait via the slider
  await win.focus('.kr-delay .sl-track'); for (let i = 0; i < 3; i++) await win.keyboard.press('ArrowLeft'); await win.waitForTimeout(300);
  ok((await win.textContent('.kr-delay .val')) === '2 s' && SET().keyRecordDelay === 2, 'wait slider → 2 s (saved)');
  await win.click('.kb-row[data-id="win.compact"] .chip >> nth=1'); await win.keyboard.press('Alt+x'); await win.waitForTimeout(1500);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E","Alt+C"]', '2 s: not yet at 1.5 s');
  await win.waitForTimeout(800);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E","Alt+X"]', '2 s: saved at 2.3 s');
  await win.focus('.kr-delay .sl-track'); await win.keyboard.press('Home'); await win.waitForTimeout(200);
  ok((await win.textContent('.kr-delay .val')) === 'Off', 'slider all the way left = Off');
  await win.click('.kb-row[data-id="win.compact"] .chip >> nth=1'); await win.keyboard.press('Alt+z'); await win.waitForTimeout(200);
  ok(JSON.stringify(await win.evaluate(() => bindingsOf('win.compact'))) === '["Ctrl+E","Alt+Z"]', 'Off: saves right away');
  await win.focus('.kr-delay .sl-track'); await win.keyboard.press('End'); await win.waitForTimeout(500); console.log('     ', await win.textContent('.kr-delay .val'), SET().keyRecordDelay);
  ok((await win.textContent('.kr-delay .val')) === '10 s' && SET().keyRecordDelay === 10, 'up to 10 s');
  await win.focus('.kr-delay .sl-track'); for (let i = 0; i < 5; i++) await win.keyboard.press('ArrowLeft'); await win.waitForTimeout(200);
  // don't show the tip again
  await win.click('.kb-row[data-id="win.compact"] .chip >> nth=1'); await win.waitForTimeout(150);
  ok(/wait 5 seconds/.test(await win.textContent('.kb-tip')), 'tip follows the wait setting');
  await win.click('.kb-tip .link-btn:has-text("Don’t show this again")'); await win.waitForTimeout(300);
  ok(await win.isHidden('.kb-tip') && await win.isVisible('.chip.rec'), '“Don’t show this again” hides the tip, recording continues');
  await win.keyboard.press('Escape');
  ok(SET().keyRecordTip === false && !(await win.evaluate(() => document.querySelector('.keys-opts .toggle').classList.contains('on'))), 'remembered, and the Keys page switch turned off');
  await win.click('.kb-row[data-id="win.compact"] .chip >> nth=1'); await win.waitForTimeout(150);
  ok(await win.isHidden('.kb-tip'), 'no tip next time');
  await win.keyboard.press('Escape');
  await win.click('.keys-opts .toggle'); await win.waitForTimeout(200);
  await win.click('.kb-row[data-id="win.compact"] .chip >> nth=1'); await win.waitForTimeout(150);
  ok(await win.isVisible('.kb-tip'), 'switch it back on in Settings → Keys');
  await win.keyboard.press('Escape');
  // tip never covers the key being set
  await win.fill('.keys-top .text-in', ''); await win.waitForTimeout(200);
  await win.evaluate(() => { const tb = document.querySelector('#settings-panel .tab-body'); tb.scrollTop = tb.scrollHeight; });
  const lastAdd = await win.$$('.kb-row .chip.add'); await lastAdd[lastAdd.length - 1].click(); await win.waitForTimeout(150);
  const cover = await win.evaluate(() => { const t = document.querySelector('.kb-tip').getBoundingClientRect(); const c = document.querySelector('.chip.rec').getBoundingClientRect(); return !(c.bottom < t.top || c.top > t.bottom); });
  ok(!cover, 'the tip sits away from the key you’re setting');
  await win.screenshot({ path: SHOTS + '/r10-tip-top.png' });
  await win.keyboard.press('Escape'); await win.keyboard.press('Escape'); await win.waitForTimeout(200);

  /* ---- AI panel closes even if the cursor rests on it ---- */
  await win.evaluate(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);
  await win.evaluate(() => document.querySelector('#ai-mode').click()); // Auto
  await win.click('#ai-input'); await win.keyboard.type('add eggs to monday'); await win.keyboard.press('Enter');
  await win.waitForTimeout(700);
  ok(await win.isVisible('#ai-panel'), 'answer shows');
  const pr = await win.$eval('#ai-panel', (p) => { const r = p.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await win.mouse.move(pr.x, pr.y); await win.mouse.move(pr.x + 2, pr.y + 1); // cursor ends up resting on it
  await win.waitForTimeout(6500);
  ok(await win.isHidden('#ai-panel'), 'closes by itself even with the mouse resting on it (was stuck open)');
  // moving the mouse over it keeps it open while you read
  await win.click('#ai-input'); await win.keyboard.type('add eggs to monday'); await win.keyboard.press('Enter');
  await win.waitForTimeout(700);
  const pr2 = await win.$eval('#ai-panel', (p) => { const r = p.getBoundingClientRect(); return { x: r.left + 40, y: r.top + 20 }; });
  for (let i = 0; i < 18; i++) { await win.mouse.move(pr2.x + (i % 2) * 30, pr2.y + (i % 3) * 6); await win.waitForTimeout(400); }
  ok(await win.isVisible('#ai-panel'), 'stays open while you move the mouse over it (7 s)');
  await win.waitForTimeout(2800);
  ok(await win.isHidden('#ai-panel'), 'then closes once you stop');
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
