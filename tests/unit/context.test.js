// ContextWatcher: screenshot overlays & other system UI must not count as "a fullscreen app"
const path = require('path');
const APP = require('path').resolve(__dirname, '..', '..');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
// stub electron.screen and winfx
const D = { x: 0, y: 0, width: 1920, height: 1080 };
require.cache[require.resolve(path.join(APP, 'node_modules/electron'))] = { exports: { screen: { screenToDipRect: (_w, r) => r, getDisplayMatching: () => ({ bounds: D }) } } };
let FG = null;
require.cache[require.resolve(path.join(APP, 'src/winfx.js'))] = { exports: { foreground: () => FG, available: () => true } };
const Module = require('module');
const orig = Module._resolveFilename;
Module._resolveFilename = function (req, ...a) { if (req === 'electron') return require.resolve(path.join(APP, 'node_modules/electron')); return orig.call(this, req, ...a); };
const { ContextWatcher, isTransient } = require(path.join(APP, 'src/context.js'));

const seen = [];
const w = new ContextWatcher({ selfHwnd: () => 42, onChange: (i) => seen.push(i) });
const full = { x: 0, y: 0, width: 1920, height: 1080 };
const set = (o) => { FG = { hwnd: 7, pid: 1234, app: 'chrome.exe', title: 'Docs', cls: 'Chrome_WidgetWin_1', visible: true, cloaked: false, rect: { x: 100, y: 100, width: 800, height: 600 }, ...o }; w.tick(); };

set({}); ok(seen.length === 1 && !seen[0].fullscreen && seen[0].app === 'chrome.exe', 'normal app reported');
set({ app: 'game.exe', title: 'Game', cls: 'UnityWndClass', rect: full }); ok(seen.at(-1).fullscreen === true, 'real fullscreen game detected');
set({ app: 'explorer.exe', title: '', cls: 'Progman', rect: full }); ok(seen.at(-1).desktop && !seen.at(-1).fullscreen, 'desktop is never "fullscreen"');
const n = seen.length;
set({ app: 'ScreenClippingHost.exe', title: 'Screen snipping', cls: 'Windows.UI.Core.CoreWindow', rect: full });
ok(seen.length === n, 'Win+Shift+S overlay (Windows 10/older 11) is ignored');
set({ app: 'SnippingTool.exe', title: 'Snipping Tool Overlay', cls: 'Microsoft.UI.Content.DesktopChildSiteBridge', rect: full });
ok(seen.length === n, 'Win+Shift+S overlay (new Snipping Tool) is ignored');
set({ app: 'SomeHost.exe', title: '', cls: 'X', rect: full, visible: false });
ok(seen.length === n, 'an invisible leftover foreground window is ignored');
set({ app: 'SomeHost.exe', title: '', cls: 'X', rect: full, cloaked: true });
ok(seen.length === n, 'a cloaked window is ignored');
set({ app: 'explorer.exe', title: 'Task Switching', cls: 'XamlExplorerHostIslandWindow', rect: full });
ok(seen.length === n, 'Alt+Tab is ignored');
for (const a of ['StartMenuExperienceHost.exe', 'SearchHost.exe', 'ShellExperienceHost.exe', 'GameBar.exe', 'LockApp.exe']) {
  set({ app: a, title: 'x', cls: 'Windows.UI.Core.CoreWindow', rect: full }); ok(seen.length === n, a + ' is ignored');
}
set({ pid: process.pid, app: 'Weekly Plan.exe', title: 'Weekly Plan · Settings', cls: 'Chrome_WidgetWin_1' });
ok(seen.length === n, 'our own Settings window is ignored (same process)');
set({ hwnd: 42, pid: 99, app: 'Weekly Plan.exe', title: 'Weekly Plan' }); ok(seen.length === n, 'our main window is ignored');
set({}); ok(seen.length === n + 1 && !seen.at(-1).fullscreen, 'back to a normal app → reported');
ok(!isTransient({ app: 'notepad.exe', title: 'Untitled', cls: 'Notepad', visible: true }), 'ordinary apps are not transient');
