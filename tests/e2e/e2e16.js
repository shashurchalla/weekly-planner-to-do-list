// 1.9.0: colours + glass colour picker, text size, small animations, wrapping text boxes, click delay, docked bar colour
const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e16-'));
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ tutorialDone: true, aiTourDone: true, settingsVersion: 3, startupAsked: true, animations: false }));
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => b += d); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'm' }] })); res.end(JSON.stringify({ choices: [{ message: { content: '{"reply":"ok","ops":[]}' } }] })); }); });
srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  const J = (f, a) => win.evaluate(f, a);
  const size = async (w, h) => { await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setBounds({ x: 200, y: 30, width: w, height: h }), [w, h]); await win.waitForTimeout(400); };
  const cssVar = (v) => J((v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim(), v);
  await size(760, 760);
  await J(() => { nav.weekKey = '2026-11-29'; nav.path = [curWeek().days[0].id]; render(); });
  await win.waitForTimeout(300);

  /* ===== colours ===== */
  ok((await cssVar('--acc')) === '170, 178, 255' && (await cssVar('--tint')) === '26, 28, 42', 'defaults: the original accent and glass tint');
  await J(() => settingsModal('look')); await win.waitForTimeout(400);
  ok((await win.$$('#settings-panel .swatch')).length === 6, 'Look has six colour swatches (accent, glass tint, text, and the three item types)');
  ok(await win.isVisible('#settings-panel .fs-row .slider'), 'and a Text size slider');
  await win.screenshot({ path: SHOTS + '/r18-look-tab.png' });
  // open the accent picker
  await win.click('#settings-panel .swatch >> nth=0'); await win.waitForTimeout(300);
  ok(await win.isVisible('.cpick'), 'clicking the Accent swatch opens the colour picker');
  ok(await J(() => { const c = getComputedStyle(document.querySelector('.cpick')); return getComputedStyle(document.querySelector('.cpick'), '::before').backdropFilter.includes('blur') && parseFloat(c.borderTopLeftRadius) >= 16; }), 'the picker is liquid glass (blurred, rounded) like the rest of the app');
  const area = await win.$eval('.cp-area', (a) => { const r = a.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  // drag around the colour field: the app follows live
  await win.mouse.move(area.x + area.w * 0.1, area.y + area.h * 0.1); await win.mouse.down();
  const seen = new Set();
  for (let i = 1; i <= 6; i++) { await win.mouse.move(area.x + area.w * (0.1 + i * 0.14), area.y + area.h * (0.1 + i * 0.05)); await win.waitForTimeout(40); seen.add(await cssVar('--acc')); }
  ok(seen.size >= 4, `dragging the knob changes the accent live (${seen.size} different colours while dragging)`);
  await win.mouse.up(); await win.waitForTimeout(550);
  const acc1 = await cssVar('--acc');
  ok(saved().theme && saved().theme.accent && acc1 !== '170, 178, 255', `saved when you let go (${saved().theme && saved().theme.accent})`);
  // the hue rail
  const hue = await win.$eval('.cp-hue', (a) => { const r = a.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; });
  await win.mouse.click(hue.x + hue.w * 0.33, hue.y); await win.waitForTimeout(250);
  const g = (await cssVar('--acc')).split(',').map(Number);
  ok(g[1] > g[0] && g[1] > g[2], `the hue rail: a third of the way → green (${g})`);
  await win.screenshot({ path: SHOTS + '/r18-picker.png' });
  // typing a hex code
  await win.fill('.cp-hex', '#ff7d9c'); await win.keyboard.press('Enter'); await win.waitForTimeout(550);
  ok((await cssVar('--acc')) === '255, 125, 156' && saved().theme.accent === '#ff7d9c', 'typing a hex code sets it');
  ok(await J(() => getComputedStyle(document.querySelector('.cp-knob')).left !== ''), '(knob follows)');
  // the picker moves when you drag its top bar
  const p0 = await win.$eval('.cpick', (p) => p.getBoundingClientRect().left);
  const hd = await win.$eval('.cp-head', (h) => { const r = h.getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; });
  await win.mouse.move(hd.x, hd.y); await win.mouse.down(); await win.mouse.move(hd.x - 80, hd.y + 30, { steps: 6 }); await win.mouse.up();
  const p1 = await win.$eval('.cpick', (p) => p.getBoundingClientRect().left);
  ok(Math.abs(p1 - (p0 - 80)) <= 2, `drag the picker by its top bar to move it (${Math.round(p0)} → ${Math.round(p1)})`);
  // Default
  await win.click('.cp-reset'); await win.waitForTimeout(550);
  ok((await cssVar('--acc')) === '170, 178, 255' && !(saved().theme || {}).accent, 'Default puts the original accent back (and forgets the custom one)');
  await win.keyboard.press('Escape'); await win.waitForTimeout(250);
  ok(!(await win.isVisible('.cpick')) && await win.isVisible('#settings-panel'), 'Esc closes just the picker');
  // every slot, through the settings
  await J(async () => onSettingsChanged(await api.setSettings({ theme: { accent: '#ffa66f', tint: '#24323f', text: '#fff2d8', temp: '#9be36f', repeat: '#d48bff', remind: '#ffd36f' } })));
  await win.waitForTimeout(300);
  const v = await J(() => ['--acc', '--tint', '--fg', '--kind-temp', '--kind-repeat', '--kind-remind'].map((k) => getComputedStyle(document.documentElement).getPropertyValue(k).trim()));
  ok(JSON.stringify(v) === JSON.stringify(['255, 166, 111', '36, 50, 63', '255, 242, 216', '155, 227, 111', '212, 139, 255', '255, 211, 111']), 'all six colours apply: ' + JSON.stringify(v));
  ok(await J(() => getComputedStyle(document.body).color) === 'rgba(255, 242, 216, 0.95)', 'text colour reaches the text');
  ok(await J(() => getComputedStyle(document.querySelector('.shell'), '::before').backgroundImage.includes('rgba(36, 50, 63')), 'glass tint reaches the glass');
  await J(() => { const d = curWeek().days[0]; d.children[0].kind = 'temp'; render(); });
  ok(await J(() => getComputedStyle(document.querySelector('.card.k-temp')).borderColor.includes('155, 227, 111')), 'item-type tint reaches the items');
  await J(() => closeSettings()); await win.waitForTimeout(200);
  await win.screenshot({ path: SHOTS + '/r18-themed.png' });
  ok(await J(() => JSON.parse(localStorage.getItem('wp-theme'))['--tint'] === '36, 50, 63'), 'remembered for the next start (no flash of the default colours)');
  await J(async () => { const d = curWeek().days[0]; delete d.children[0].kind; onSettingsChanged(await api.setSettings({ theme: {} })); });

  /* ===== text size ===== */
  const fsBefore = await J(() => parseFloat(getComputedStyle(document.querySelector('.card-body .row')).fontSize));
  await J(() => settingsModal('look')); await win.waitForTimeout(300);
  const rail = await win.$eval('.fs-row .sl-rail', (r) => { const b = r.getBoundingClientRect(); return { x: b.left, y: b.top + b.height / 2, w: b.width }; });
  await win.mouse.move(rail.x + rail.w * (20 / 70), rail.y); await win.mouse.down();
  const sizes = [];
  for (let i = 1; i <= 5; i++) { await win.mouse.move(rail.x + rail.w * ((20 + i * 8) / 70), rail.y); await win.waitForTimeout(60); sizes.push(await J(() => parseFloat(getComputedStyle(document.querySelector('.card-body .row')).fontSize))); }
  ok(sizes.every((x, i) => i === 0 || x >= sizes[i - 1]) && sizes[sizes.length - 1] > fsBefore * 1.2, `dragging Text size grows the text live: ${fsBefore.toFixed(1)} → ${sizes.map((x) => x.toFixed(1)).join(' → ')}px`);
  await win.mouse.up(); await win.waitForTimeout(550);
  ok(saved().fontScale >= 1.3, `saved when you let go (${saved().fontScale})`);
  ok(await J(() => parseFloat(getComputedStyle(document.querySelector('.h-title')).fontSize)) > 40, 'the header grows too');
  await J(() => closeSettings()); await win.waitForTimeout(200);
  await win.screenshot({ path: SHOTS + '/r18-bigtext.png' });
  await J(async () => onSettingsChanged(await api.setSettings({ fontScale: 1 }))); await win.waitForTimeout(200);

  /* ===== click delay: no strikethrough flash on a double-click ===== */
  const watchDone = (title) => J((title) => {
    window.__flash = false;
    const mo = new MutationObserver(() => { for (const r of document.querySelectorAll('.row.done')) if (r.textContent.includes(title)) window.__flash = true; });
    mo.observe(document.getElementById('content'), { subtree: true, attributes: true, childList: true, attributeFilter: ['class'] });
    window.__mo = mo;
  }, title);
  await J(() => { nav.path = [curWeek().days[0].id]; render(); });
  await win.waitForTimeout(300);
  await watchDone('Pull-ups');
  await win.dblclick('.card-body .row:has-text("Pull-ups") .label'); await win.waitForTimeout(400);
  ok(!(await J(() => window.__flash)) && (await J(() => resolve().nodes.at(-1).title)).startsWith('Pull-ups'), 'double-click opens it — the strikethrough never flashes');
  await J(() => window.__mo.disconnect());
  await J(() => { nav.path = [curWeek().days[0].id]; render(); }); await win.waitForTimeout(400);
  await win.click('.card-body .row:has-text("Pull-ups") .label');
  await win.waitForTimeout(60);
  const early = await J(() => curWeek().days[0].children[0].children.find((c) => c.title.startsWith('Pull-ups')).done);
  await win.waitForTimeout(300);
  const late = await J(() => curWeek().days[0].children[0].children.find((c) => c.title.startsWith('Pull-ups')).done);
  ok(!early && late, 'a single click resolves after a tiny pause');

  /* ===== small animations ===== */
  // resolving: the line draws across
  ok(await win.$eval('.card-body .row:has-text("Pull-ups")', (r) => r.classList.contains('strike-in') && getComputedStyle(r.querySelector('.lt')).animationName === 'strikeDraw'), 'resolving draws the strikethrough across');
  await win.waitForTimeout(350);
  const bs = await win.$eval('.card-body .row:has-text("Pull-ups") .lt', (t) => getComputedStyle(t).backgroundSize);
  ok(/100%/.test(bs), `…and it stays struck through (${bs})`);
  await win.click('.card-body .row:has-text("Pull-ups") .label'); await win.waitForTimeout(350);
  ok(await win.$eval('.card-body .row:has-text("Pull-ups")', (r) => r.classList.contains('unstrike-in') && !r.classList.contains('done')), 'un-resolving takes the line away again');
  // adding: pops in
  await J(() => { selId = curWeek().days[0].children[0].children[0].id; applySel(false); content.focus(); });
  await win.keyboard.press('n'); await win.waitForTimeout(80);
  ok(await J(() => { const e = document.querySelector('.edit'); const r = e && e.closest('.row'); return !!r && r.classList.contains('row-in') && getComputedStyle(r).animationName === 'popIn'; }), 'a new item pops in');
  await win.keyboard.type('Stretch 10 minutes'); await win.keyboard.press('Enter'); await win.waitForTimeout(120); await win.keyboard.press('Escape'); await win.waitForTimeout(250);
  // removing: fades and folds away first
  await J(() => { selId = curWeek().days[0].children[0].children.find((c) => c.title === 'Stretch 10 minutes').id; applySel(false); content.focus(); });
  await win.keyboard.press('Delete'); await win.waitForTimeout(60);
  const mid = await J(() => { const r = [...document.querySelectorAll('.card-body .row')].find((x) => x.textContent.includes('Stretch')); return { cls: !!r && r.classList.contains('row-out'), still: curWeek().days[0].children[0].children.some((c) => c.title === 'Stretch 10 minutes') }; });
  ok(mid.cls && mid.still, 'deleting: the row fades and folds away first…');
  await win.waitForTimeout(350);
  ok(!(await J(() => curWeek().days[0].children[0].children.some((c) => c.title === 'Stretch 10 minutes'))) && /Deleted/.test(await win.textContent('#toast')), '…then it’s gone (with Undo)');
  await J(() => { undo(); }); await win.waitForTimeout(80);
  ok(await J(() => [...document.querySelectorAll('.row.row-in')].some((r) => r.textContent.includes('Stretch'))), 'Undo brings it back popping in');
  // fast deletes in a row still delete each one
  await J(() => { const c = curWeek().days[0].children[0]; c.children.push(newNode('tmp A'), newNode('tmp B')); render(); selId = c.children.at(-2).id; applySel(false); content.focus(); });
  await win.keyboard.press('Delete'); await win.keyboard.press('Delete'); await win.waitForTimeout(500);
  ok(await J(() => !curWeek().days[0].children[0].children.some((c) => c.title.startsWith('tmp '))), 'two quick Deletes remove two items');
  // remove mode: line draws, then it folds away
  await J(async () => { settings = await api.setSettings({ resolveMode: 'remove' }); render(); });
  await win.click('.card-body .row:has-text("Stretch") .label'); await win.waitForTimeout(450 + 120);
  const rm = await J(() => { const r = [...document.querySelectorAll('.card-body .row')].find((x) => x.textContent.includes('Stretch')); return r ? [r.classList.contains('striking'), r.classList.contains('strike-in')] : null; });
  ok(rm && rm[0] && rm[1], '“Remove it”: the line draws through it first…');
  await win.waitForTimeout(600);
  ok(!(await J(() => curWeek().days[0].children[0].children.some((c) => c.title === 'Stretch 10 minutes'))), '…then it folds away');
  await J(async () => { settings = await api.setSettings({ resolveMode: 'check' }); render(); });
  // moving around
  const enter = () => J(() => { const v = document.querySelector('#content .view'); const t = document.querySelector('#head .titles'); return [[...v.classList].filter((c) => ['view-enter', 'fwd', 'back', 'in', 'out'].includes(c)).join(' '), t ? [...t.classList].filter((c) => c !== 'titles').join(' ') : '']; });
  await J(() => shiftDay(1)); let e1 = await enter();
  ok(e1[0] === 'view-enter fwd' && e1[1].includes('h-enter'), `next day slides in from the right (${e1})`);
  await J(() => shiftDay(-1)); e1 = await enter();
  ok(e1[0] === 'view-enter back', `previous day from the left (${e1[0]})`);
  await J(() => open(curWeek().days[0].children[0].id)); e1 = await enter();
  ok(e1[0] === 'view-enter in', `into a category zooms in (${e1[0]})`);
  await J(() => goUp()); e1 = await enter();
  ok(e1[0] === 'view-enter out', `back up zooms out (${e1[0]})`);
  await J(() => goWeek()); await J(() => shiftWeek(1)); e1 = await enter();
  ok(e1[0] === 'view-enter fwd', `next week (${e1[0]})`);
  await J(() => shiftWeek(-1)); e1 = await enter();
  ok(e1[0] === 'view-enter back', `previous week (${e1[0]})`);
  ok(await J(() => getComputedStyle(document.querySelector('#content .view')).animationName) === 'viewInBack', '(it really animates)');
  // switch them off
  await J(async () => { settings = await api.setSettings({ uiAnims: false }); }); await win.waitForTimeout(400);
  await J(() => shiftWeek(1)); e1 = await enter();
  ok(e1[0] === '' && saved().uiAnims === false, 'Small animations off → views just switch');
  await J(() => { nav.weekKey = '2026-11-29'; nav.path = [curWeek().days[0].id]; render(); });
  await J(() => { const c = curWeek().days[0].children[0]; c.children.push(newNode('tmp C')); render(); selId = c.children.at(-1).id; applySel(false); content.focus(); });
  await win.keyboard.press('Delete'); await win.waitForTimeout(30);
  ok(!(await J(() => curWeek().days[0].children[0].children.some((c) => c.title === 'tmp C'))), '…and deleting is instant');
  await J(async () => { settings = await api.setSettings({ uiAnims: true }); });

  /* ===== text boxes wrap ===== */
  await J(() => { selId = curWeek().days[0].children[0].children[0].id; applySel(false); content.focus(); });
  await win.keyboard.press('n'); await win.waitForTimeout(120);
  const h1 = await win.$eval('.edit', (e) => e.getBoundingClientRect().height);
  await win.keyboard.type('A really long task name that keeps going and going so it has to wrap onto another line instead of scrolling sideways out of sight');
  await win.waitForTimeout(100);
  const ed = await win.$eval('.edit', (e) => ({ h: e.getBoundingClientRect().height, tag: e.tagName, sw: e.scrollWidth, cw: e.clientWidth }));
  ok(ed.tag === 'TEXTAREA' && ed.h > h1 * 1.6 && ed.sw <= ed.cw + 1, `typing a task wraps onto more lines (${Math.round(h1)} → ${Math.round(ed.h)}px tall, nothing hidden sideways)`);
  await win.screenshot({ path: SHOTS + '/r18-wrap.png' });
  await win.keyboard.press('Enter'); await win.waitForTimeout(150);
  ok(await J(() => curWeek().days[0].children[0].children.some((c) => c.title.startsWith('A really long task') && !c.title.includes('\n'))), 'Enter still saves it (no line break added)');
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  // pasted line breaks become spaces
  await J(() => { selId = curWeek().days[0].children[0].children[0].id; applySel(false); startRename(selId); });
  await win.waitForTimeout(100);
  await J(() => { const e = document.querySelector('.edit'); e.value = 'Line one\nLine two'; e.dispatchEvent(new Event('input', { bubbles: true })); });
  ok((await win.inputValue('.edit')) === 'Line one Line two', 'pasted line breaks turn into spaces');
  await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  // AI bar: wraps, even docked in the title bar
  await J(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);
  await J(() => { const c = curWeek().days[0].children[0]; for (let i = 0; i < 16; i++) c.children.push(newNode('Extra ' + i)); render(); });
  await size(720, 560); await J(() => { content.scrollTop = 0; }); await win.waitForTimeout(200);
  await win.mouse.move(360, 420); await win.mouse.wheel(0, 150); await win.waitForTimeout(500);
  ok(await J(() => dock.on), '(AI bar docked)');
  const bgBar = await J(() => getComputedStyle(document.querySelector('.ai-input-wrap')).backgroundImage);
  ok(!/rgba\((48|34), (51|36), (70|52)/.test(bgBar) && /255, 255, 255/.test(bgBar), 'docked: keeps the app’s glass look, not a solid dark fill');
  await win.click('#ai-input'); await win.keyboard.type('please add a long list of things to every day of the week and also move my workouts around');
  await win.waitForTimeout(150);
  const ai = await win.$eval('#ai-input', (t) => ({ h: t.getBoundingClientRect().height, sw: t.scrollWidth, cw: t.clientWidth }));
  ok(ai.h > 30 && ai.sw <= ai.cw + 1, `docked AI bar wraps too (${Math.round(ai.h)}px tall)`);
  await win.screenshot({ path: SHOTS + '/r18-docked-wrap.png' });
  await J(() => { aiInput.value = ''; autosize(aiInput); aiInput.blur(); content.focus(); });
  // settings text boxes
  await size(760, 760);
  await J(() => settingsModal('keys')); await win.waitForTimeout(400);
  await win.fill('.keys-top .text-in', 'a very long search for an action that does not exist in the list of keys at all');
  await win.waitForTimeout(150);
  const u = await win.$eval('.keys-top .text-in', (t) => ({ tag: t.tagName, h: t.getBoundingClientRect().height, sw: t.scrollWidth, cw: t.clientWidth }));
  ok(u.tag === 'TEXTAREA' && u.sw <= u.cw + 1 && u.h > 40, `settings text boxes wrap too (key search: ${Math.round(u.h)}px tall)`);
  await win.fill('.keys-top .text-in', '');
  await J(() => settingsModal('ai')); await win.waitForTimeout(500);
  ok(await J(() => [...document.querySelectorAll('#settings-panel input')].every((i) => i.type === 'range' || i.classList.contains('cp-hex'))), 'no single-line text boxes left in Settings');
  await J(() => closeSettings());

  /* ===== the separate Settings window: the app follows the picker live ===== */
  const wp = app.waitForEvent('window');
  await J(() => api.settingsWin.open({ tab: 'look', x: 40, y: 40, width: 520, height: 700 }));
  const sw = await wp; await sw.waitForSelector('#settings-panel .swatch'); await sw.waitForTimeout(400);
  await sw.click('.swatch >> nth=1'); await sw.waitForTimeout(300);
  ok(await sw.isVisible('.cpick'), 'the picker opens in the Settings window too');
  const a2 = await sw.$eval('.cp-area', (a) => { const r = a.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  await sw.mouse.move(a2.x + a2.w * 0.2, a2.y + a2.h * 0.5); await sw.mouse.down();
  const tints = new Set();
  for (let i = 1; i <= 5; i++) { await sw.mouse.move(a2.x + a2.w * (0.2 + i * 0.12), a2.y + a2.h * (0.5 + i * 0.05)); await sw.waitForTimeout(140); tints.add(await cssVar('--tint')); }
  ok(tints.size >= 3, `dragging there changes the app's glass tint live (${tints.size} steps seen in the app)`);
  await sw.mouse.up(); await sw.waitForTimeout(600);
  ok(saved().theme.tint && (await cssVar('--tint')) === (await sw.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--tint').trim())), 'both windows end on the same colour, saved');
  await sw.screenshot({ path: SHOTS + '/r18-settings-window.png' });
  await sw.keyboard.press('Escape'); await sw.waitForTimeout(200);
  await sw.click('.sub-head .pill-btn'); await sw.waitForTimeout(700);
  ok((await cssVar('--tint')) === '26, 28, 42' && Object.keys(saved().theme).length === 0, 'Reset colours puts everything back');
  const c2 = new Promise((r) => sw.on('close', r)); await sw.click('#settings-panel .sp-close'); await c2;

  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
