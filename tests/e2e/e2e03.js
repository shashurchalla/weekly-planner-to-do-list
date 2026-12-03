const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e3-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const seed = JSON.parse(fs.readFileSync(require('path').join(__dirname, 'seed.json'), 'utf8'));
fs.writeFileSync(path.join(DATA, 'planner.json'), JSON.stringify(seed));
const calls = [];
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
    const j = JSON.parse(body || '{}');
    calls.push(j);
    const user = (j.messages || []).filter((m) => m.role === 'user').pop()?.content || '';
    let out;
    if (user === 'ping') out = { reply: 'ok', ops: [] };
    else if (/chicken/.test(user)) out = { reply: 'Added chicken breast to Meals on 5 days.', ops: [{ add: '1 chicken breast', to: 'Meals', days: 'all except tue,sat' }] };
    else if (/^Those commands changed nothing/.test(user)) out = { reply: 'Fixed: added pizza to Monday.', ops: [{ add: 'Pizza', to: 'Meals', days: 'mon' }] };
    else if (/pizza/.test(user)) out = { reply: 'Done.', ops: [{ remove: 'Meals/Pizza', days: 'mon' }] };
    else if (/thursday/.test(user)) out = { reply: 'Here is Thursday.', ops: [{ show: 'thu' }] };
    else out = { reply: 'Not sure what to change.', ops: [] };
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
  });
});
srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('.week-row'); await win.waitForTimeout(700);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 40, width: 640, height: 820 }));
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  await win.waitForTimeout(300);

  ok(!(await win.isVisible('#ai-bar')), 'no chat bar before an AI is connected');
  // connect via the API the settings tab uses
  await win.evaluate(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);
  await win.waitForTimeout(300);
  ok(await win.isVisible('#ai-bar'), 'chat bar appears under the title once connected');
  const order = await win.evaluate(() => { const h = document.querySelector('#head').getBoundingClientRect(), b = document.querySelector('#ai-bar').getBoundingClientRect(), c = document.querySelector('#content').getBoundingClientRect(); return h.bottom <= b.top + 1 && b.bottom <= c.top + 1; });
  ok(order, 'bar sits between the title and the content');
  await win.screenshot({ path: SHOTS + '/chat-0-week.png' });

  // the user's example, typed into the bar
  await win.keyboard.press('Slash'); await win.waitForTimeout(100);
  ok(await win.evaluate(() => document.activeElement.id === 'ai-input'), '/ focuses the chat bar');
  await win.keyboard.type('add 1 chicken breast to every day but tuesday and saturday');
  await win.keyboard.press('Enter'); await win.waitForTimeout(1200);
  const prev = await win.$$eval('.ai-panel .ex-changes li', (l) => l.map((x) => x.textContent));
  ok(prev[0] === 'Add “1 chicken breast” to Meals on Sun, Mon, Wed, Thu, Fri', 'preview: ' + prev.join(' | '));
  const sys = calls.at(-1).messages[0].content;
  const td = new Date(); const tag = `${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][td.getDay()]} ${String(td.getMonth()+1).padStart(2,'0')}/${String(td.getDate()).padStart(2,'0')} (today)`;
  ok(sys.includes(tag) && !/"children"/.test(sys), 'AI got a compact text outline (no JSON tree)');
  console.log('      system prompt ≈', Math.round(sys.length / 4), 'tokens');
  await win.screenshot({ path: SHOTS + '/chat-1-preview.png' });
  await win.click('.ai-panel .ex-actions .pill-btn.accent'); await win.waitForTimeout(400);
  const meals = await win.evaluate(() => curWeek().days.map((d) => (findChild(d, 'Meals', false)?.children.some((c) => c.title === '1 chicken breast') ? 1 : 0)).join(''));
  ok(meals === '1101110', 'applied to Sun Mon Wed Thu Fri only: ' + meals);
  ok(/Applied/.test(await win.textContent('.ai-panel .ex-state')), 'shows Applied + Undo');
  await win.screenshot({ path: SHOTS + '/chat-2-applied.png' });

  // self-repair: first answer does nothing → app asks once more
  const n0 = calls.length;
  await win.fill('#ai-input', 'remove pizza on monday'); await win.keyboard.press('Enter'); await win.waitForTimeout(1500);
  ok(calls.length === n0 + 2, 'a no-op answer triggers one automatic retry');
  ok(/Fixed/.test(await win.textContent('.ai-panel .ex:last-of-type .ex-a')), 'retry answer used');
  await win.click('.ai-panel .ex:last-of-type .ex-actions .pill-btn:has-text("Discard")'); await win.waitForTimeout(200);

  // navigation command
  await win.fill('#ai-input', 'show me thursday'); await win.keyboard.press('Enter'); await win.waitForTimeout(1200);
  ok(await win.evaluate(() => nav.path.length === 1 && curWeek().days.indexOf(resolve().nodes[0]) === 4), '"show me thursday" opens Thursday');

  // back to week button (top-left)
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  await win.evaluate(() => { const d = curWeek().days[0]; open(d.children[0].id); });
  await win.waitForTimeout(300);
  ok(await win.isVisible('.tb-back'), 'back button shown top-left in a sub view');
  const bb = await win.$eval('.tb-back', (b) => b.getBoundingClientRect().toJSON());
  ok(bb.left < 60 && bb.top < 40, 'it is in the top-left corner');
  await win.screenshot({ path: SHOTS + '/chat-3-back.png' });
  ok((await win.textContent('.tb-back')).trim() === 'Back', 'it says “Back”');
  const depth = await win.evaluate(() => nav.path.length);
  await win.click('.tb-back'); await win.waitForTimeout(300);
  ok(await win.evaluate((d) => nav.path.length === d - 1, depth), 'Back goes up one level (not straight to the week)');
  while (await win.evaluate(() => nav.path.length > 0)) { await win.click('.tb-back'); await win.waitForTimeout(250); }
  ok(!(await win.isVisible('.tb-back')), 'no back button on the week view');

  // compact hides the bar, Ctrl+K uses the dialog
  await win.evaluate(() => api.cmd('compact')); await win.waitForTimeout(500);
  ok(!(await win.isVisible('#ai-bar')), 'compact widget hides the bar');
  await win.keyboard.press('Control+k'); await win.waitForTimeout(300);
  ok(await win.isVisible('.modal.ai .ai-thread'), 'Ctrl+K in compact opens Ask AI with the same conversation');
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  await win.evaluate(() => api.cmd('compact')); await win.waitForTimeout(500);

  // themes
  for (const g of ['clear', 'solid']) {
    await win.evaluate((g) => api.setSettings({ glass: g }), g); await win.waitForTimeout(300);
    await win.click('#ai-input'); await win.waitForTimeout(200);
    await win.screenshot({ path: SHOTS + `/chat-theme-${g}.png` });
    await win.keyboard.press('Escape');
  }
  // auto-apply setting
  await win.evaluate(() => { settings.aiConfirm = false; });
  await win.fill('#ai-input', 'chicken again please'); await win.keyboard.press('Enter'); await win.waitForTimeout(1200);
  ok(/Applied/.test(await win.textContent('.ai-panel .ex:last-of-type .ex-state').catch(() => '')) || /already/.test(await win.textContent('.ai-panel .ex:last-of-type').catch(() => '')), 'with confirmation off, nothing to approve');

  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();
  srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
