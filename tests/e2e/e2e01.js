const { _electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), os = require('os');
const APP = require('path').resolve(__dirname, '..', '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-e2e-'));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

// seed data + plugins
fs.writeFileSync(path.join(DATA, 'planner.json'), JSON.stringify({ version: 1, weeks: { '2026-11-29': { days: [
  { id: 'd0', children: [{ id: 'c1', title: 'Workout', done: false, children: [{ id: 'i1', title: 'Bench', done: false, children: [] }] }] },
  ...[1,2,3,4,5,6].map(i => ({ id: 'd'+i, children: [] })) ] } } }));
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ tutorialDone: true, aiTourDone: true, settingsVersion: 2, hotkey: 'Control+Shift+Space', alwaysOnTop: true, glass: 'frosted', bounds: { x: 100, y: 100, width: 700, height: 600 } }));
fs.cpSync(path.join(APP, 'examples/plugins/quick-add'), path.join(DATA, 'plugins/quick-add'), { recursive: true });
fs.mkdirSync(path.join(DATA, 'plugins/mock-ai'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'plugins/mock-ai/plugin.json'), JSON.stringify({ id: 'mock-ai', name: 'Mock AI', main: 'index.js' }));
fs.writeFileSync(path.join(DATA, 'plugins/mock-ai/index.js'), `
module.exports.activate = (ctx) => {
  ctx.ai.registerProvider({ id: 'mock', name: 'Mock', chat: async ({ messages }) => {
    if (!messages[0].content.includes('Workout')) throw new Error('snapshot missing');
    return '\`\`\`json\\n' + JSON.stringify({ reply: 'Added leg day.', ops: [{ op: 'add', parent: { day: 'thursday' }, title: 'Leg day', children: [{ title: 'Squats' }] }] }) + '\\n\`\`\`';
  }});
};`);
fs.mkdirSync(path.join(DATA, 'plugins/broken'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'plugins/broken/plugin.json'), '{"id":"broken","main":"nope.js"}');

(async () => {
  const app = await _electron.launch({
    executablePath: require('electron'),
    args: [APP, '--no-sandbox', '--disable-gpu'],
    env: { ...process.env, WEEKLY_PLAN_DATA_DIR: DATA, NODE_OPTIONS: '' },
    timeout: 30000,
  });
  const win = await app.firstWindow();
  await win.waitForSelector('.week-row', { timeout: 15000 });
  await win.waitForTimeout(1200);
  const main = (fn, arg) => app.evaluate(fn, arg);
  const bounds = () => main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  const wa = await main(({ screen }) => screen.getPrimaryDisplay().workArea);
  console.log('workArea', wa, 'bounds', await bounds());

  const st = JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
  ok(st.settingsVersion === 3 && st.alwaysOnTop === true && st.bounds.expanded && st.bounds.expanded.width === 700, 'settings migrated to v3 (on top, bounds.expanded kept)');
  ok(await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop()), 'window is always on top');
  ok(await win.evaluate(() => !document.querySelector('#btn-top')), 'On top button removed');

  // plugins
  const info = await win.evaluate(() => pluginsInfo);
  ok(info.commands.some(c => c.id === 'quick-add.water') && info.providers.some(p => p.id === 'mock-ai.mock'), 'plugins loaded: commands + AI provider');
  ok(info.plugins.find(p => p.id === 'broken')?.status === 'error', 'broken plugin reported, app unaffected');
  await win.evaluate(() => api.runPluginCommand('quick-add.water'));
  await win.waitForTimeout(300);
  const hyd = await win.evaluate(() => Planner.getWeek().days.filter(d => d.items.some(i => i.title === 'Hydration')).length);
  ok(hyd === 7, 'plugin command applied ops to all 7 days');
  await win.evaluate(() => undo());

  // plugin prompt round-trip
  const p = win.evaluate(() => api.runPluginCommand('quick-add.add-to-today'));
  await win.waitForSelector('.modal .text-in');
  await win.fill('.modal .text-in', 'Meals: Oats, Eggs');
  await win.keyboard.press('Enter');
  await p; await win.waitForTimeout(300);
  const meals = await win.evaluate(() => { const t = Planner.getToday(); const w = Planner.getWeek(t.week); return w.days[t.day].items.find(i => i.title === 'Meals')?.children.map(c => c.title); });
  ok(JSON.stringify(meals) === '["Oats","Eggs"]', 'plugin ui.prompt → apply works: ' + JSON.stringify(meals));

  // AI flow
  const r = await win.evaluate(() => api.askAI({ providerId: 'mock-ai.mock', text: 'add leg day thursday' }));
  ok(r.reply === 'Added leg day.' && r.ops.length === 1, 'AI ask returns parsed reply + ops');
  await win.evaluate((ops) => applyOps(ops, 'AI'), r.ops);
  const thu = await win.evaluate(() => Planner.getWeek('2026-11-29').days[4].items.map(i => i.title + ':' + i.children.map(c => c.title)));
  ok(thu.includes('Leg day:Squats'), 'AI ops applied');

  // compact in place, then back
  const before = await bounds();
  await win.evaluate(() => api.cmd('compact'));
  await win.waitForTimeout(400);
  const cb = await bounds();
  ok(cb.width === 300 && cb.height === 380, 'compact widget size ' + JSON.stringify(cb));
  ok(await win.evaluate(() => document.body.classList.contains('compact')), 'compact widget on (stays on the same screen by default)');
  await win.evaluate(() => api.cmd('compact'));
  await win.waitForTimeout(400);
  const eb = await bounds();
  ok(eb.width === before.width && eb.height === before.height, 'expand restores full size ' + JSON.stringify(eb));

  // full screen → back to default size
  await win.evaluate(() => api.cmd('fullscreen'));
  await win.waitForTimeout(400);
  const fb = await bounds();
  ok(Math.abs(fb.width - wa.width) <= 1 && Math.abs(fb.height - wa.height) <= 1, 'full screen fills work area (taskbar avoided) ' + JSON.stringify(fb));
  await win.evaluate(() => api.cmd('fullscreen'));
  await win.waitForTimeout(400);
  const ub = await bounds();
  ok(ub.width === 560 && ub.height === 680, 'leaving full screen → default size ' + JSON.stringify(ub));

  // anchor
  await win.evaluate(() => api.cmd('anchor', 'top-right'));
  await win.waitForTimeout(300);
  const ab = await bounds();
  ok(ab.x + ab.width === wa.x + wa.width && ab.y === wa.y, 'anchored top-right ' + JSON.stringify(ab));
  await win.evaluate(() => api.cmd('compact'));
  await win.waitForTimeout(400);
  const acb = await bounds();
  ok(acb.x + acb.width === wa.x + wa.width && acb.y === wa.y && acb.width === 300, 'compact keeps the top-right anchor');
  await win.evaluate(() => api.cmd('compact'));
  await win.waitForTimeout(300);

  // layouts
  await win.evaluate(() => api.cmd('layoutSave', 0));
  await win.evaluate(() => api.cmd('anchor', 'bottom-left'));
  await win.waitForTimeout(300);
  await win.evaluate(() => api.cmd('layoutApply', 0));
  await win.waitForTimeout(300);
  const lb = await bounds();
  ok(lb.x + lb.width === wa.x + wa.width && lb.y === wa.y, 'layout 1 restored');

  // snapping on resize
  await win.evaluate(() => api.setBounds({ x: 200, y: 150, width: 400, height: 400, edge: 'se' }));
  await win.waitForTimeout(200);
  await win.evaluate((w) => api.setBounds({ x: 200, y: 150, width: w.x + w.width - 200 - 9, height: 400, edge: 'e', final: true }), wa);
  await win.waitForTimeout(300);
  const sb = await bounds();
  ok(sb.x + sb.width === wa.x + wa.width, 'resize snaps right edge to screen edge');

  // click-through
  await win.evaluate(() => api.cmd('clickThrough'));
  await win.waitForTimeout(200);
  ok(await win.evaluate(() => document.body.classList.contains('clickthrough')), 'click-through on');
  await win.evaluate(() => api.cmd('clickThrough'));
  await win.waitForTimeout(200);
  ok(await win.evaluate(() => !document.body.classList.contains('clickthrough')), 'click-through off');

  // keyboard: Ctrl+→ week, Shift+→ open
  await win.evaluate(() => { nav.path = []; nav.weekKey = '2026-11-29'; selId = 'd0'; render(); document.body.focus(); });
  await win.keyboard.press('Control+ArrowRight'); await win.waitForTimeout(300);
  ok(await win.evaluate(() => nav.weekKey) === '2026-12-06', 'Ctrl+→ next week');
  await win.keyboard.press('Control+ArrowLeft'); await win.waitForTimeout(300);
  await win.evaluate(() => { selId = 'd0'; applySel(); });
  await win.keyboard.press('Shift+ArrowRight'); await win.waitForTimeout(300);
  ok(await win.evaluate(() => nav.path.join()) === 'd0', 'Shift+→ opens the day');

  // context settings round-trip (watcher is Windows-only; must not break here)
  const s2 = await win.evaluate(() => api.setSettings({ context: { enabled: true, fullscreenAction: 'fade', rules: [{ id: 'r1', match: 'code', action: 'category', value: 'Workout' }] } }));
  ok(s2.context.rules.length === 1 && s2.context.fullscreenAction === 'fade', 'context rules saved');

  // Esc hides
  await main(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; global.__min = 0; const o = w.minimize.bind(w); w.minimize = () => { global.__min++; o(); }; });
  await win.keyboard.press('Escape'); await win.waitForTimeout(400);
  ok(await main(() => global.__min) === 1, 'Esc hides the overlay (minimize called)');

  await app.close();
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'planner.json'), 'utf8'));
  ok(JSON.stringify(saved).includes('Leg day'), 'data persisted on quit');
  const st2 = JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
  ok(st2.layouts[0] && st2.context.rules.length === 1, 'layouts + context persisted');
  console.log('done', DATA);
})().catch((e) => { console.error(e); process.exit(1); });
