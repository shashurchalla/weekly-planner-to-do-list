const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e4-'));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ settingsVersion: 3, tutorialDone: true, aiTourDone: true })); // (no first-run tutorial in tests)
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
let aborted = 0;
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'mock-model' }] })); }
    const j = JSON.parse(body || '{}');
    const user = (j.messages || []).filter((m) => m.role === 'user').pop()?.content || '';
    const slow = /slow/.test(user) ? 6000 : 1600;
    let done = false;
    req.socket.on('close', () => { if (!done) aborted++; });
    setTimeout(() => {
      done = true;
      res.writeHead(200, { 'content-type': 'application/json' });
      const out = /chicken/.test(user) ? { reply: 'Added 1 chicken breast to Meals on Sun, Mon, Wed, Thu and Fri — Tuesday and Saturday left as they are.', ops: [{ add: '1 chicken breast', to: 'Meals', days: 'all except tue,sat' }] }
        : /water/.test(user) ? { reply: 'Added a water goal to every day.', ops: [{ add: 'Drink 2 L water', to: 'Hydration', days: 'all' }] }
        : { reply: 'Okay.', ops: [] };
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }));
    }, user === 'ping' ? 10 : slow);
  });
});
srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('.week-row'); await win.waitForTimeout(600);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 40, width: 640, height: 820 }));
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  await win.evaluate(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);
  await win.waitForTimeout(300);
  ok((await win.textContent('#ai-mode')) === 'Review', 'mode switch in the bar shows "Review"');

  // ----- auto-growing input -----
  const geo = () => win.evaluate(() => ({ h: document.querySelector('#ai-input').getBoundingClientRect().height, top: document.querySelector('#content').getBoundingClientRect().top, ov: getComputedStyle(document.querySelector('#ai-input')).overflowY }));
  await win.click('#ai-input');
  const g1 = await geo();
  await win.keyboard.type('line one'); await win.keyboard.press('Shift+Enter'); await win.keyboard.type('line two'); await win.keyboard.press('Shift+Enter'); await win.keyboard.type('line three');
  await win.waitForTimeout(250);
  const g3 = await geo();
  ok(g3.h > g1.h + 30 && g3.top > g1.top + 30, `box grows and pushes the content down (${g1.h}→${g3.h}px, content ${g1.top}→${g3.top})`);
  await win.screenshot({ path: SHOTS + '/qol-1-grow.png' });
  for (let i = 0; i < 12; i++) { await win.keyboard.press('Shift+Enter'); await win.keyboard.type('more text ' + i); }
  await win.waitForTimeout(250);
  const g15 = await geo();
  ok(g15.h <= 170 && g15.ov === 'auto', `stops growing at ${g15.h}px, then scrolls`);
  const caretVisible = await win.evaluate(() => { const t = document.querySelector('#ai-input'); return t.scrollTop > 0 && t.scrollTop + t.clientHeight >= t.scrollHeight - 2; });
  ok(caretVisible, 'text scrolls up to keep the newest line in view');
  await win.evaluate(() => { aiInput.value = ''; autosize(aiInput); });
  await win.waitForTimeout(200);
  ok((await geo()).h <= g1.h + 1, 'shrinks back when cleared');

  // ----- spinner, then type-out -----
  await win.fill('#ai-input', 'add 1 chicken breast to every day but tuesday and saturday');
  await win.keyboard.press('Enter');
  await win.waitForTimeout(500);
  const t1 = await win.$eval('.cc-glyph', (g) => getComputedStyle(g).transform); await win.waitForTimeout(300); const t2 = await win.$eval('.cc-glyph', (g) => getComputedStyle(g).transform);
  ok(await win.isVisible('.cc-spin') && t1 !== t2, 'spinner animates');
  ok(/…$/.test(await win.textContent('.cc-text')) && /Esc to cancel/.test(await win.textContent('.cc-meta')), 'shows a verb + elapsed time');
  await win.screenshot({ path: SHOTS + '/qol-2-thinking.png' });
  await win.waitForSelector('.ex-a', { timeout: 5000 });
  await win.waitForTimeout(150);
  const partial = await win.evaluate(() => { const a = document.querySelector('.ex-a'); return { typing: a.classList.contains('typing'), len: a.textContent.length }; });
  ok(partial.typing && partial.len < 90, `reply types out (${partial.len} chars so far)`);
  ok(await win.evaluate(() => document.querySelector('.ex-rest').classList.contains('waiting')), 'changes wait until the message finishes typing');
  await win.screenshot({ path: SHOTS + '/qol-3-typing.png' });
  await win.waitForTimeout(1600);
  ok(await win.evaluate(() => !document.querySelector('.ex-a').classList.contains('typing') && document.querySelector('.ex-rest').classList.contains('reveal')), 'then the change list slides in');
  await win.screenshot({ path: SHOTS + '/qol-4-done.png' });
  await win.click('.ex-actions .pill-btn.accent'); await win.waitForTimeout(300);

  // ----- only the current exchange is shown -----
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  ok(!(await win.isVisible('#ai-panel')), 'Esc closes the panel');
  await win.click('#ai-input'); await win.waitForTimeout(200);
  ok(!(await win.isVisible('#ai-panel')), 'finished conversation does not reappear when you click the box');

  // ----- Auto mode -----
  await win.click('#ai-mode'); await win.waitForTimeout(300);
  ok((await win.textContent('#ai-mode')) === 'Auto' && await win.evaluate(() => settings.aiConfirm === false), 'switch to Auto from the bar');
  await win.fill('#ai-input', 'add a water goal'); await win.keyboard.press('Enter');
  await win.waitForTimeout(3600);
  ok(await win.$$eval('#ai-panel .ex', (e) => e.length) === 1, 'panel shows only the current request');
  ok(/Applied/.test(await win.textContent('#ai-panel .ex-state')), 'Auto applies without asking');
  ok(await win.evaluate(() => curWeek().days.every((d) => findChild(d, 'Hydration', false))), 'change really applied');
  await win.screenshot({ path: SHOTS + '/qol-5-auto.png' });

  // ----- cancel -----
  await win.fill('#ai-input', 'slow request please'); await win.keyboard.press('Enter');
  await win.waitForTimeout(800);
  await win.keyboard.press('Escape'); await win.waitForTimeout(500);
  ok(/Cancelled/.test(await win.textContent('#ai-panel .ex')), 'Esc while thinking cancels');
  ok(aborted >= 1, 'the network request was actually aborted');
  ok(!(await win.evaluate(() => aiBusy)), 'ready for the next question');

  // ----- history only in Settings → AI -----
  await win.evaluate(() => settingsModal('ai')); await win.waitForTimeout(600);
  const sum = await win.textContent('.disc.history > .disc-sum');
  ok(/AI chat history \(3\)/.test(sum), 'Settings → AI has "AI chat history" with all 3 requests: ' + sum);
  await win.click('.disc.history > .disc-sum'); await win.waitForTimeout(500);
  const tags = await win.$$eval('.hist-item .tag', (t) => t.map((x) => x.textContent));
  ok(tags.join() === 'cancelled,applied,applied', 'history newest first with outcomes: ' + tags.join());
  await win.evaluate(() => document.querySelector('.disc.history').scrollIntoView());
  await win.screenshot({ path: SHOTS + '/qol-6-history.png' });
  await win.keyboard.press('Escape'); await win.waitForTimeout(200);
  ok(fs.existsSync(path.join(DATA, 'chat-history.json')), 'history saved to this PC');

  // ----- compact dialog -----
  await win.evaluate(() => api.cmd('compact')); await win.waitForTimeout(500);
  await win.keyboard.press('Control+k'); await win.waitForTimeout(300);
  ok(await win.isVisible('.modal.ai .ai-mode') && (await win.$$eval('.modal.ai .ex', (e) => e.length)) === 1, 'compact Ask AI: mode switch + only the current request');
  await win.screenshot({ path: SHOTS + '/qol-7-compact.png' });

  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close();
  srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
