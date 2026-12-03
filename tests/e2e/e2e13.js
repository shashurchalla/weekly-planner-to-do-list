// 1.8.1: short window → the whole page scrolls; the AI bar sticks to the top (only if an AI is connected)
const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e13-'));
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ tutorialDone: true, aiTourDone: true, settingsVersion: 3, startupAsked: true, animations: false, aiDock: false })); // (1.8.2: docking off → the sticky bar this test is about)
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => b += d); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'm' }] })); res.end(JSON.stringify({ choices: [{ message: { content: '{"reply":"ok","ops":[]}' } }] })); }); });
srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  const J = (f, a) => win.evaluate(f, a);
  const size = async (w, h) => { await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 30, width: w, height: h }), [w, h]); await win.waitForTimeout(500); };
  const rect = (sel) => win.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) }; });
  await J(() => { nav.weekKey = '2026-11-29'; nav.path = [curWeek().days[0].id]; render(); });

  // big window: as before — header stays, only the plan scrolls
  await size(720, 900);
  ok(!(await J(() => document.body.classList.contains('page-scroll'))), 'normal size: header stays put, only the plan scrolls (as before)');

  // small window without AI: the header scrolls away too
  await size(420, 330);
  ok(await J(() => document.body.classList.contains('page-scroll')), 'short window → the whole page scrolls');
  await J(() => { pageEl.scrollTop = pageEl.scrollHeight; }); await win.waitForTimeout(200);
  const last = await rect('.view .add-cat, .view .view-foot');
  const pg = await rect('#page');
  ok(last.bottom <= pg.bottom + 1 && (await rect('#head')).bottom < pg.top, 'scrolled to the bottom: the last row is reachable, the header has scrolled away');
  ok(await win.isHidden('#ai-bar'), 'no AI connected → no AI bar at all');
  await win.screenshot({ path: SHOTS + '/r14-noai.png' });

  // connect an AI: the bar shows and sticks to the top once you scroll
  await J(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);
  await J(() => { pageEl.scrollTop = 0; autoFit(); }); await win.waitForTimeout(300);
  ok(await win.isVisible('#ai-bar') && await J(() => document.body.classList.contains('page-scroll')), 'with an AI: the bar shows, page still scrolls');
  const bar0 = await rect('#ai-bar');
  const band = () => J(() => Number(getComputedStyle(aiBarEl, '::before').opacity));
  ok(!(await J(() => document.body.classList.contains('ai-stuck'))) && (await band()) === 0, 'before scrolling: no box behind the AI bar (looks like the normal layout)');
  await win.screenshot({ path: SHOTS + '/r14-top.png' });
  await win.mouse.move(200, 280); await win.mouse.wheel(0, 260); await win.waitForTimeout(400);
  const bar1 = await rect('#ai-bar'), pg1 = await rect('#page');
  ok(bar1.top === pg1.top + 6 && bar0.top > pg1.top, `scrolling: the AI bar moves up to the top and sticks there (was ${bar0.top}, now ${bar1.top})`);
  await win.waitForTimeout(300);
  ok(await J(() => document.body.classList.contains('ai-stuck')) && (await band()) > 0.99, 'once it’s stuck with the plan under it, it gets its frosted backing');
  ok((await rect('#head')).bottom <= pg1.top + 2, 'the header (Weekly Plan / day / date / arrows) scrolled away');
  await win.mouse.wheel(0, 2000); await win.waitForTimeout(400);
  const bar2 = await rect('#ai-bar');
  const lastRow = await rect('.view .add-cat');
  ok(bar2.top === pg1.top + 6 && lastRow.bottom <= pg1.bottom + 1 && lastRow.top >= bar2.bottom - 2, 'keep scrolling: the bar stays, everything below can be reached');
  await win.screenshot({ path: SHOTS + '/r14-scrolled.png' });
  await win.mouse.wheel(0, -3000); await win.waitForTimeout(400);
  ok(!(await J(() => document.body.classList.contains('ai-stuck'))) && (await band()) === 0, 'scrolled back to the top: the backing is gone again');
  await win.mouse.wheel(0, 3000); await win.waitForTimeout(400);
  // keyboard: a selected row is never hidden under the sticky bar
  await J(() => { content.focus(); document.body.classList.add('kb'); });
  for (let i = 0; i < 3; i++) await win.keyboard.press('ArrowDown');
  await J(() => { pageEl.scrollTop = pageEl.scrollHeight; }); await win.waitForTimeout(150);
  for (let i = 0; i < 12; i++) await win.keyboard.press('ArrowUp');
  await win.waitForTimeout(250);
  const sel = await rect('.row.sel');
  ok(sel.top >= bar2.bottom - 1, 'arrow keys: the selected row scrolls into view below the AI bar');
  // adding an item at the bottom: the new text box is on screen, not hidden
  for (let i = 0; i < 20; i++) await win.keyboard.press('ArrowDown');
  await J(() => { pageEl.scrollTop = 0; content.focus(); document.body.classList.add('kb'); });
  await win.keyboard.press('n'); await win.waitForTimeout(250);
  const ed = await rect('.edit');
  const pgR = await rect('#page');
  ok(ed && ed.top >= bar2.bottom - 1 && ed.bottom <= pgR.bottom + 1, `adding a new item: its text box is visible (${ed && ed.top}–${ed && ed.bottom} in ${bar2.bottom}–${pgR.bottom})`);
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  // the AI bar still works while stuck
  await win.click('#ai-input'); await win.keyboard.type('hello');
  ok((await win.inputValue('#ai-input')) === 'hello', 'you can type in the stuck AI bar');
  await J(() => { aiInput.value = ''; content.focus(); });
  // the title bar (window buttons, Back) never scrolls
  const tb = await rect('.titlebar');
  ok(tb.top === 0, 'the title bar (Back, menu, settings, window buttons) stays');
  // back to a big window: normal again
  await size(720, 900);
  ok(!(await J(() => document.body.classList.contains('page-scroll'))) && (await rect('#head')).top > 0, 'bigger again → back to normal (header fixed)');
  // week view in a small window
  await size(420, 330);
  await J(() => goWeek()); await win.waitForTimeout(300);
  ok(await J(() => document.body.classList.contains('page-scroll')), 'week view in a short window scrolls as a page too');
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
