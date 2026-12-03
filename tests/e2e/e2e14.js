// 1.8.2: scrolling moves the AI bar up into the title bar (any window size), animated with scaling + motion blur
const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e14-'));
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ tutorialDone: true, aiTourDone: true, settingsVersion: 3, startupAsked: true, animations: false }));
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => b += d); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'm' }] })); setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: '{"reply":"Sure — here is a longer reply so the panel has something to show.","ops":[]}' } }] })), 150); }); });
srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  const J = (f, a) => win.evaluate(f, a);
  const size = async (w, h) => { await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 30, width: w, height: h }), [w, h]); await win.waitForTimeout(500); };
  const rect = (sel) => win.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height), w: Math.round(r.width) }; });
  const docked = () => J(() => document.body.classList.contains('ai-docked') && dock.on);
  const pill = () => rect('.ai-input-wrap');

  // a day with plenty in it, so the plan scrolls
  await J(() => {
    nav.weekKey = '2026-11-29'; const w = curWeek();
    const cat = w.days[0].children.find((c) => c.title === 'Workout');
    for (let i = 0; i < 14; i++) cat.children.push({ id: uid(), title: `Extra set ${i + 1}`, done: false, children: [] });
    nav.path = [w.days[0].id]; render();
  });
  await J(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);

  /* ===== normal layout (header stays) ===== */
  await size(720, 560);
  await J(() => { content.scrollTop = 0; autoFit(); }); await win.waitForTimeout(200);
  ok(!(await J(() => document.body.classList.contains('page-scroll'))) && await win.isVisible('#ai-bar') && await J(() => content.scrollHeight > content.clientHeight + 40), 'normal size with an AI, and a plan long enough to scroll');
  ok(!(await docked()), 'at the top: the AI bar is in its usual place');
  const p0 = await pill(), c0 = await rect('#content'), fit0 = await J(() => content.style.getPropertyValue('--fit'));
  await win.screenshot({ path: SHOTS + '/r15-normal-top.png' });
  await win.mouse.move(360, 420); await win.mouse.wheel(0, 120); await win.waitForTimeout(400);
  ok(await docked(), 'scroll the plan → the AI bar docks (even though the header is still showing)');
  const p1 = await pill(), tb = await rect('#titlebar'), btns = await rect('.tb-buttons'), back = await rect('.tb-back');
  ok(p1.top >= tb.top && p1.bottom <= tb.bottom && p1.h <= 32, `it sits in the title bar (${p1.top}–${p1.bottom}, ${p1.h}px tall)`);
  ok(p1.left >= back.right && p1.right <= btns.left, 'between the Back button and the window buttons');
  ok(btns.left - p1.right >= 8, `room left over to drag the window by (${btns.left - p1.right}px)`);
  ok(back.w <= 30, `Back folds to just its arrow (${back.w}px)`);
  const c1 = await rect('#content');
  ok(c1.top <= c0.top - p0.h, `the plan moves up into the freed space (${c0.top} → ${c1.top})`);
  ok(c1.top >= (await rect('#head')).bottom - 1, 'right under the header — nothing overlaps');
  ok((await J(() => content.style.getPropertyValue('--fit'))) === fit0, 'the plan’s size doesn’t change');
  ok(await win.isVisible('#ai-mode'), 'room to spare: the Review/Auto switch is still there');
  ok(await J(() => { const r = document.querySelector('.ai-input-wrap').getBoundingClientRect(); const t = document.elementFromPoint(r.left + 30, r.top + r.height / 2); return !!t && !!t.closest('.ai-input-wrap'); }), 'nothing covers it (clicks land on it)');
  ok(await J(() => getComputedStyle(document.querySelector('.ai-input-wrap')).webkitAppRegion === 'no-drag'), 'it isn’t part of the title bar’s window-drag area');
  await win.screenshot({ path: SHOTS + '/r15-normal-docked.png' });
  await win.click('#ai-input'); await win.keyboard.type('hello');
  ok((await win.inputValue('#ai-input')) === 'hello', 'you can type in it up there');
  // send: the reply panel opens under the title bar, full width
  await win.keyboard.press('Enter'); await win.waitForTimeout(900);
  const panel = await rect('#ai-panel');
  ok(await win.isVisible('#ai-panel') && panel.top >= tb.bottom - 4 && panel.top <= tb.bottom + 12 && panel.w >= 680, `the reply panel opens under the title bar, across the window (top ${panel.top}, ${panel.w}px wide)`);
  await win.screenshot({ path: SHOTS + '/r15-docked-panel.png' });
  await J(() => { hideAIPanel(); aiInput.blur(); content.focus(); });
  ok(await docked(), 'still docked after using it');
  // scroll back to the top → it comes back
  await win.mouse.move(360, 420); await win.mouse.wheel(0, -2000); await win.waitForTimeout(400);
  ok(!(await docked()), 'scroll back to the top → it flies back down');
  const p2 = await pill();
  ok(Math.abs(p2.top - p0.top) <= 1 && Math.abs(p2.w - p0.w) <= 1 && await J(() => getComputedStyle(document.querySelector('.ai-input-wrap')).position !== 'fixed'), 'exactly where it was');
  ok(Math.abs((await rect('#content')).top - c0.top) <= 1, 'the plan moves back down');
  ok((await rect('.tb-back')).w > 50, 'Back has its label again');
  // a new view starts with the bar in place
  await win.mouse.wheel(0, 150); await win.waitForTimeout(350);
  ok(await docked(), '(docked again)');
  await J(() => goWeek()); await win.waitForTimeout(400);
  ok(!(await docked()), 'open another view → the bar is back in place');

  /* ===== small window: page scrolls, header scrolls away, bar docks instead of sticking ===== */
  await J(() => { nav.path = [curWeek().days[0].id]; render(); });
  await size(420, 330);
  ok(await J(() => document.body.classList.contains('page-scroll')), 'short window → the whole page scrolls');
  await J(() => { pageEl.scrollTop = 0; }); await win.waitForTimeout(200);
  ok(!(await docked()), 'at the top: bar in place');
  ok((await J(() => Number(getComputedStyle(aiBarEl, '::before').opacity))) === 0 && !(await J(() => document.body.classList.contains('ai-stuck'))), 'no dark box behind it (same look as a big window)');
  await win.mouse.move(200, 280); await win.mouse.wheel(0, 260); await win.waitForTimeout(400);
  ok(await docked(), 'scroll past it → it docks in the title bar');
  ok(!(await J(() => document.body.classList.contains('ai-stuck'))), '(and never showed a stuck backing on the way)');
  const sp = await pill(), stb = await rect('#titlebar');
  ok(sp.top >= stb.top && sp.bottom <= stb.bottom, 'up in the title bar');
  ok(await J(() => aiWrap.classList.contains('tight')) && !(await win.isVisible('#ai-mode')) && (await J(() => aiInput.placeholder)) === 'Ask AI…', 'narrow: the Review/Auto switch folds away, shorter placeholder');
  await win.mouse.wheel(0, 2000); await win.waitForTimeout(300);
  const lastRow = await rect('.view .add-cat'), pg = await rect('#page');
  ok(lastRow.bottom <= pg.bottom + 1 && (await docked()), 'scroll to the bottom: everything reachable, still docked');
  ok(await J(() => Math.abs(aiBarEl.offsetHeight - dock.barH) < 1), 'the bar’s empty place keeps its size (nothing jumps)');
  ok(await J(() => stickyAIH() === 0), 'no sticky band at the top of the page while docked');
  await win.screenshot({ path: SHOTS + '/r15-small-docked.png' });
  await J(() => { content.focus(); document.body.classList.add('kb'); });
  for (let i = 0; i < 3; i++) await win.keyboard.press('ArrowDown');
  await J(() => { pageEl.scrollTop = pageEl.scrollHeight; }); await win.waitForTimeout(200);
  for (let i = 0; i < 12; i++) await win.keyboard.press('ArrowUp');
  await win.waitForTimeout(250);
  const sel = await rect('.row.sel');
  ok(sel.top >= pg.top - 1, 'arrow keys: the selected row scrolls into view (nothing covers it)');
  await win.mouse.move(200, 280); await win.mouse.wheel(0, -3000); await win.waitForTimeout(400);
  ok(!(await docked()) && (await rect('#head')).top >= pg.top - 1, 'scroll back up → bar back in its place under the header');
  // the narrowest window, in a day (Back button too): still fits up there
  await size(250, 330);
  await J(() => { pageEl.scrollTop = 0; }); await win.waitForTimeout(150);
  await win.mouse.move(120, 260); await win.mouse.wheel(0, 300); await win.waitForTimeout(400);
  const np = await pill(), nb = await rect('.tb-buttons'), nback = await rect('.tb-back');
  ok(await docked() && np.w >= 100 && np.left >= nback.right && np.right <= nb.left, `narrowest window: it still fits between Back and the buttons (${np.w}px)`);
  await win.screenshot({ path: SHOTS + '/r15-narrowest.png' });
  // if there were no room for it up there, it would stick under the title bar like before
  await J(() => { pageEl.scrollTop = 0; }); await win.waitForTimeout(300);
  await J(() => { window.__dockRoom = dockRoom; dockRoom = () => 60; });
  await win.mouse.wheel(0, 300); await win.waitForTimeout(400);
  ok(!(await docked()) && await J(() => stickyAIH() > 0), 'no room up there → it sticks to the top of the page instead');
  await J(() => { dockRoom = window.__dockRoom; pageEl.scrollTop = 0; }); await win.waitForTimeout(300);

  // the reported case: week view in a wide, short window, before any scrolling
  await J(() => { pageEl.scrollTop = 0; goWeek(); }); await size(730, 370);
  await J(() => { pageEl.scrollTop = 0; }); await win.waitForTimeout(400);
  const wk = await J(() => [document.body.classList.contains('page-scroll'), Number(getComputedStyle(aiBarEl, '::before').opacity), getComputedStyle(aiBarEl).backgroundColor, document.body.classList.contains('ai-stuck')]);
  ok(wk[1] === 0 && !wk[3] && /rgba\(0, 0, 0, 0\)|transparent/.test(wk[2]), `week view, 730×370, not scrolled: no box behind the AI bar (${JSON.stringify(wk)})`);
  const gapHead = (await rect('.ai-input-wrap')).top - (await rect('#head')).bottom;
  ok(gapHead <= 2, `the bar sits right under the header like in a big window (gap ${gapHead}px)`);
  await win.screenshot({ path: SHOTS + '/r16-week-short.png' });
  await J(() => { nav.path = [curWeek().days[0].id]; render(); });

  /* ===== setting off ===== */
  await size(720, 560);
  await J(async () => onSettingsChanged(await api.setSettings({ aiDock: false }))); await win.waitForTimeout(300);
  await J(() => { content.scrollTop = 0; }); await win.mouse.move(360, 420); await win.mouse.wheel(0, 150); await win.waitForTimeout(400);
  ok(!(await docked()), 'Settings → General → “AI bar moves into the title bar” off → it stays put');
  await J(async () => onSettingsChanged(await api.setSettings({ aiDock: true }))); await win.waitForTimeout(300);
  await J(() => { content.scrollTop = 0; }); await win.waitForTimeout(200);

  /* ===== compact widget: no AI bar, nothing docks ===== */
  await win.mouse.wheel(0, 150); await win.waitForTimeout(400);
  ok(await docked(), '(docked)');
  await J(() => api.cmd('compact', true)); await win.waitForTimeout(700);
  ok(!(await docked()) && await J(() => !document.body.classList.contains('ai-fixed')), 'compact widget → undocked and put away cleanly');
  await J(() => api.cmd('compact', false)); await win.waitForTimeout(700);
  await size(720, 560);

  /* ===== the animation: scales and motion-blurs as it flies ===== */
  await J(async () => onSettingsChanged(await api.setSettings({ animations: true }))); await win.waitForTimeout(300);
  await size(760, 760);
  await J(() => { nav.path = [curWeek().days[0].id]; render(); content.scrollTop = 0; }); await win.waitForTimeout(500);
  const pre = await J(() => [document.body.className, dock.on, dock.anim, content.scrollTop, content.scrollHeight - content.clientHeight, innerWidth, innerHeight, pageEl.scrollTop]);
  ok(!pre[0].includes('page-scroll') && !pre[1] && pre[4] > 150, '(normal layout, bar in place, plan scrolls)');
  const samples = await J(() => new Promise((resolve) => {
    const out = []; const t0 = performance.now();
    content.scrollTop = 140;
    const tick = () => {
      const w = document.querySelector('.ai-input-wrap');
      out.push({ t: Math.round(performance.now() - t0), flying: document.body.classList.contains('ai-flying'), k: Number(w.style.getPropertyValue('--dk') || 0), tr: w.style.transform, blur: document.getElementById('ai-mblur-g').getAttribute('stdDeviation'), filter: getComputedStyle(w).filter, top: Math.round(w.getBoundingClientRect().top), bg: getComputedStyle(w).backgroundImage });
      if (performance.now() - t0 < 900) requestAnimationFrame(tick); else resolve(out);
    };
    requestAnimationFrame(tick);
  }));
  const mid = samples.filter((s) => s.flying);
  ok(mid.length >= 5, `it flies over several frames (${mid.length} frames)`);
  ok(mid.some((s) => s.k > 0.2 && s.k < 0.8), 'its size changes gradually (k: ' + mid.map((s) => s.k.toFixed(2)).join(' ') + ')');
  ok(mid.some((s) => /scale\(0\.9/.test(s.tr)), 'it scales down a little mid-flight');
  ok(mid.some((s) => s.filter.includes('ai-mblur')) && mid.some((s) => s.blur.split(' ').some((v) => Number(v) > 1)), 'motion blur while moving (' + mid.map((s) => s.blur).slice(0, 8).join(' | ') + ')');
  ok(mid.every((s, i) => i === 0 || s.top <= mid[i - 1].top + 1), 'moves up steadily (no jumps back)');
  ok(mid.every((s) => s.bg === mid[0].bg) && samples[0].bg === mid[0].bg, 'keeps the app’s own glass look while it flies (no solid dark fill): ' + mid[0].bg);
  const end = samples[samples.length - 1];
  ok(!end.flying && end.k === 1 && !end.filter.includes('ai-mblur') && await docked(), 'lands sharp, no blur left');
  // grab a frame mid-flight back down for the screenshot
  await J(() => { content.scrollTop = 0; evalDock('up'); });
  await win.waitForTimeout(170);
  await win.screenshot({ path: SHOTS + '/r15-midflight.png' });
  await win.waitForTimeout(500);
  ok(!(await docked()) && await J(() => !document.body.classList.contains('ai-fixed')), 'and flies back down the same way');

  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
