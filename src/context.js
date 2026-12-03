'use strict';
/* Context awareness: watches which app/window is in front (Windows) and reports changes.
 * Polls once a second with a handful of cheap user32 calls; stops entirely when no
 * rule needs it, so it costs nothing when unused. */
const { screen } = require('electron');
const winfx = require('./winfx');

const DESKTOP_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']);

/* Brief system overlays aren't "the app you're using": taking a screenshot (Win+Shift+S), Start, search,
 * Alt+Tab / Task view, notifications, Game Bar, the emoji panel… Several of them cover the whole screen,
 * so without this they looked like a fullscreen game and set off the fullscreen action (e.g. compact).
 * While one is in front, the last real context is kept. */
const TRANSIENT_APPS = new Set([
  'screenclippinghost.exe', 'snippingtool.exe', 'screensketch.exe',                 // Snipping Tool / Snip & Sketch
  'sharex.exe', 'greenshot.exe', 'lightshot.exe', 'snagit32.exe', 'snagitcapture.exe', 'flameshot.exe', // other screenshot tools
  'startmenuexperiencehost.exe', 'searchhost.exe', 'searchapp.exe', 'searchui.exe',   // Start & search
  'shellexperiencehost.exe', 'shellhost.exe', 'textinputhost.exe', 'lockapp.exe',     // flyouts, notifications, emoji panel, lock screen
  'gamebar.exe', 'gamebarftserver.exe', 'consent.exe',                                // Game Bar, UAC
  'powertoys.powerlauncher.exe',
]);
const TRANSIENT_CLASSES = new Set([
  'MultitaskingViewFrame', 'XamlExplorerHostIslandWindow', 'ForegroundStaging', 'TaskSwitcherWnd', 'TaskSwitcherOverlayWnd', // Alt+Tab / Task view
  'NotifyIconOverflowWindow', 'TopLevelWindowForOverflowXamlIsland', 'Shell_InputSwitchTopLevelWindow', '#32768',           // tray overflow, input switcher, menus
]);
const TRANSIENT_TITLES = /^(screen snipping|snipping tool overlay|screen clipping)$/i;
function isTransient(fg) {
  if (!fg) return true;
  if (fg.visible === false || fg.cloaked === true) return true;
  if (TRANSIENT_APPS.has(String(fg.app || '').toLowerCase())) return true;
  if (TRANSIENT_CLASSES.has(fg.cls)) return true;
  return TRANSIENT_TITLES.test(String(fg.title || '').trim());
}

class ContextWatcher {
  constructor({ selfHwnd, onChange, interval = 1000 }) {
    this.selfHwnd = selfHwnd;
    this.onChange = onChange;
    this.interval = interval;
    this.timer = null;
    this.lastKey = null;
    this.current = null;
  }

  get supported() { return process.platform === 'win32' && winfx.available(); }

  start() {
    if (this.timer || !this.supported) return;
    this.timer = setInterval(() => this.tick(), this.interval);
    this.tick();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.lastKey = null;
  }

  tick() {
    const fg = winfx.foreground();
    if (!fg) return;
    // ignore our own windows (the app and its Settings window) and brief system overlays: keep the last context
    if (fg.pid === process.pid || (this.selfHwnd && fg.hwnd === this.selfHwnd())) return;
    if (isTransient(fg)) return;
    let fullscreen = false;
    try {
      if (!DESKTOP_CLASSES.has(fg.cls) && fg.rect.width > 0) {
        const dip = screen.screenToDipRect(null, fg.rect);
        const d = screen.getDisplayMatching(dip).bounds;
        fullscreen = dip.x <= d.x + 1 && dip.y <= d.y + 1 &&
          dip.x + dip.width >= d.x + d.width - 1 && dip.y + dip.height >= d.y + d.height - 1;
      }
    } catch (_) { /* screenToDipRect is Windows-only */ }
    const info = {
      app: fg.app || '',
      title: fg.title || '',
      desktop: DESKTOP_CLASSES.has(fg.cls),
      fullscreen,
    };
    const key = `${info.app}\u0000${info.title}\u0000${info.fullscreen}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.current = info;
    this.onChange(info);
  }
}

/** Does a rule's text match this context? Matches the app name (with or without .exe) or the window title. */
function ruleMatches(rule, info) {
  const q = String(rule.match || '').trim().toLowerCase();
  if (!q || !info) return false;
  const app = info.app.toLowerCase();
  return app.includes(q) || app.replace(/\.exe$/, '') === q.replace(/\.exe$/, '') || info.title.toLowerCase().includes(q);
}

module.exports = { ContextWatcher, ruleMatches, isTransient };
