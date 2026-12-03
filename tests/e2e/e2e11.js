// 1.8.0: archetypes (normal / temporary / repeating / reminder), AI types, drag & drop, Resolve all, text opacity, security
const { _electron } = require('playwright-core');
const http = require('http');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e11-'));
const SHOTS = (process.env.SHOTS || require('os').tmpdir());
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
fs.writeFileSync(path.join(DATA, 'planner.json'), fs.readFileSync(require('path').join(__dirname, 'seed.json')));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ tutorialDone: true, aiTourDone: true, settingsVersion: 3, startupAsked: true, animations: false }));
const PLAN = () => JSON.parse(fs.readFileSync(path.join(DATA, 'planner.json'), 'utf8'));
const W0 = '2026-11-29', W1 = '2026-12-06', W2 = '2026-12-13', W3 = '2026-12-20';
let aiOut = null;
const prompts = [];
const srv = http.createServer((req, res) => {
  let body = ''; req.on('data', (d) => body += d); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
    const j = JSON.parse(body || '{}'); prompts.push(j.messages[0].content);
    setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(aiOut || { reply: 'ok', ops: [] }) } }] })), 80);
  });
});

srv.listen(0, '127.0.0.1', () => (async () => {
  const BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  const app = await _electron.launch({ executablePath: require('electron'), args: [APP, '--no-sandbox', '--disable-gpu'], env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' } });
  const win = await app.firstWindow();
  const errs = []; win.on('pageerror', (e) => errs.push(e.message));
  await win.waitForSelector('#content .view'); await win.waitForTimeout(400);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 300, y: 30, width: 720, height: 900 }));
  await win.waitForTimeout(300);
  await win.evaluate(() => { document.documentElement.style.background = 'linear-gradient(135deg,#3b4a6b,#1d2233 60%,#4a3a5e)'; });
  const J = (f, a) => win.evaluate(f, a);
  const titles = (wk, d) => J(([wk, d]) => { const w = db.weeks[wk]; return w ? w.days[d].children.map((c) => c.title + (c.kind ? '{' + c.kind + '}' : '') + (c.children.length ? '[' + c.children.map((x) => x.title + (x.kind ? '{' + x.kind + '}' : '') + (x.done ? '✓' : '')).join(',') + ']' : '')) : null; }, [wk, d]);
  const go = (wk, path) => J(([wk, path]) => { nav.weekKey = wk; const w = curWeek(); nav.path = path.map((p, i) => (i === 0 ? w.days[p].id : p)); render(); }, [wk, path]);

  /* ===== 1. switching types: hover + 1–4, chip scroll/click, tooltip ===== */
  await go(W0, [0]); // Sunday
  const benchSel = '.card-body .row:has-text("Bench press")';
  await win.hover(benchSel); await win.keyboard.press('2'); await win.waitForTimeout(150);
  ok(await win.$eval(benchSel, (r) => r.classList.contains('k-temp')) && (await win.textContent(benchSel + ' .kind-chip')) === 'This week', 'hover + 2 → temporary (tinted, chip says “This week”)');
  ok(/Temporary — only this week/.test(await win.textContent('.kind-tip')), 'a tooltip says what it switched to');
  await win.screenshot({ path: SHOTS + '/r12-temp.png' });
  await win.hover(benchSel); await win.keyboard.press('3'); await win.waitForTimeout(150);
  ok(await win.$eval(benchSel, (r) => r.classList.contains('k-repeat')) && /Repeats weekly/.test(await win.textContent('.kind-tip')), 'hover + 3 → repeating');
  await win.hover(benchSel); await win.keyboard.press('1'); await win.waitForTimeout(150);
  ok(!(await win.$eval(benchSel, (r) => /k-/.test(r.className))), 'hover + 1 → normal');
  // scroll over the chip
  await win.hover(benchSel + ' .kind-chip'); await win.mouse.wheel(0, 100); await win.waitForTimeout(250);
  ok(await win.$eval(benchSel, (r) => r.classList.contains('k-temp')), 'scrolling on the chip cycles the type (normal → temporary)');
  await win.mouse.wheel(0, -100); await win.waitForTimeout(250);
  ok(!(await win.$eval(benchSel, (r) => /k-/.test(r.className))), '…and back');
  const scrollBefore = await J(() => content.scrollTop);
  // reminder: 4 → time box
  await win.hover(benchSel); await win.keyboard.press('4'); await win.waitForTimeout(200);
  ok(await win.isVisible('.time-pop'), '4 → reminder, asks for the time');
  await win.fill('.time-pop .text-in', '6:30pm'); await win.keyboard.press('Enter'); await win.waitForTimeout(200);
  ok((await win.textContent(benchSel + ' .kind-chip')) === '6:30 PM' && (await J(() => curWeek().days[0].children[0].children[0].at)) === '18:30', 'time saved (6:30pm → 18:30), chip shows it');
  await win.hover(benchSel); await win.keyboard.press('1'); await win.waitForTimeout(100);
  // undo works for type changes
  await win.hover(benchSel); await win.keyboard.press('2'); await win.waitForTimeout(100);
  await J(() => content.focus()); await win.keyboard.press('Control+z'); await win.waitForTimeout(150);
  ok(!(await win.$eval(benchSel, (r) => /k-/.test(r.className))), 'Ctrl+Z undoes a type change');
  // choose the type while adding (Alt+2)
  await J(() => { selId = curWeek().days[0].children[0].children[2].id; applySel(false); content.focus(); });
  await win.keyboard.press('n'); await win.waitForTimeout(150);
  await win.keyboard.type('Protein shake'); await win.keyboard.press('Alt+2'); await win.waitForTimeout(200);
  ok((await win.inputValue('.edit')) === 'Protein shake', 'Alt+2 while adding keeps what you typed');
  await win.keyboard.press('Enter'); await win.waitForTimeout(150); await win.keyboard.press('Escape'); await win.waitForTimeout(150);
  ok((await titles(W0, 0))[0].includes('Protein shake{temp}'), 'added as temporary');
  // row menu: Type submenu
  await win.click(benchSel, { button: 'right' }); await win.waitForTimeout(150);
  await win.click('#menu .mi:has-text("Type:")'); await win.waitForTimeout(150);
  const tm = await win.$$eval('#menu .mi', (m) => m.map((x) => x.textContent));
  ok(['Normal', 'Temporary', 'Repeating', 'Reminder'].every((t) => tm.some((x) => x.startsWith(t))), 'right-click → Type → Normal / Temporary / Repeating / Reminder');
  await win.keyboard.press('Escape'); await win.keyboard.press('Escape');

  /* ===== 2. repeating: every week, per-week ticks, edits carry forward, Del vs Shift+Del ===== */
  await go(W0, []);
  const workoutRow = '.week-row[data-day="0"] .row:has-text("Workout")';
  await win.hover(workoutRow); await win.keyboard.press('3'); await win.waitForTimeout(300);
  ok(await win.$eval(workoutRow, (r) => r.classList.contains('k-repeat')), 'week view: the Workout category becomes repeating');
  await win.screenshot({ path: SHOTS + '/r12-week.png' });
  await go(W1, []); await win.waitForTimeout(200);
  let t1 = await titles(W1, 0);
  ok(t1 && t1.length === 1 && /^Workout\{repeat\}\[Bench press 4x8,Pull-ups 3x10,Incline DB press\]$/.test(t1[0]), 'next week: Workout (with its exercises) is there on Sunday — ' + JSON.stringify(t1));
  ok((await titles(W1, 1)).length === 0, '…and only on Sunday');
  ok(!(await titles(W1, 0))[0].includes('✓'), 'next week’s copy starts unticked (this week’s Bench press is ticked)');
  await J(() => { const w = db.weeks['2026-12-06']; w.days[0].children[0].children[1].done = true; save(); });
  ok(!(await J(() => db.weeks['2026-11-29'].days[0].children[0].children[1].done)), 'ticking it off next week doesn’t tick this week’s');
  // edit next week's copy → carries on to later weeks, not back
  await J(() => { const n = db.weeks['2026-12-06'].days[0].children[0]; n.children.push(newNode('Dips 3x12')); save(); });
  await go(W2, []); await win.waitForTimeout(200);
  ok((await titles(W2, 0))[0].includes('Dips 3x12'), 'an exercise added next week shows up the week after too');
  ok(!(await titles(W0, 0)).some((t) => t.includes('Dips')), '…but not in earlier weeks');
  // Del: this week only
  await go(W1, []);
  await J(() => { selId = db.weeks['2026-12-06'].days[0].children.find((c) => c.title === 'Workout').id; applySel(false); content.focus(); });
  await win.keyboard.press('Delete'); await win.waitForTimeout(250);
  ok(/Removed “Workout” from this week · Shift \+ Del/.test(await win.textContent('#toast')), 'Del on a repeating one: removed from this week (toast explains Shift+Del)');
  await go(W2, []); await go(W1, []); await win.waitForTimeout(150);
  ok(!(await titles(W1, 0)).some((t) => t.startsWith('Workout')), 'it stays gone from that week (not re-added)');
  ok((await titles(W2, 0)).some((t) => t.startsWith('Workout{repeat}')) && (await titles(W0, 0)).some((t) => t.startsWith('Workout{repeat}')), 'the other weeks keep theirs');
  // copy last week into an empty week doesn't double it; temporary items stay behind
  await J(() => { const n = db.weeks['2026-11-29'].days[0].children.find((c) => c.title === 'Meals'); n.children[0].kind = 'temp'; save(); });
  await go(W3, []);
  await J(() => applyOps([{ op: 'copyWeek', from: '2026-11-29', to: '2026-12-20', mode: 'replace' }], 'Copied'));
  await win.waitForTimeout(150);
  const t3 = await titles(W3, 0);
  ok(t3.filter((t) => t.startsWith('Workout')).length === 1, 'copying a week doesn’t double the repeating one: ' + JSON.stringify(t3));
  ok(t3.some((t) => t.startsWith('Meals[') && !t.includes('Oatmeal')) && t3.some((t) => t.includes('Chicken rice bowl')), 'temporary item not copied; normal ones are');
  ok(!(await titles(W3, 0)).some((t) => t.includes('Protein shake')), 'temporary “Protein shake” not copied');
  // Shift+Del: every week
  await go(W2, []);
  await J(() => { selId = db.weeks['2026-12-13'].days[0].children.find((c) => c.title === 'Workout').id; applySel(false); content.focus(); });
  await win.keyboard.press('Shift+Delete'); await win.waitForTimeout(250);
  ok(/Deleted “Workout” from every week/.test(await win.textContent('#toast')), 'Shift+Del: deleted from every week');
  ok(![W0, W2, W3].some(() => false) && !(await titles(W0, 0)).some((t) => t.startsWith('Workout')) && !(await titles(W3, 0)).some((t) => t.startsWith('Workout')) && (await J(() => Object.keys(db.series).length)) === 0, 'gone everywhere, series removed');
  await J(() => undo()); await win.waitForTimeout(150);
  ok((await titles(W0, 0)).some((t) => t.startsWith('Workout{repeat}')) && (await J(() => Object.keys(db.series).length)) === 1, 'Undo brings it all back');
  // turning it back to normal stops it repeating
  await go(W0, []);
  await win.hover(workoutRow); await win.keyboard.press('1'); await win.waitForTimeout(200);
  await go('2027-01-03', []);
  ok(!(await titles('2027-01-03', 0)).some((t) => t.startsWith('Workout')) && (await J(() => Object.keys(db.series).length)) === 0, 'set back to normal → stops repeating (not in later weeks)');
  ok((await titles(W0, 0)).some((t) => t === 'Workout[Bench press 4x8,Pull-ups 3x10,Incline DB press]' || t.startsWith('Workout[')), 'this week keeps it as a normal category');
  // saved to disk with the series
  await win.waitForTimeout(500);
  ok(PLAN().version === 2 && typeof PLAN().series === 'object', 'plan file keeps repeating series');

  /* ===== 3. reminders ===== */
  await go(W0, [3]); // Wednesday = today (Dec 2)
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const past = new Date(now.getTime() - 60e3), fut = new Date(now.getTime() + 45 * 60e3);
  await J(([a, b]) => {
    const d = curWeek().days[3];
    const c = newNode('Reminders'); d.children.push(c);
    const r1 = newNode('Take vitamins'); r1.kind = 'remind'; r1.at = a; c.children.push(r1);
    const r2 = newNode('Call mom'); r2.kind = 'remind'; r2.at = b; c.children.push(r2);
    save(); render();
  }, [`${pad(past.getHours())}:${pad(past.getMinutes())}`, `${pad(fut.getHours())}:${pad(fut.getMinutes())}`]);
  await win.waitForTimeout(1200);
  const toast = await win.textContent('#toast');
  const sameDayPast = past.getDate() === now.getDate();
  ok(!sameDayPast || /Reminder: Take vitamins/.test(toast), 'a reminder that’s due fires (in-app toast + Windows notification): ' + toast);
  const nxt = await J(() => api.nextReminder());
  ok(fut.getDate() !== now.getDate() || (nxt && nxt.title === 'Call mom'), 'the next one is scheduled: ' + JSON.stringify(nxt));
  await J(() => { save(); }); await win.waitForTimeout(800);
  const st = JSON.parse(fs.readFileSync(path.join(DATA, 'reminders-state.json'), 'utf8'));
  ok(!sameDayPast || Object.keys(st.fired).length === 1, 'each reminder fires once (remembered)');
  await win.screenshot({ path: SHOTS + '/r12-reminders.png' });

  /* ===== 4. AI: add with a type, change types, delete everywhere, resolve ===== */
  await J(async (base) => { const s = await api.ai.save({ provider: 'openai-compatible' }); await api.ai.save({ id: s.savedId, baseUrl: base }); await refreshAIAvailability(); }, BASE);
  await J(() => document.querySelector('#ai-mode').click()); // Auto
  const ask = async (out, text = 'do it') => { aiOut = out; await J((t) => sendAI(t), text); await win.waitForTimeout(900); };
  await go(W0, []);
  await ask({ reply: 'Added.', ops: [{ add: 'Stretch 10 min', to: 'Mobility', days: 'mon,thu', type: 'repeat' }] }, 'add stretching every monday and thursday, every week');
  ok(prompts.at(-1).includes('Types (shown in {braces}') && prompts.at(-1).includes('"set":"Category"'), 'the AI is told about types');
  ok((await titles(W0, 1)).some((t) => t.includes('Stretch 10 min{repeat}')), 'AI added a repeating item: ' + JSON.stringify(await titles(W0, 1)));
  await go(W1, []); await win.waitForTimeout(150);
  ok((await titles(W1, 1)).some((t) => t.includes('Stretch 10 min')) && (await titles(W1, 4)).some((t) => t.includes('Stretch 10 min')), '…and it repeats next week on Mon and Thu');
  await go(W0, []);
  ok(/Stretch 10 min\{weekly\}/.test(await J(() => aiOutline())), 'the AI sees types in the plan ({weekly})');
  await ask({ reply: 'Done.', ops: [{ add: 'Dentist', to: 'Errands', days: 'fri', type: 'reminder', at: '15:00' }, { set: 'Meals/Greek yogurt', type: 'temp', days: 'sun' }] });
  const fri = await J(() => curWeek().days[5].children.find((c) => c.title === 'Errands').children[0]);
  ok(fri.kind === 'remind' && fri.at === '15:00', 'AI added a reminder at 15:00');
  ok((await titles(W0, 0)).some((t) => t.includes('Greek yogurt{temp}')), 'AI changed a type (Greek yogurt → temporary)');
  ok(/reminder at 3:00 PM/.test(await win.textContent('#ai-panel')), 'and says so');
  await ask({ reply: 'Removed.', ops: [{ remove: 'Mobility/Stretch 10 min', days: 'mon', everywhere: true }] });
  ok(!(await titles(W0, 1)).some((t) => t.includes('Stretch')) && !(await titles(W1, 1)).some((t) => t.includes('Stretch')) && (await titles(W1, 4)).some((t) => t.includes('Stretch')), 'AI removed the Monday one from every week (Thursday’s stays)');
  await ask({ reply: 'Resolved.', ops: [{ resolve: 'Meals', days: 'sun' }] });
  ok(await J(() => { const m = curWeek().days[0].children.find((c) => c.title === 'Meals'); return m.done && m.children.every((c) => c.done); }), 'AI “resolve” ticks the category and everything in it');
  await J(() => hideAIPanel());

  /* ===== 5. Resolve all button ===== */
  await go(W0, [0]);
  await J(() => { const m = curWeek().days[0].children.find((c) => c.title === 'Meals'); const un = (x) => { x.done = false; x.children.forEach(un); }; un(m); save(); render(); });
  const mealsCard = '.card:has(.card-head:has-text("Meals"))';
  await win.hover(mealsCard);
  ok(await win.isVisible(mealsCard + ' .card-foot .resolve-btn'), 'Resolve all sits under the section');
  await win.click(mealsCard + ' .card-foot .resolve-btn'); await win.waitForTimeout(200);
  ok(await J(() => { const m = curWeek().days[0].children.find((c) => c.title === 'Meals'); return m.done && m.children.every((c) => c.done); }) && await win.$eval(mealsCard + ' .card-head', (h) => h.classList.contains('done')), 'Resolve all → everything in it and the category struck through');
  await win.screenshot({ path: SHOTS + '/r12-resolve.png' });
  await win.hover(mealsCard);
  ok((await win.textContent(mealsCard + ' .resolve-btn')) === 'Unresolve all', 'button flips to “Unresolve all”');
  await win.click(mealsCard + ' .card-foot .resolve-btn'); await win.waitForTimeout(150);
  ok(await J(() => curWeek().days[0].children.find((c) => c.title === 'Meals').children.every((c) => !c.done)), 'Unresolve all');
  await J(() => api.setSettings({ resolveMode: 'remove' }).then((s) => { settings = s; render(); }));
  await win.hover(mealsCard); await win.click(mealsCard + ' .card-foot .resolve-btn'); await win.waitForTimeout(700);
  ok(!(await titles(W0, 0)).some((t) => t.startsWith('Meals')), 'with “Remove it” set, Resolve all removes the section');
  await J(() => undo()); await win.waitForTimeout(100);
  await J(() => api.setSettings({ resolveMode: 'check' }).then((s) => { settings = s; render(); }));
  await J(() => { selId = curWeek().days[0].children.find((c) => c.title === 'Meals').id; applySel(false); content.focus(); });
  await win.keyboard.press('Control+Enter'); await win.waitForTimeout(150);
  ok(await J(() => curWeek().days[0].children.find((c) => c.title === 'Meals').done), 'Ctrl+Enter resolves the selected section');
  await J(() => undo());

  /* ===== 6. drag & drop ===== */
  const center = (sel) => win.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const drag = async (from, to, shift) => {
    const a = await center(from), b = await center(to);
    await win.mouse.move(a.x, a.y); await win.mouse.down();
    if (shift) await win.keyboard.down('Shift');
    for (let i = 1; i <= 10; i++) await win.mouse.move(a.x + (b.x - a.x) * i / 10, a.y + (b.y - a.y) * i / 10 + 4);
    await win.waitForTimeout(80);
    await win.mouse.up();
    if (shift) await win.keyboard.up('Shift');
    await win.waitForTimeout(250);
  };
  await go(W0, [0]);
  // move "Pull-ups" from Workout into Meals (drop on "Chicken rice bowl")
  await drag('.card-body .row:has-text("Pull-ups") .check', '.card-body .row:has-text("Chicken rice bowl")');
  let sun = await titles(W0, 0);
  ok(sun.some((t) => t.startsWith('Meals') && t.includes('Pull-ups')) && !sun.some((t) => t.startsWith('Workout') && t.includes('Pull-ups')), 'day view: drag a task into another category → moved: ' + JSON.stringify(sun));
  ok(await J(() => nav.path.length) === 1, '(dropping didn’t open anything)');
  await drag('.card-body .row:has-text("Incline DB press") .check', '.card-body .row:has-text("Greek yogurt")', true);
  sun = await titles(W0, 0);
  ok(sun.some((t) => t.startsWith('Meals') && t.includes('Incline DB press')) && sun.some((t) => t.startsWith('Workout') && t.includes('Incline DB press')), 'Shift+drag → copied (both have it)');
  await win.screenshot({ path: SHOTS + '/r12-dragged.png' });
  // week view: move a category to another day, then Shift-copy one
  await go(W0, []); await win.waitForTimeout(500); // let the view's slide-in finish before grabbing a handle
  await drag('.week-row[data-day="1"] .row:has-text("Team meeting") .dot', '.week-row[data-day="3"] .row:has-text("Finish report")');
  ok(!(await titles(W0, 1)).includes('Team meeting') && (await titles(W0, 3)).includes('Team meeting'), 'week view: drag a category to another day → moved');
  await drag('.week-row[data-day="2"] .row:has-text("Soccer practice") .dot', '.week-row[data-day="5"] .row:has-text("Plan Next Week")', true);
  ok((await titles(W0, 2)).includes('Soccer practice') && (await titles(W0, 5)).includes('Soccer practice'), 'Shift+drag a category → copied to that day');
  // Esc cancels
  const before = JSON.stringify(await titles(W0, 4));
  const a = await center('.week-row[data-day="4"] .row:has-text("Side project") .dot');
  await win.mouse.move(a.x, a.y); await win.mouse.down(); await win.mouse.move(a.x, a.y + 40, { steps: 5 }); await win.mouse.move(a.x, a.y + 120, { steps: 5 });
  await win.keyboard.press('Escape'); await win.mouse.up(); await win.waitForTimeout(200);
  ok(JSON.stringify(await titles(W0, 4)) === before && await win.isHidden('.drag-ghost'), 'Esc cancels a drag');
  await J(() => undo());

  /* ===== 7. text opacity ===== */
  const cop = () => J(() => Number(getComputedStyle(document.querySelector('#page')).opacity));
  const bgop = () => J(() => Number(getComputedStyle(document.querySelector('.shell'), '::before').opacity));
  await J(() => api.setSettings({ textOpacity: 0.6 }));
  await win.waitForTimeout(500);
  ok(Math.abs((await cop()) - 0.6) < 0.02, 'Text opacity 60% → text layer at 0.6');
  await J(() => api.setSettings({ inactiveOpacity: 0.5 })); await J(() => document.body.classList.add('inactive')); await win.waitForTimeout(450);
  ok(Math.abs((await cop()) - 0.3) < 0.02 && Math.abs((await bgop()) - 0.5) < 0.02, 'linked: fades with the app (0.6 × 0.5 = 0.3)');
  await J(() => api.setSettings({ textLinked: false })); await win.waitForTimeout(450);
  ok(Math.abs((await cop()) - 0.6) < 0.02 && Math.abs((await bgop()) - 0.5) < 0.02, 'separate: text stays at 0.6 while the glass fades to 0.5');
  await J(() => { document.body.classList.remove('inactive'); return api.setSettings({ textOpacity: 1, textLinked: true }); }); await win.waitForTimeout(300);
  await J(() => settingsModal('look')); await win.waitForTimeout(300);
  ok(await win.isVisible('.field:has-text("Text opacity") .slider') && await win.isVisible('.field:has-text("Fade text with the app") .toggle'), 'Look tab: Text opacity slider + link switch');
  await win.screenshot({ path: SHOTS + '/r12-look.png' });
  await J(() => settingsModal('general')); await win.waitForTimeout(300);
  ok(await win.isVisible('.field:has-text("Resolve all") .seg') && /Next reminder: Call mom|No upcoming/.test(await win.textContent('.next-rem')), 'General: Resolve all setting + next reminder');
  const dataTxt = await win.textContent('.privacy');
  ok(/stored only on this PC/.test(dataTxt) && dataTxt.includes(DATA.split('/').pop()), 'General shows where your data lives: ' + dataTxt.slice(-60));
  await win.screenshot({ path: SHOTS + '/r12-general.png' });
  await J(() => closeSettings());

  /* ===== 8. security: no navigating away, no pop-ups, no permissions ===== */
  const url0 = win.url();
  await J(() => { try { location.href = 'https://example.com/'; } catch (_) {} }); await win.waitForTimeout(400);
  ok(win.url() === url0, 'the app can’t be navigated to a website');
  await J(() => { try { window.open('https://example.com/'); } catch (_) {} }); await win.waitForTimeout(400);
  ok((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, 'pop-up windows are blocked (window.open opens nothing)');
  const geo = await J(() => navigator.permissions.query({ name: 'geolocation' }).then((p) => p.state).catch(() => 'n/a'));
  ok(geo === 'denied', 'browser permissions (e.g. location) are denied: ' + geo);
  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await app.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); }));
