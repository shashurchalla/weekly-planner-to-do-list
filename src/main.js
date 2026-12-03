'use strict';
const { app, BrowserWindow, ipcMain, globalShortcut, dialog, screen, nativeTheme, Tray, Menu, shell, systemPreferences, Notification, powerMonitor, session } = require('electron');
const path = require('path');
const fs = require('fs');
const winfx = require('./winfx');
const pos = require('./positioning');
const { ContextWatcher, ruleMatches } = require('./context');
const { PluginHost } = require('./plugins');
const ai = require('./ai');
const { AIConnections, sanitizeAI, CATALOG } = require('./ai-connect');
const memory = require('./memory');

// Optional: keep data somewhere else (e.g. next to the .exe, or for tests).
if (process.env.WEEKLY_PLAN_DATA_DIR) app.setPath('userData', path.resolve(process.env.WEEKLY_PLAN_DATA_DIR));
// Footprint: skip Chromium services an overlay never uses.
app.commandLine.appendSwitch('disable-features', 'SpareRendererForSitePerProcess,HardwareMediaKeyHandling,MediaSessionService');

const APP_ID = 'com.shashu.weeklyplan';
const SETTINGS_VERSION = 3;
const DEFAULT_SIZE = { expanded: { width: 560, height: 680 }, compact: { width: 300, height: 380 } };
const MIN_SIZE = { expanded: { width: 320, height: 240 }, compact: { width: 220, height: 150 } };
const CONTEXT_ACTIONS = ['hide', 'show', 'fade', 'clickthrough', 'compact', 'category'];

const DEFAULT_SETTINGS = {
  settingsVersion: SETTINGS_VERSION,
  hotkey: 'Control+Shift+Space',
  clickThroughHotkey: 'Control+Alt+Space',
  alwaysOnTop: true,
  glass: 'frosted',
  bgOpacity: 0.5,
  inactiveOpacity: 0.7,
  clickThroughOpacity: 0.45,
  compact: false,
  bounds: { expanded: null, compact: null },
  anchor: { expanded: null, compact: null },
  snapToEdges: true,
  followMouse: false,
  layouts: [null, null, null, null],
  context: { enabled: true, fullscreenAction: 'none', rules: [] },
  ai: { connections: [] },   // built-in AI connections (first = main, rest = backups)
  keybinds: {},              // in-app shortcut overrides: { actionId: ["Ctrl+E", ...] }
  aiConfirm: true,           // preview AI changes before applying them
  aiMemory: true,            // let the AI keep notes about you (ai-memory.md)
  jumpToToday: false,        // jump to today when the window comes back / turns into the widget
  settingsWindowBounds: null, // where the popped-out Settings window was last
  keyRecordDelay: 5,         // seconds to wait after you press a new shortcut before it's saved (0–10)
  keyRecordTip: true,        // show the "press keys, then wait" tip when setting a shortcut
  startWithWindows: false,   // open when you sign in to Windows
  startHidden: false,        // …and if so, start tucked into the taskbar (bring it up with the shortcut)
  startupAsked: false,       // the one-time "start with Windows?" question has been answered
  animations: true,          // grow from / shrink into the taskbar when opening, hiding and closing
  resolveMode: 'check',      // "Resolve all": 'check' ticks everything off, 'remove' deletes the section
  textOpacity: 1,            // how solid the text is (0.1–1)
  textLinked: true,          // text fades along with the app (unfocused / click-through); off = keeps its own opacity
  showHints: true,           // the key hints bar at the bottom
  aiDock: true,              // the AI bar slides up into the title bar when you scroll
  fontScale: 1,              // text size, 0.8–1.5 (Settings → Look)
  uiAnims: true,             // small animations (add, remove, resolve, moving between views)
  tutorialDone: false,       // the first-run tutorial has been finished or skipped
  aiTourDone: false,         // the AI guide (first time you open Settings → AI) has been finished or skipped
  memDefaults: 0,            // the default AI memory preferences have been added (once)
  theme: {},                 // your colours (#rrggbb): accent, tint, text, temp, repeat, remind — missing = default
};
const clampDelay = (v, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n * 2) / 2)) : d; };

let win = null;
let tray = null;
let settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
let effectiveGlass = 'clear';
let plugins = null;
let aiConns = null;
let watcher = null;
const hotkeys = { main: null, click: null };
// runtime-only state (never persisted)
const rt = {
  fullscreen: false, fsPrev: null, suppressUntil: 0,
  clickUser: false, clickCtx: false, ctxFade: false,
  ctxKey: null, ctxAction: null, hiddenByCtx: false, compactByCtx: false,
  context: null, liveContext: false,
};

const mode = () => (settings.compact ? 'compact' : 'expanded');
const userDir = () => app.getPath('userData');
const dataFile = () => path.join(userDir(), 'planner.json');
const settingsFile = () => path.join(userDir(), 'settings.json');
const iconFile = () => path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const send = (ch, v) => { if (win && !win.isDestroyed()) win.webContents.send(ch, v); };
let settingsWin = null; // Settings popped out into its own window
const liveSettingsWin = () => (settingsWin && !settingsWin.isDestroyed() ? settingsWin : null);
// events both windows care about (state, settings, AI, plugins, context)
const sendAll = (ch, v) => { send(ch, v); const sw = liveSettingsWin(); if (sw) sw.webContents.send(ch, v); };
// to every window except the one that made the change (it already has it; an echo could undo a quicker second change)
const sendOthers = (sender, ch, v) => {
  if (win && !win.isDestroyed() && win.webContents !== sender) win.webContents.send(ch, v);
  const sw = liveSettingsWin(); if (sw && sw.webContents !== sender) sw.webContents.send(ch, v);
};

/* ======================= persistence ======================= */
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) {
    try { return JSON.parse(fs.readFileSync(file + '.bak', 'utf8')); } catch (_) { return fallback; }
  }
}
function writeJSONAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  if (fs.existsSync(file)) { try { fs.copyFileSync(file, file + '.bak'); } catch (_) {} }
  fs.renameSync(tmp, file);
}
let settingsTimer = null;
function saveSettings(now) {
  clearTimeout(settingsTimer);
  const write = () => { try { writeJSONAtomic(settingsFile(), settings); } catch (e) { console.error(e); } };
  if (now) write(); else settingsTimer = setTimeout(write, 300);
}
const clamp01 = (v, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d; };
const isRect = (b) => b && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(b[k]));

function sanitizeContext(c) {
  const out = { enabled: c?.enabled !== false, fullscreenAction: 'none', rules: [] };
  if (CONTEXT_ACTIONS.includes(c?.fullscreenAction) && c.fullscreenAction !== 'category') out.fullscreenAction = c.fullscreenAction;
  if (Array.isArray(c?.rules)) {
    out.rules = c.rules.filter((r) => r && typeof r.match === 'string' && CONTEXT_ACTIONS.includes(r.action)).slice(0, 50)
      .map((r) => ({ id: String(r.id || Math.random().toString(36).slice(2, 9)), match: r.match.slice(0, 120), action: r.action, value: String(r.value || '').slice(0, 120) }));
  }
  return out;
}

function sanitizeKeybinds(k) {
  const out = {};
  if (!k || typeof k !== 'object') return out;
  for (const [id, combos] of Object.entries(k).slice(0, 200)) {
    if (!/^[\w.-]{1,60}$/.test(id) || !Array.isArray(combos)) continue;
    out[id] = combos.filter((c) => typeof c === 'string' && c.length <= 40).slice(0, 4);
  }
  return out;
}

const THEME_KEYS = ['accent', 'tint', 'text', 'temp', 'repeat', 'remind'];
/** Only known colour slots, only #rrggbb values. */
function cleanTheme(t) {
  const out = {};
  if (t && typeof t === 'object') for (const k of THEME_KEYS) if (typeof t[k] === 'string' && /^#[0-9a-f]{6}$/i.test(t[k])) out[k] = t[k].toLowerCase();
  return out;
}
function cleanFontScale(v) { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.min(1.5, Math.max(0.8, n)) * 100) / 100 : 1; }
function loadSettings() {
  const raw = readJSON(settingsFile(), {}) || {};
  const v = raw.settingsVersion || 1;
  if (v < 2) { raw.alwaysOnTop = true; delete raw.material; delete raw.maximized; }
  if (v < 3 && isRect(raw.bounds)) raw.bounds = { expanded: raw.bounds, compact: null };
  const d = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  settings = {
    ...d, ...raw,
    settingsVersion: SETTINGS_VERSION,
    bounds: { ...d.bounds, ...(raw.bounds && !isRect(raw.bounds) ? raw.bounds : {}) },
    anchor: { ...d.anchor, ...(raw.anchor || {}) },
    context: sanitizeContext(raw.context || d.context),
    layouts: Array.isArray(raw.layouts) ? [0, 1, 2, 3].map((i) => raw.layouts[i] || null) : d.layouts,
    ai: sanitizeAI(raw.ai),
    keybinds: sanitizeKeybinds(raw.keybinds),
  };
  if (!isRect(settings.settingsWindowBounds)) settings.settingsWindowBounds = null;
  settings.keyRecordDelay = clampDelay(settings.keyRecordDelay, 5);
  settings.keyRecordTip = settings.keyRecordTip !== false;
  for (const k of ['startWithWindows', 'startHidden', 'startupAsked']) settings[k] = !!settings[k];
  settings.animations = settings.animations !== false;
  settings.resolveMode = settings.resolveMode === 'remove' ? 'remove' : 'check';
  settings.textOpacity = Math.max(0.1, clamp01(settings.textOpacity, 1));
  settings.textLinked = settings.textLinked !== false;
  settings.showHints = settings.showHints !== false;
  settings.aiDock = settings.aiDock !== false;
  settings.fontScale = cleanFontScale(settings.fontScale);
  settings.uiAnims = settings.uiAnims !== false;
  settings.tutorialDone = !!settings.tutorialDone;
  settings.aiTourDone = !!settings.aiTourDone;
  settings.theme = cleanTheme(settings.theme);
  for (const m of ['expanded', 'compact']) {
    if (!isRect(settings.bounds[m])) settings.bounds[m] = null;
    if (!pos.ANCHORS.includes(settings.anchor[m])) settings.anchor[m] = null;
  }
  settings.bgOpacity = clamp01(settings.bgOpacity, d.bgOpacity);
  settings.inactiveOpacity = clamp01(settings.inactiveOpacity, d.inactiveOpacity);
  settings.clickThroughOpacity = clamp01(settings.clickThroughOpacity, d.clickThroughOpacity);
  if (!['frosted', 'clear', 'solid'].includes(settings.glass)) settings.glass = 'frosted';
  saveSettings(true);
}

/* ======================= geometry ======================= */
const waOf = (b) => screen.getDisplayMatching(b).workArea;
function isOnScreen(b) {
  if (!isRect(b)) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    const ix = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
    const iy = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
    return ix > 80 && iy > 40;
  });
}
function setBoundsProg(b) {
  if (!win) return;
  rt.suppressUntil = Date.now() + 500;
  win.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
}
function initialBounds() {
  const m = mode();
  const saved = settings.bounds[m];
  if (isOnScreen(saved)) {
    const wa = waOf(saved);
    return settings.anchor[m] ? pos.anchorBounds(settings.anchor[m], saved, wa) : pos.clampToArea(saved, wa);
  }
  const wa = screen.getPrimaryDisplay().workArea;
  return m === 'compact'
    ? pos.anchorBounds('top-right', DEFAULT_SIZE.compact, wa)
    : pos.anchorBounds('center', DEFAULT_SIZE.expanded, wa);
}
function persistBoundsNow() {
  if (!win || win.isDestroyed() || win.isMinimized() || rt.fullscreen) return;
  settings.bounds[mode()] = win.getBounds();
  saveSettings();
}
function ensureOnScreen() {
  if (!win) return;
  const b = win.getBounds();
  if (rt.fullscreen) { setBoundsProg(waOf(b)); return; }
  const anchor = settings.anchor[mode()];
  let nb;
  if (!isOnScreen(b)) nb = pos.anchorBounds(anchor || 'center', b, screen.getPrimaryDisplay().workArea);
  else nb = anchor ? pos.anchorBounds(anchor, b, waOf(b)) : pos.clampToArea(b, waOf(b));
  if (!pos.sameRect(nb, b, 0)) { setBoundsProg(nb); persistBoundsNow(); }
}

/* ======================= window ======================= */
function applyAlwaysOnTop() {
  if (!win) return;
  // 'screen-saver' level keeps it above most windows, including borderless-fullscreen apps
  for (const w of [win, liveSettingsWin()].filter(Boolean)) {
    if (settings.alwaysOnTop) w.setAlwaysOnTop(true, 'screen-saver');
    else w.setAlwaysOnTop(false);
  }
}
const blurOn = new WeakMap(); // window -> blur currently applied
function glassFor(w) {
  if (!w || w.isDestroyed()) return false;
  // in click-through the blur is dropped, so a low click-through opacity (down to 1%) really is nearly invisible
  const ct = w === win && clickThroughOn();
  if (settings.glass === 'frosted' && !ct) { const ok = winfx.setBlur(w, true); blurOn.set(w, ok); return ok; }
  // only touch the window effect if blur was on (a window that was never blurred is already clear)
  if (blurOn.get(w)) { winfx.setBlur(w, false); blurOn.set(w, false); }
  return false;
}
function applyGlass() {
  if (!win) return effectiveGlass;
  const ok = glassFor(win);
  // (blur is paused during click-through on purpose — that doesn't mean it's unavailable)
  if (!(settings.glass === 'frosted' && clickThroughOn())) effectiveGlass = settings.glass === 'frosted' ? (ok ? 'frosted' : 'clear') : settings.glass;
  else effectiveGlass = winfx.available() ? 'frosted' : 'clear';
  glassFor(liveSettingsWin());
  return effectiveGlass;
}
const clickThroughOn = () => rt.clickUser || rt.clickCtx;

function sendState() {
  sendAll('state', {
    alwaysOnTop: settings.alwaysOnTop,
    fullscreen: rt.fullscreen,
    compact: settings.compact,
    clickThrough: clickThroughOn(),
    ctxFade: rt.ctxFade,
    glass: effectiveGlass,
    bgOpacity: settings.bgOpacity,
    inactiveOpacity: settings.inactiveOpacity,
    clickThroughOpacity: settings.clickThroughOpacity,
    textOpacity: settings.textOpacity,
    textLinked: settings.textLinked !== false,
    minSize: MIN_SIZE[mode()],
    hotkey: settings.hotkey,
    clickThroughHotkey: settings.clickThroughHotkey,
    displays: screen.getAllDisplays().length,
    layouts: settings.layouts.map((l) => (l ? { name: l.name, mode: l.mode } : null)),
  });
  updateTray();
}

function createWindow() {
  const m = mode();
  win = new BrowserWindow({
    ...initialBounds(),
    minWidth: MIN_SIZE[m].width,
    minHeight: MIN_SIZE[m].height,
    show: false,
    frame: false,
    transparent: true,          // see-through, and stays see-through when unfocused
    backgroundColor: '#00000000',
    hasShadow: false,
    maximizable: false,
    fullscreenable: false,
    resizable: true,
    icon: iconFile(),
    title: 'Weekly Plan',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  applyAlwaysOnTop();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    winfx.setRounded(win, true);
    applyGlass();
    sendState();
    if (LAUNCHED_AT_LOGIN && settings.startHidden) { setOp(0); send('win:anim', { kind: 'pose', ...animVector() }); win.minimize(); return; } // tucked into the taskbar
    if (animationsOn()) setOp(0);
    win.show();
    animateIn();
  });
  win.webContents.once('did-finish-load', () => { plugins.loadAll().catch(() => {}); });
  win.on('show', () => { if (settings.glass === 'frosted') applyGlass(); updateTray(); });
  win.on('restore', () => { applyAlwaysOnTop(); if (settings.glass === 'frosted') applyGlass(); updateTray(); if (rt.opacity < 1) animateIn(); });
  win.on('minimize', () => {
    updateTray();
    // however it got minimized (shortcut, Win+M, a rule…), stay invisible until it's back so the return can grow in
    if (animationsOn()) { clearInterval(opTimer); setOp(0); send('win:anim', { kind: 'pose', ...animVector() }); }
  });
  // (checked a moment later: when it starts hidden, Windows reports "show" just before "minimized")
  win.on('show', () => setTimeout(() => { if (win && rt.opacity < 1 && !win.isMinimized() && !rt.hiding) animateIn(); }, 80));
  win.on('focus', () => { if (rt.opacity < 1 && !rt.hiding && !win.isMinimized()) animateIn(); }); // safety net: never stay invisible

  // Make "Pin to taskbar" point at the real portable .exe (not the temp unpack folder).
  if (process.platform === 'win32') {
    try {
      const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
      const iconDest = path.join(userDir(), 'icon.ico');
      fs.mkdirSync(userDir(), { recursive: true });
      fs.copyFileSync(iconFile(), iconDest);
      win.setAppDetails({ appId: APP_ID, appIconPath: iconDest, appIconIndex: 0, relaunchCommand: `"${exe}"`, relaunchDisplayName: 'Weekly Plan' });
    } catch (e) { console.error(e); }
  }

  let boundsTimer = null;
  const persistSoon = () => { clearTimeout(boundsTimer); boundsTimer = setTimeout(persistBoundsNow, 350); };
  win.on('resize', persistSoon);
  win.on('move', persistSoon);
  // End of a user drag: keep it inside the work area (off the taskbar), snap to nearby edges, remember the anchor.
  win.on('moved', () => {
    if (Date.now() < rt.suppressUntil || rt.fullscreen || !settings.snapToEdges) return;
    const b = win.getBounds();
    const wa = waOf(b);
    const nb = pos.snapMove(b, wa);
    if (!pos.sameRect(nb, b, 0)) setBoundsProg(nb);
    settings.anchor[mode()] = pos.detectAnchor(nb, wa);
    persistBoundsNow();
  });
  win.on('focus', () => send('win:focus', true));
  win.on('blur', () => send('win:focus', false));
  win.on('close', () => { const sw = liveSettingsWin(); if (sw) sw.destroy(); }); // closing the app closes its Settings too
  win.on('closed', () => { win = null; });
}

/* ======================= open / hide / close animation =======================
 * The window grows out of (and shrinks back into) the taskbar: the page scales toward the taskbar side while
 * the whole window (blur included) fades. While it's tucked away it stays invisible, so whatever brings it back
 * (shortcut, taskbar click, tray) never flashes the full window first. */
const ANIM = { out: 200, in: 260 };
let opTimer = null;
rt.opacity = 1;
rt.hiding = false;
rt.lastIn = 0;
let animSeq = 0;
let taskbarCentered = null; // Windows 11 centres taskbar icons unless you change it
function detectTaskbarAlignment() {
  if (process.platform !== 'win32') return;
  const build = Number(String(require('os').release()).split('.')[2] || 0);
  taskbarCentered = build >= 22000;
  try {
    require('child_process').execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', '/v', 'TaskbarAl'], { windowsHide: true, timeout: 3000 }, (err, out) => {
      if (!err && /TaskbarAl\s+REG_DWORD\s+0x0\b/i.test(String(out))) taskbarCentered = false;
    });
  } catch (_) {}
}
function animationsOn() {
  if (settings.animations === false) return false;
  try { if (systemPreferences.getAnimationSettings && systemPreferences.getAnimationSettings().prefersReducedMotion) return false; } catch (_) {}
  return true;
}
function setOp(v) {
  rt.opacity = Math.max(0, Math.min(1, v));
  try { if (win && !win.isDestroyed()) win.setOpacity(rt.opacity); } catch (_) {}
}
function rampOpacity(to, ms) {
  clearInterval(opTimer);
  const from = rt.opacity, t0 = Date.now();
  if (!ms || from === to) { setOp(to); return; }
  opTimer = setInterval(() => {
    const k = Math.min(1, (Date.now() - t0) / ms);
    const e = to > from ? 1 - Math.pow(1 - k, 3) : k * k; // ease out when appearing, ease in when leaving
    setOp(from + (to - from) * e);
    if (k >= 1) clearInterval(opTimer);
  }, 15);
}
/** Where the app's taskbar button probably is (screen coordinates). */
function taskbarPoint(b) {
  const d = screen.getDisplayMatching(b);
  const db = d.bounds, wa = d.workArea;
  const gaps = { top: wa.y - db.y, bottom: db.y + db.height - (wa.y + wa.height), left: wa.x - db.x, right: db.x + db.width - (wa.x + wa.width) };
  let edge = 'bottom';
  for (const k of ['top', 'left', 'right']) if (gaps[k] > gaps[edge]) edge = k;
  const midX = taskbarCentered ? db.x + db.width / 2 : b.x + b.width / 2;
  const midY = b.y + b.height / 2;
  const t = Math.max(gaps[edge], 24) / 2;
  if (edge === 'bottom') return { x: midX, y: db.y + db.height - t };
  if (edge === 'top') return { x: midX, y: db.y + t };
  if (edge === 'left') return { x: db.x + t, y: midY };
  return { x: db.x + db.width - t, y: midY };
}
function animVector() {
  const b = win.getBounds();
  const p = taskbarPoint(b);
  return { ox: Math.round(p.x - b.x), oy: Math.round(p.y - b.y), w: b.width, h: b.height };
}
/** Shrink into the taskbar, then `then()` (minimize / close). */
function animateOut(then) {
  if (!win || win.isDestroyed()) return then && then();
  const seq = ++animSeq;
  if (!animationsOn() || !win.isVisible() || win.isMinimized()) { rt.hiding = false; return then && then(); }
  rt.hiding = true;
  send('win:anim', { kind: 'out', ms: ANIM.out, ...animVector() });
  rampOpacity(0, ANIM.out);
  setTimeout(() => {
    if (seq !== animSeq) return; // it was called back in the meantime
    rt.hiding = false;
    if (then) then();
  }, ANIM.out + 20);
}
/** Grow out of the taskbar (after the window is shown / restored). */
function animateIn() {
  if (!win || win.isDestroyed()) return;
  if (!animationsOn()) { ++animSeq; rt.hiding = false; clearInterval(opTimer); setOp(1); send('win:anim', { kind: 'reset' }); return; }
  if (Date.now() - rt.lastIn < 120 && !rt.hiding) return; // restore + show fire together
  ++animSeq;
  rt.hiding = false;
  rt.lastIn = Date.now();
  send('win:anim', { kind: 'in', ms: ANIM.in, ...animVector() });
  rampOpacity(1, Math.round(ANIM.in * 0.8));
}

function bringToFront() {
  if (!win) return;
  if (rt.opacity === 1 && !win.isVisible() && animationsOn()) setOp(0); // first show: start invisible
  if (win.isMinimized()) win.restore();
  if (settings.followMouse) {
    const target = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    if (target.id !== screen.getDisplayMatching(win.getBounds()).id) moveToDisplay(target);
  }
  win.show();
  // Windows blocks focus-stealing; briefly forcing top-most reliably raises the window.
  if (!settings.alwaysOnTop) win.setAlwaysOnTop(true, 'screen-saver');
  win.focus();
  win.moveTop();
  if (!settings.alwaysOnTop) setTimeout(() => win && win.setAlwaysOnTop(false), 150);
  if (rt.opacity < 1 || rt.hiding) animateIn();
  send('win:summoned');
}
function hideOverlay() { if (win && !win.isMinimized() && !rt.hiding) animateOut(() => { if (win && !win.isMinimized()) win.minimize(); }); }
// Show/hide hotkey: if it's on screen (floating, or focused) hide it to the taskbar; otherwise bring it back.
function toggleOverlay() {
  if (!win) return;
  if (rt.hiding) { bringToFront(); return; } // pressed again while it's shrinking away → come back
  const onScreen = win.isVisible() && !win.isMinimized();
  if (onScreen && (win.isFocused() || settings.alwaysOnTop || clickThroughOn())) hideOverlay();
  else bringToFront();
}

/* ======================= start with Windows ======================= */
const startupSupported = () => process.platform === 'win32' || process.platform === 'darwin' || process.env.WEEKLY_PLAN_FAKE_STARTUP === '1';
const LAUNCHED_AT_LOGIN = process.argv.includes('--startup');
function startupExe() { return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath; } // the real portable .exe, not its temp unpack folder
function applyStartup() {
  if (!startupSupported()) return false;
  try {
    // Re-written on every launch while it's on, so it follows the .exe if you move it.
    app.setLoginItemSettings({ openAtLogin: !!settings.startWithWindows, path: startupExe(), args: ['--startup'], name: 'Weekly Plan' });
    return true;
  } catch (e) { pluginLog('startup: ' + e.message); return false; }
}

function setAlwaysOnTop(v) {
  settings.alwaysOnTop = !!v;
  applyAlwaysOnTop();
  saveSettings();
  sendState();
  return settings.alwaysOnTop;
}

/* ----- full screen (custom: transparent windows can't use the native maximize) ----- */
function toggleFullscreen() {
  if (!win) return;
  if (!rt.fullscreen) {
    if (win.isMinimized()) win.restore();
    rt.fsPrev = win.getBounds();
    rt.fullscreen = true;
    setBoundsProg(waOf(rt.fsPrev)); // work area = full screen minus the taskbar
  } else {
    // Leaving full screen always returns to the compact default size, at the spot it was before.
    rt.fullscreen = false;
    const prev = rt.fsPrev || win.getBounds();
    const size = DEFAULT_SIZE[mode()];
    const wa = waOf(prev);
    const anchor = settings.anchor[mode()];
    const nb = anchor ? pos.anchorBounds(anchor, size, wa) : pos.clampToArea({ x: prev.x, y: prev.y, ...size }, wa);
    setBoundsProg(nb);
    settings.bounds[mode()] = nb;
    saveSettings();
  }
  sendState();
}

/* ----- compact widget <-> full interface, in the same window ----- */
function setCompact(on, opts = {}) {
  if (!win || settings.compact === !!on) return;
  if (rt.fullscreen) rt.fullscreen = false;
  else persistBoundsNow();
  const cur = win.getBounds();
  settings.compact = !!on;
  if (!opts.fromContext) rt.compactByCtx = false;
  const m = mode();
  const stored = settings.bounds[m];
  const size = stored ? { width: stored.width, height: stored.height } : DEFAULT_SIZE[m];
  const wa = waOf(cur);
  const anchor = settings.anchor[m];
  const nb = anchor ? pos.anchorBounds(anchor, size, wa) : pos.resizeInPlace(cur, size, wa);
  win.setMinimumSize(MIN_SIZE[m].width, MIN_SIZE[m].height);
  setBoundsProg(nb);
  settings.bounds[m] = nb;
  saveSettings();
  sendState();
}

/* ----- click-through: mouse passes to whatever is underneath ----- */
function applyClickThrough() {
  if (!win) return;
  win.setIgnoreMouseEvents(clickThroughOn());
  if (settings.glass === 'frosted') glassFor(win);
  sendState();
}
function toggleClickThrough() {
  if (clickThroughOn()) {
    rt.clickUser = false; rt.clickCtx = false; // user override beats a context rule
    applyClickThrough();
    bringToFront();
  } else {
    rt.clickUser = true;
    applyClickThrough();
    if (win && win.isMinimized()) { win.showInactive(); animateIn(); }
  }
}

/* ----- multi-monitor ----- */
function moveToDisplay(d) {
  if (!win || !d) return;
  const b = win.getBounds();
  if (rt.fullscreen) { setBoundsProg(d.workArea); return; }
  const anchor = settings.anchor[mode()];
  const nb = anchor ? pos.anchorBounds(anchor, b, d.workArea) : pos.relocate(b, waOf(b), d.workArea);
  setBoundsProg(nb);
  persistBoundsNow();
}
function moveToNextDisplay() {
  const ds = screen.getAllDisplays().sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
  if (ds.length < 2 || !win) return false;
  const cur = screen.getDisplayMatching(win.getBounds());
  const i = ds.findIndex((d) => d.id === cur.id);
  moveToDisplay(ds[(i + 1) % ds.length]);
  return true;
}
function setAnchor(anchor) {
  if (!win || !pos.ANCHORS.includes(anchor)) return;
  if (rt.fullscreen) rt.fullscreen = false;
  const b = win.getBounds();
  const nb = pos.anchorBounds(anchor, b, waOf(b));
  setBoundsProg(nb);
  // corners and full-height sides stay anchored (survive resolution / display changes); middles don't
  settings.anchor[mode()] = ['center', 'top', 'bottom', 'left', 'right'].includes(anchor) ? null : anchor;
  settings.bounds[mode()] = nb;
  saveSettings();
  sendState();
}

/* ----- saved layouts (position + size + mode + display) ----- */
function saveLayout(i) {
  if (!win || i < 0 || i > 3) return false;
  const b = rt.fullscreen ? (rt.fsPrev || win.getBounds()) : win.getBounds();
  const d = screen.getDisplayMatching(b);
  const old = settings.layouts[i];
  settings.layouts[i] = { name: old?.name || `Layout ${i + 1}`, mode: mode(), displayId: d.id, workArea: d.workArea, bounds: b, anchor: settings.anchor[mode()] || null };
  saveSettings();
  sendState();
  return true;
}
function applyLayout(i) {
  const L = settings.layouts[i];
  if (!win || !L || !isRect(L.bounds)) return false;
  rt.fullscreen = false;
  settings.compact = L.mode === 'compact';
  const m = mode();
  const d = screen.getAllDisplays().find((x) => x.id === L.displayId);
  const wa = d ? d.workArea : screen.getPrimaryDisplay().workArea;
  const nb = L.anchor ? pos.anchorBounds(L.anchor, L.bounds, wa)
    : d ? pos.clampToArea(L.bounds, wa) : pos.relocate(L.bounds, L.workArea || wa, wa);
  win.setMinimumSize(MIN_SIZE[m].width, MIN_SIZE[m].height);
  if (win.isMinimized()) win.restore();
  setBoundsProg(nb);
  settings.anchor[m] = L.anchor || null;
  settings.bounds[m] = nb;
  saveSettings();
  sendState();
  return true;
}

/* ======================= hotkeys ======================= */
function registerHotkeys() {
  for (const k of ['main', 'click']) {
    if (hotkeys[k]) { try { globalShortcut.unregister(hotkeys[k]); } catch (_) {} hotkeys[k] = null; }
  }
  const reg = (accel, fn) => { if (!accel) return null; try { return globalShortcut.register(accel, fn) ? accel : null; } catch (_) { return null; } };
  hotkeys.main = reg(settings.hotkey, toggleOverlay);
  hotkeys.click = settings.clickThroughHotkey !== settings.hotkey ? reg(settings.clickThroughHotkey, toggleClickThrough) : null;
}

/* ======================= tray ======================= */
function updateTray() {
  if (!tray || !win) return;
  const shown = win.isVisible() && !win.isMinimized();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: shown ? 'Hide' : 'Show', click: () => (shown ? hideOverlay() : bringToFront()) },
    { type: 'separator' },
    { label: 'Compact widget', type: 'checkbox', checked: settings.compact, click: () => setCompact(!settings.compact) },
    { label: 'Click-through', type: 'checkbox', checked: clickThroughOn(), click: toggleClickThrough },
    { label: 'Keep on top', type: 'checkbox', checked: settings.alwaysOnTop, click: () => setAlwaysOnTop(!settings.alwaysOnTop) },
    { label: 'Move to next display', enabled: screen.getAllDisplays().length > 1, click: moveToNextDisplay },
    { type: 'separator' },
    { label: 'Settings…', click: () => { bringToFront(); send('open', 'settings'); } },
    { label: 'Quit Weekly Plan', click: () => app.quit() },
  ]));
}
function createTray() {
  try {
    tray = new Tray(iconFile());
    tray.setToolTip('Weekly Plan');
    tray.on('click', toggleOverlay);
    updateTray();
  } catch (e) { console.error('tray', e); }
}

/* ======================= context awareness ======================= */
function contextWanted() {
  const c = settings.context;
  return rt.liveContext || (c.enabled && (c.rules.length > 0 || c.fullscreenAction !== 'none'));
}
function refreshWatcher() {
  if (!watcher) return;
  if (contextWanted()) watcher.start(); else { watcher.stop(); applyContextRule(null); }
}
function onContext(info) {
  rt.context = info;
  sendAll('context', info);
  if (plugins) plugins.emit('context', info);
  evaluateContext();
}
function evaluateContext() {
  const c = settings.context;
  const info = rt.context;
  if (!c.enabled || !info) return applyContextRule(null);
  let rule = c.rules.find((r) => ruleMatches(r, info)) || null;
  if (!rule && info.fullscreen && c.fullscreenAction !== 'none') rule = { id: '__fullscreen', action: c.fullscreenAction, value: '' };
  applyContextRule(rule);
}
function applyContextRule(rule) {
  const key = rule ? `${rule.id}|${rule.action}|${rule.value}` : null;
  if (key === rt.ctxKey) return;
  // undo the previous rule's effect
  switch (rt.ctxAction) {
    case 'hide': if (rt.hiddenByCtx && win && win.isMinimized()) { win.showInactive(); animateIn(); } break;
    case 'fade': rt.ctxFade = false; break;
    case 'clickthrough': rt.clickCtx = false; applyClickThrough(); break;
    case 'compact': if (rt.compactByCtx && settings.compact) setCompact(false, { fromContext: true }); break;
    default: break;
  }
  rt.hiddenByCtx = false; rt.compactByCtx = false;
  rt.ctxKey = key;
  rt.ctxAction = rule ? rule.action : null;
  if (rule && win) {
    switch (rule.action) {
      case 'hide': if (win.isVisible() && !win.isMinimized()) { win.minimize(); rt.hiddenByCtx = true; } break;
      case 'show': if (win.isMinimized() || !win.isVisible()) { win.showInactive(); animateIn(); } break;
      case 'fade': rt.ctxFade = true; break;
      case 'clickthrough': rt.clickCtx = true; applyClickThrough(); break;
      case 'compact': if (!settings.compact) { setCompact(true, { fromContext: true }); rt.compactByCtx = true; } break;
      case 'category': send('context:navigate', rule.value); break;
      default: break;
    }
  }
  sendState();
}

/* ======================= renderer bridge (plugins & AI use the same planner API as the UI) ======================= */
const pending = new Map();
let reqSeq = 0;
function rendererCall(method, ...args) {
  return new Promise((resolve, reject) => {
    if (!win || win.isDestroyed()) return reject(new Error('Window not ready'));
    const reqId = ++reqSeq;
    const ms = method === 'prompt' || method === 'confirm' ? 10 * 60 * 1000 : 20000;
    const t = setTimeout(() => { pending.delete(reqId); reject(new Error(`${method}: timed out`)); }, ms);
    pending.set(reqId, { resolve, reject, t });
    win.webContents.send('bridge:request', { reqId, method, args });
  });
}
ipcMain.on('bridge:response', (_e, msg) => {
  const p = pending.get(msg && msg.reqId);
  if (!p) return;
  clearTimeout(p.t);
  pending.delete(msg.reqId);
  if (msg.ok) p.resolve(msg.result); else p.reject(new Error(msg.error || 'Failed'));
});

function pluginLog(...a) {
  try {
    const f = path.join(userDir(), 'plugins.log');
    if (fs.existsSync(f) && fs.statSync(f).size > 512 * 1024) fs.renameSync(f, f + '.old');
    fs.appendFileSync(f, `[${new Date().toISOString()}] ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
  } catch (_) {}
}

/* ======================= lifecycle ======================= */
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => bringToFront());
  // Locked down: the windows only ever show the app's own page — no navigating to websites, no pop-up windows,
  // no embedded web views, and no browser permissions (camera, mic, location, …) except copying to the clipboard.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (e) => e.preventDefault());
    wc.on('will-redirect', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-attach-webview', (e) => e.preventDefault());
  });
  app.whenReady().then(() => {
    const allowed = (perm) => perm === 'clipboard-sanitized-write';
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(allowed(perm)));
    session.defaultSession.setPermissionCheckHandler((_wc, perm) => allowed(perm));
    if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
    nativeTheme.themeSource = 'dark';
    loadSettings();
    detectTaskbarAlignment();
    if (settings.startWithWindows) applyStartup();
    aiConns = new AIConnections({ store: () => settings.ai, save: () => saveSettings(), log: pluginLog });
    plugins = new PluginHost({
      dir: path.join(userDir(), 'plugins'),
      examplesDir: path.join(__dirname, '..', 'examples', 'plugins'),
      planner: { call: rendererCall },
      ui: {
        toast: (m) => rendererCall('toast', m),
        prompt: (o) => rendererCall('prompt', o),
        confirm: (o) => rendererCall('confirm', o),
      },
      onChanged: () => sendAll('plugins:changed', plugins.summary()),
      log: pluginLog,
    });
    createWindow();
    createTray();
    registerHotkeys();
    if (!hotkeys.main && settings.hotkey !== DEFAULT_SETTINGS.hotkey) {
      settings.hotkey = DEFAULT_SETTINGS.hotkey;
      registerHotkeys();
      saveSettings();
    }
    watcher = new ContextWatcher({ selfHwnd: () => (win ? winfx.hwndOf(win) : 0), onChange: onContext });
    refreshWatcher();
    seedMemoryDefaults();
    startReminders();
    for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
      screen.on(ev, () => setTimeout(() => { ensureOnScreen(); sendState(); }, 300));
    }
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (watcher) watcher.stop();
    if (tray) tray.destroy();
    saveSettings(true);
    if (chatHistory && historyTimer) saveHistory(true);
  });
  app.on('window-all-closed', () => app.quit());
}

/* ======================= IPC: data ======================= */
ipcMain.handle('data:load', () => readJSON(dataFile(), null));
ipcMain.handle('data:save', (_e, data) => {
  try { scheduleReminders(data); } catch (e) { console.error(e); }
  try { writeJSONAtomic(dataFile(), data); return true; } catch (e) { console.error(e); return false; }
});
ipcMain.on('data:save-sync', (e, data) => {
  try { writeJSONAtomic(dataFile(), data); e.returnValue = true; } catch (_) { e.returnValue = false; }
});
ipcMain.handle('data:export', async (_e, data) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Export plan',
    defaultPath: `weekly-plan-backup-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return false;
  fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2), 'utf8');
  return true;
});
ipcMain.handle('data:import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Import plan', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  try { return JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); } catch (_) { return { error: true }; }
});
ipcMain.on('planner:changed', (_e, payload) => { if (plugins) plugins.emit('change', payload); });

/* ======================= IPC: settings ======================= */
function fullSettings() {
  return {
    hotkey: settings.hotkey,
    hotkeyActive: hotkeys.main === settings.hotkey,
    clickThroughHotkey: settings.clickThroughHotkey,
    clickThroughHotkeyActive: hotkeys.click === settings.clickThroughHotkey,
    alwaysOnTop: settings.alwaysOnTop,
    glass: settings.glass,
    effectiveGlass,
    blurAvailable: winfx.available(),
    bgOpacity: settings.bgOpacity,
    inactiveOpacity: settings.inactiveOpacity,
    clickThroughOpacity: settings.clickThroughOpacity,
    compact: settings.compact,
    fullscreen: rt.fullscreen,
    clickThrough: clickThroughOn(),
    snapToEdges: settings.snapToEdges,
    followMouse: settings.followMouse,
    anchor: settings.anchor[mode()],
    layouts: settings.layouts.map((l) => (l ? { name: l.name, mode: l.mode } : null)),
    displays: screen.getAllDisplays().length,
    context: settings.context,
    contextSupported: !!(watcher && watcher.supported),
    currentContext: rt.context,
    dataPath: dataFile(),
    pluginsDir: path.join(userDir(), 'plugins'),
    keybinds: settings.keybinds,
    aiConfirm: settings.aiConfirm !== false,
    aiMemory: settings.aiMemory !== false,
    jumpToToday: !!settings.jumpToToday,
    keyRecordDelay: settings.keyRecordDelay,
    keyRecordTip: settings.keyRecordTip !== false,
    startWithWindows: !!settings.startWithWindows,
    startHidden: !!settings.startHidden,
    startupAsked: !!settings.startupAsked,
    startupSupported: startupSupported(),
    animations: settings.animations !== false,
    resolveMode: settings.resolveMode,
    textOpacity: settings.textOpacity,
    textLinked: settings.textLinked !== false,
    showHints: settings.showHints !== false,
    aiDock: settings.aiDock !== false,
    fontScale: settings.fontScale,
    uiAnims: settings.uiAnims !== false,
    tutorialDone: !!settings.tutorialDone,
    aiTourDone: !!settings.aiTourDone,
    theme: { ...settings.theme },
    aiOverall: aiConns ? aiConns.state().overall : 'none',
  };
}
ipcMain.handle('settings:get', () => fullSettings());
// Cut / Copy / Paste / Select all from our right-click menu (the browser's own commands, so they always work)
ipcMain.handle('edit:cmd', (e, cmd) => {
  if (!['cut', 'copy', 'paste', 'selectAll'].includes(cmd)) return false;
  try { e.sender[cmd](); return true; } catch (_) { return false; }
});
ipcMain.handle('settings:set', (e, patch) => {
  if (!patch || typeof patch !== 'object') return fullSettings();
  if ('alwaysOnTop' in patch) setAlwaysOnTop(patch.alwaysOnTop);
  if ('glass' in patch && ['frosted', 'clear', 'solid'].includes(patch.glass)) { settings.glass = patch.glass; applyGlass(); }
  for (const k of ['bgOpacity', 'inactiveOpacity', 'clickThroughOpacity']) if (k in patch) settings[k] = clamp01(patch[k], settings[k]);
  if ('textOpacity' in patch) settings.textOpacity = Math.max(0.1, clamp01(patch.textOpacity, settings.textOpacity));
  if ('textLinked' in patch) settings.textLinked = !!patch.textLinked;
  if ('showHints' in patch) settings.showHints = !!patch.showHints;
  if ('aiDock' in patch) settings.aiDock = !!patch.aiDock;
  if ('fontScale' in patch) settings.fontScale = cleanFontScale(patch.fontScale);
  if ('uiAnims' in patch) settings.uiAnims = !!patch.uiAnims;
  if ('tutorialDone' in patch) settings.tutorialDone = !!patch.tutorialDone;
  if ('aiTourDone' in patch) settings.aiTourDone = !!patch.aiTourDone;
  if ('theme' in patch) settings.theme = cleanTheme(patch.theme);
  if ('resolveMode' in patch && ['check', 'remove'].includes(patch.resolveMode)) settings.resolveMode = patch.resolveMode;
  for (const k of ['snapToEdges', 'followMouse', 'aiConfirm', 'aiMemory', 'jumpToToday', 'keyRecordTip', 'startHidden', 'startupAsked', 'animations']) if (k in patch) settings[k] = !!patch[k];
  if ('startWithWindows' in patch) { settings.startWithWindows = !!patch.startWithWindows; settings.startupAsked = true; applyStartup(); }
  if ('keyRecordDelay' in patch) settings.keyRecordDelay = clampDelay(patch.keyRecordDelay, settings.keyRecordDelay);
  if ('keybinds' in patch) settings.keybinds = sanitizeKeybinds(patch.keybinds);
  if ('context' in patch) {
    settings.context = sanitizeContext(patch.context);
    rt.ctxKey = '__force';
    refreshWatcher();
    evaluateContext();
  }
  saveSettings();
  sendState();
  const full = fullSettings();
  sendOthers(e && e.sender, 'settings:changed', full);
  return full;
});
ipcMain.handle('settings:hotkey', (e, { which, accel }) => {
  const key = which === 'click' ? 'clickThroughHotkey' : 'hotkey';
  const other = which === 'click' ? settings.hotkey : settings.clickThroughHotkey;
  if (accel && accel === other) return { ok: false, reason: 'same' };
  const prev = settings[key];
  settings[key] = accel;
  registerHotkeys();
  const ok = (which === 'click' ? hotkeys.click : hotkeys.main) === accel;
  if (!ok) { settings[key] = prev; registerHotkeys(); return { ok: false, reason: 'taken' }; }
  saveSettings();
  sendState();
  sendOthers(e && e.sender, 'settings:changed', fullSettings());
  return { ok: true };
});
ipcMain.handle('settings:hotkey-pause', (_e, pause) => {
  if (pause) { globalShortcut.unregisterAll(); hotkeys.main = hotkeys.click = null; } else registerHotkeys();
  return true;
});
ipcMain.handle('context:live', (_e, on) => { rt.liveContext = !!on; refreshWatcher(); return rt.context; });

/* ======================= IPC: window ======================= */
ipcMain.handle('win:cmd', (e, cmd, arg) => {
  const sw = liveSettingsWin();
  if (sw && e.sender === sw.webContents) { // commands from the Settings window
    if (cmd === 'close') { sw.close(); return true; }
    if (cmd === 'hide' || cmd === 'minimize') { sw.minimize(); return true; }
    if (cmd === 'fitHeight') return false;
  }
  switch (cmd) {
    case 'fitContent': send('do', 'fitToContent'); return true;
    case 'hide': hideOverlay(); return true;
    case 'minimize': hideOverlay(); return true;
    case 'close': if (win) animateOut(() => win && win.close()); return true;
    case 'fullscreen': toggleFullscreen(); return rt.fullscreen;
    case 'compact': setCompact(arg == null ? !settings.compact : !!arg); return settings.compact;
    case 'alwaysOnTop': return setAlwaysOnTop(arg == null ? !settings.alwaysOnTop : !!arg);
    case 'clickThrough': toggleClickThrough(); return clickThroughOn();
    case 'nextDisplay': return moveToNextDisplay();
    case 'anchor': setAnchor(arg); return true;
    case 'layoutSave': return saveLayout(Number(arg));
    case 'layoutApply': return applyLayout(Number(arg));
    case 'layoutClear': if (settings.layouts[arg]) { settings.layouts[arg] = null; saveSettings(); sendState(); } return true;
    case 'layoutRename': {
      const { index, name } = arg || {};
      if (settings.layouts[index] && typeof name === 'string' && name.trim()) { settings.layouts[index].name = name.trim().slice(0, 40); saveSettings(); sendState(); }
      return true;
    }
    case 'fitHeight': {
      if (!win || rt.fullscreen) return false;
      const b = win.getBounds();
      const wa = waOf(b);
      const nh = Math.max(MIN_SIZE[mode()].height, Math.min(Math.ceil(Number(arg) || b.height), wa.height));
      const anchoredBottom = Math.abs(b.y + b.height - (wa.y + wa.height)) <= 2;
      const y = anchoredBottom ? wa.y + wa.height - nh : Math.max(wa.y, Math.min(b.y, wa.y + wa.height - nh));
      setBoundsProg({ x: b.x, y, width: b.width, height: nh });
      persistBoundsNow();
      return true;
    }
    default: return false;
  }
});
// live resize from the renderer's edge handles
ipcMain.on('win:setBounds', (e, b) => {
  const sw = liveSettingsWin();
  if (sw && e.sender === sw.webContents) { // resizing the Settings window
    if (isRect(b)) sw.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.max(380, Math.round(b.width)), height: Math.max(320, Math.round(b.height)) });
    return;
  }
  if (!win || rt.fullscreen || !isRect(b)) return;
  const min = MIN_SIZE[mode()];
  let nb = { x: b.x, y: b.y, width: Math.max(min.width, b.width), height: Math.max(min.height, b.height) };
  const wa = waOf(win.getBounds());
  if (settings.snapToEdges && typeof b.edge === 'string') nb = pos.snapResize(nb, b.edge, wa);
  setBoundsProg(nb);
  if (b.final) {
    settings.anchor[mode()] = pos.detectAnchor(win.getBounds(), wa);
    persistBoundsNow();
  }
});

/* ======================= IPC: plugins & AI ======================= */
ipcMain.handle('plugins:summary', () => (plugins ? plugins.summary() : null));
ipcMain.handle('plugins:reload', async () => { await plugins.loadAll(); return plugins.summary(); });
ipcMain.handle('plugins:openFolder', () => { plugins.ensureDir(); return shell.openPath(plugins.dir); });
ipcMain.handle('data:openFolder', () => shell.openPath(userDir()));
ipcMain.handle('plugins:run', async (_e, id) => {
  try { await plugins.runCommand(id); return { ok: true }; } catch (e) { pluginLog(`[command ${id}]`, e.message); return { ok: false, error: e.message }; }
});
const aiRequests = new Map(); // reqId -> AbortController (Esc cancels a request)
ipcMain.handle('ai:ask', async (_e, { providerId, text, history, reqId }) => {
  const ctrl = new AbortController();
  if (reqId) aiRequests.set(reqId, ctrl);
  try {
    let provider = null;
    let used = null;
    const builtinReady = aiConns && aiConns.list().some((c) => aiConns.isConfigured(c));
    const builtin = { name: 'AI', chat: async (req) => { const r = await aiConns.chat(req); used = r.used; return r.text; } };
    if ((!providerId || providerId === 'builtin') && builtinReady) provider = builtin;
    else provider = plugins.providers.get(providerId) || (builtinReady ? builtin : [...plugins.providers.values()][0]);
    if (!provider) return { error: 'No AI connected yet.', needsSetup: true };
    const snapshot = await rendererCall('aiSnapshot', String(text || ''));
    const memOn = settings.aiMemory !== false;
    if (memOn) { snapshot.memoryEnabled = true; snapshot.memory = memory.forPrompt(readMemory()); }
    const res = await ai.ask({ provider, text: String(text || ''), snapshot, history: Array.isArray(history) ? history : [], signal: ctrl.signal });
    if (ctrl.signal.aborted) return { cancelled: true };
    let mem = null;
    if (memOn && (res.remember.length || res.forget.length)) {
      const u = memory.applyUpdates(readMemory(), res.remember, res.forget);
      if (u.added.length || u.removed.length) {
        writeMemory(u.md);
        memVersion++;
        memLog.push({ v: memVersion, remember: res.remember, forget: res.forget });
        if (memLog.length > 50) memLog.shift();
        mem = { added: u.added, removed: u.removed };
        sendAll('memory:changed', memVersion);
      }
    }
    return { reply: res.reply, ops: res.ops, memory: mem, provider: used ? `${used.name} · ${used.model}` : provider.name };
  } catch (e) {
    if (ctrl.signal.aborted || e.kind === 'aborted') return { cancelled: true };
    pluginLog('[ai]', e.message);
    return { error: e.message || 'The AI request failed.' };
  } finally {
    if (reqId) aiRequests.delete(reqId);
  }
});
/* ----- AI memory (ai-memory.md; editable in Settings → AI) ----- */
const memoryFile = () => path.join(userDir(), 'ai-memory.md');
function readMemory() { try { return fs.readFileSync(memoryFile(), 'utf8'); } catch (_) { return ''; } }
function writeMemory(text) {
  fs.mkdirSync(userDir(), { recursive: true });
  const tmp = memoryFile() + '.tmp';
  fs.writeFileSync(tmp, String(text || '').slice(0, memory.MAX_FILE), 'utf8');
  fs.renameSync(tmp, memoryFile());
}
/** Once: the AI memory starts with the default preferences (added to an existing memory if they're missing).
 *  Clearing the memory later is respected — this never runs again. */
function seedMemoryDefaults() {
  if ((Number(settings.memDefaults) || 0) >= 1) return;
  try {
    const cur = readMemory();
    if (!cur.trim()) writeMemory(memory.DEFAULT_MEMORY);
    else {
      const u = memory.applyUpdates(cur, memory.DEFAULT_FACTS.map((f) => `Preferences: ${f}`));
      if (u.added.length) writeMemory(u.md);
    }
  } catch (e) { console.error(e); }
  settings.memDefaults = 1;
  saveSettings();
}
// Every write bumps the version. If you were typing on top of an older version while the AI
// remembered something, its additions are re-applied to your text, so neither side loses anything.
let memVersion = 0;
const memLog = []; // AI memory edits: { v, remember, forget }
ipcMain.handle('ai:memory', (_e, action, text, base) => {
  let merged = false;
  if (action === 'set') {
    let t = String(text ?? '');
    if (Number.isFinite(base) && base < memVersion) {
      for (const u of memLog.filter((x) => x.v > base)) {
        const r = memory.applyUpdates(t, u.remember, u.forget);
        if (r.added.length || r.removed.length) { t = r.md; merged = true; }
      }
    }
    writeMemory(t);
    memVersion++;
  } else if (action === 'clear') { writeMemory(''); memVersion++; }
  const md = readMemory();
  return { md, facts: memory.countFacts(md), path: memoryFile(), version: memVersion, merged };
});
ipcMain.handle('ai:cancel', (_e, reqId) => { const c = aiRequests.get(reqId); if (c) c.abort(); return !!c; });

/* ----- chat history (kept on this PC; shown only in Settings → AI → AI chat history) ----- */
const historyFile = () => path.join(userDir(), 'chat-history.json');
let chatHistory = null;
let historyTimer = null;
function loadHistory() {
  if (!chatHistory) { const h = readJSON(historyFile(), []); chatHistory = Array.isArray(h) ? h : []; }
  return chatHistory;
}
function saveHistory(now) {
  clearTimeout(historyTimer);
  const write = () => { try { writeJSONAtomic(historyFile(), chatHistory || []); } catch (e) { console.error(e); } };
  if (now) write(); else historyTimer = setTimeout(write, 400);
}
const str = (v, n) => String(v ?? '').slice(0, n);
const strList = (v, n) => (Array.isArray(v) ? v.slice(0, 40).map((x) => str(x, n)) : []);
ipcMain.handle('ai:history', (_e, action, arg) => {
  const h = loadHistory();
  if (action === 'add' && arg && arg.id) {
    h.push({ id: str(arg.id, 40), at: Number(arg.at) || Date.now(), q: str(arg.q, 4000), reply: str(arg.reply, 2000), lines: strList(arg.lines, 400), notes: strList(arg.notes, 400), memory: strList(arg.memory, 300), status: str(arg.status, 20), provider: str(arg.provider, 120), error: str(arg.error, 600) });
    if (h.length > 200) h.splice(0, h.length - 200);
    saveHistory();
    return true;
  }
  if (action === 'update' && arg && arg.id) {
    const e = h.find((x) => x.id === arg.id);
    if (e && arg.patch) {
      if ('status' in arg.patch) e.status = str(arg.patch.status, 20);
      if ('lines' in arg.patch) e.lines = strList(arg.patch.lines, 400);
      if ('notes' in arg.patch) e.notes = strList(arg.patch.notes, 400);
      saveHistory();
    }
    return true;
  }
  if (action === 'clear') { h.length = 0; saveHistory(true); return true; }
  return h.slice().reverse(); // newest first
});

/* ======================= IPC: built-in AI connections ======================= */
const aiState = () => aiConns.state();
// tell both windows when a connection actually changed (never on plain reads — that would loop)
const aiChanged = (extra) => { const st = aiState(); sendAll('ai:changed', st.overall); return { ...st, ...(extra || {}) }; };
ipcMain.handle('ai:get', () => aiState());
ipcMain.handle('ai:save', (_e, draft) => { try { const id = aiConns.upsert(draft || {}); return aiChanged({ savedId: id }); } catch (e) { return { ...aiState(), error: e.message }; } });
ipcMain.handle('ai:remove', (_e, id) => { aiConns.remove(id); return aiChanged(); });
ipcMain.handle('ai:move', (_e, id, dir) => { aiConns.move(id, dir > 0 ? 1 : -1); return aiChanged(); });
ipcMain.handle('ai:reveal', (_e, id) => aiConns.revealKey(id));
ipcMain.handle('ai:models', async (_e, id) => { try { return await aiConns.models(id); } catch (e) { return { error: e.message, models: [] }; } });
ipcMain.handle('ai:test', async (_e, id) => { const r = await aiConns.test(id); return { ...r, state: aiChanged() }; });
ipcMain.handle('ai:openUrl', (_e, url) => {
  // only open links we know (provider key pages), never arbitrary URLs
  if (CATALOG.some((p) => p.keyUrl === url)) shell.openExternal(url);
  return true;
});

/* ======================= Settings in its own window ======================= */
function openSettingsWindow(opts = {}) {
  const existing = liveSettingsWin();
  if (existing) {
    if (opts.tab) existing.webContents.send('settings:tab', opts.tab);
    if (existing.isMinimized()) existing.restore();
    existing.show(); existing.focus();
    return true;
  }
  let b;
  if (isRect(opts)) {
    b = { x: Math.round(opts.x), y: Math.round(opts.y), width: Math.max(380, Math.round(opts.width)), height: Math.max(320, Math.round(opts.height)) };
    if (!opts.dragging) b = pos.clampToArea(b, waOf(b)); // always fully on screen (while dragging, it's clamped on drop)
  }
  else if (isOnScreen(settings.settingsWindowBounds)) b = settings.settingsWindowBounds;
  else { // next to the app
    const mb = win ? win.getBounds() : screen.getPrimaryDisplay().workArea;
    const wa = waOf(mb);
    const w = 620, h = Math.min(720, wa.height);
    let x = mb.x + mb.width + 12;
    if (x + w > wa.x + wa.width) x = Math.max(wa.x, mb.x - w - 12);
    b = pos.clampToArea({ x, y: mb.y, width: w, height: h }, wa);
  }
  const sw = new BrowserWindow({
    ...b, minWidth: 380, minHeight: 320, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    hasShadow: false, maximizable: false, fullscreenable: false, resizable: true, icon: iconFile(), title: 'Weekly Plan · Settings',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  settingsWin = sw;
  if (settings.alwaysOnTop) sw.setAlwaysOnTop(true, 'screen-saver');
  // same page as the app, told by the #hash to show only Settings (a hash, not ?query, so the file URL itself is identical to the app's)
  sw.loadFile(path.join(__dirname, 'renderer', 'index.html'), { hash: 'settings/' + String(opts.tab || 'general') });
  sw.once('ready-to-show', () => {
    winfx.setRounded(sw, true);
    glassFor(sw);
    // while it's being dragged out of the app, don't steal focus (that would end the drag)
    if (opts.dragging) sw.showInactive(); else sw.show();
  });
  let t = null;
  const persist = () => { clearTimeout(t); t = setTimeout(() => { if (!sw.isDestroyed() && !sw.isMinimized()) { settings.settingsWindowBounds = sw.getBounds(); saveSettings(); } }, 400); };
  sw.on('move', persist);
  sw.on('resize', persist);
  sw.on('focus', () => sw.webContents.send('win:focus', true));
  sw.on('blur', () => sw.webContents.send('win:focus', false));
  sw.on('closed', () => { if (settingsWin === sw) settingsWin = null; send('settings:popout', false); });
  send('settings:popout', true);
  return true;
}
ipcMain.handle('settingsWin:open', (_e, opts) => openSettingsWindow(opts || {}));
ipcMain.handle('settingsWin:isOpen', () => !!liveSettingsWin());
ipcMain.on('settingsWin:move', (_e, p) => { const sw = liveSettingsWin(); if (sw && p && Number.isFinite(p.x) && Number.isFinite(p.y)) sw.setPosition(Math.round(p.x), Math.round(p.y)); });
ipcMain.handle('settingsWin:focus', (_e, drop) => {
  const sw = liveSettingsWin();
  if (!sw) return false;
  if (drop) { const b = sw.getBounds(); const c = pos.clampToArea(b, waOf(b)); if (c.x !== b.x || c.y !== b.y) sw.setBounds(c); } // dropped half off-screen → pull it back in
  sw.show(); sw.focus();
  return true;
});
ipcMain.handle('settingsWin:dock', (_e, tab) => {
  const sw = liveSettingsWin();
  settingsWin = null;
  if (sw) sw.close();
  send('settings:popout', false);
  send('open', 'settings-dock:' + String(tab || 'general'));
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  return true;
});

/* ======================= reminders (timed tasks) =======================
 * Reminder tasks live in the plan like everything else. Whenever the plan is saved (and at startup) the upcoming
 * ones are worked out here, and at their time Windows shows a notification with the task's title. Nothing is
 * sent anywhere: it's a local notification. Each one fires once (remembered in reminders-state.json). */
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const remindersFile = () => path.join(userDir(), 'reminders-state.json');
let remState = { fired: {} };
let remList = [];
let remTimer = null;
const liveToasts = new Set(); // keep notifications alive so clicking them still works
const fmtClock = (t) => { const d = new Date(t); const h = d.getHours(); return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
function collectReminders(data) {
  const out = [];
  if (!data || !data.weeks || typeof data.weeks !== 'object') return out;
  for (const [wk, w] of Object.entries(data.weeks)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(wk) || !w || !Array.isArray(w.days)) continue;
    const [Y, M, D] = wk.split('-').map(Number);
    w.days.slice(0, 7).forEach((d, di) => {
      const walk = (list, trail, depth) => {
        if (!Array.isArray(list) || depth > 40) return;
        for (const n of list) {
          if (!n || typeof n !== 'object') continue;
          if (n.kind === 'remind' && typeof n.at === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(n.at) && !n.done) {
            const [h, m] = n.at.split(':').map(Number);
            const when = new Date(Y, M - 1, D + di, h, m, 0, 0).getTime();
            out.push({ key: `${n.id}@${when}`, when, id: String(n.id), title: String(n.title || 'Reminder').slice(0, 200), where: [DAYS_LONG[di], ...trail].join(' · '), week: wk, day: di });
          }
          walk(n.children, trail.concat(String(n.title || '').slice(0, 60)), depth + 1);
        }
      };
      walk(d && d.children, [], 0);
    });
  }
  return out.sort((a, b) => a.when - b.when);
}
function scheduleReminders(data) {
  remList = collectReminders(data);
  if (remList.some((r) => r.when > Date.now() - 10 * 60e3)) ensureToastShortcut();
  armReminders();
}
function armReminders() {
  clearTimeout(remTimer);
  const now = Date.now();
  // due (or missed by up to 10 minutes — the PC was asleep or the app just opened) and not shown yet
  for (const r of remList) if (r.when <= now && now - r.when <= 10 * 60e3 && !remState.fired[r.key]) fireReminder(r);
  const next = remList.find((r) => r.when > now && !remState.fired[r.key]);
  if (next) remTimer = setTimeout(armReminders, Math.min(next.when - now + 30, 60 * 60e3));
}
function fireReminder(r) {
  remState.fired[r.key] = Date.now();
  const cutoff = Date.now() - 14 * 86400e3; // forget old ones
  for (const [k, t] of Object.entries(remState.fired)) if (t < cutoff) delete remState.fired[k];
  try { writeJSONAtomic(remindersFile(), remState); } catch (_) {}
  const info = { title: r.title, where: r.where, at: fmtClock(r.when), week: r.week, day: r.day, id: r.id };
  showWindowsNotification(r.title, `${fmtClock(r.when)} · ${r.where}`, () => { bringToFront(); send('open', 'reminder:' + JSON.stringify(info)); })
    .then((res) => { if (res !== 'shown' && win && !win.isFocused()) win.flashFrame(true); });
  send('reminder', info);
}
/** A real Windows notification (toast). Resolves 'shown' | 'failed' | 'unsupported' | 'no-reply'. */
function notifyIcon() {
  // Windows notifications only take PNG/JPG images from a real file (not from inside the app archive)
  const dest = path.join(userDir(), 'notify-icon.png');
  try { if (!fs.existsSync(dest)) { fs.mkdirSync(userDir(), { recursive: true }); fs.copyFileSync(path.join(__dirname, '..', 'build', 'icon.png'), dest); } return dest; } catch (_) { return undefined; }
}
function showWindowsNotification(title, body, onClick) {
  return new Promise((resolve) => {
    try {
      if (!Notification.isSupported()) return resolve('unsupported');
      ensureToastShortcut();
      const n = new Notification({ title, body, icon: notifyIcon(), silent: false, timeoutType: 'default' });
      liveToasts.add(n);
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      n.on('show', () => done('shown'));
      n.on('failed', (_e, err) => { pluginLog('notification failed: ' + err); done('failed'); });
      n.on('click', () => { if (onClick) onClick(); });
      n.on('close', () => liveToasts.delete(n));
      setTimeout(() => { liveToasts.delete(n); }, 30 * 60e3);
      setTimeout(() => done('no-reply'), 4000);
      n.show();
    } catch (e) { pluginLog('notification: ' + e.message); resolve('failed'); }
  });
}
/** Windows only shows notifications from an app with a Start menu shortcut (with its app id). A portable app
 *  has none, so one is made (or updated) the first time there's a reminder. */
let shortcutChecked = false;
function ensureToastShortcut() {
  if (shortcutChecked || process.platform !== 'win32') return;
  shortcutChecked = true;
  try {
    const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Weekly Plan.lnk');
    const target = startupExe();
    let ok = false;
    try { const cur = shell.readShortcutLink(lnk); ok = cur && cur.target === target && cur.appUserModelId === APP_ID; } catch (_) {}
    if (!ok) shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', { target, appUserModelId: APP_ID, icon: target, iconIndex: 0, description: 'Weekly Plan' });
  } catch (e) { pluginLog('reminder shortcut: ' + e.message); }
}
function startReminders() {
  ensureToastShortcut(); // ready before the first reminder is due (Windows needs it to show notifications)
  notifyIcon();
  remState = readJSON(remindersFile(), null) || { fired: {} };
  if (!remState.fired || typeof remState.fired !== 'object') remState.fired = { };
  try { scheduleReminders(readJSON(dataFile(), null)); } catch (e) { console.error(e); }
  setInterval(armReminders, 60e3); // also catches clock changes and sleep
  try { powerMonitor.on('resume', () => setTimeout(armReminders, 2000)); } catch (_) {}
}
ipcMain.handle('reminders:test', () => showWindowsNotification('Weekly Plan', 'Notifications are working — reminders will pop up like this.', () => bringToFront()));
ipcMain.handle('reminders:next', () => {
  const now = Date.now();
  const n = remList.find((r) => r.when > now && !remState.fired[r.key]);
  return n ? { title: n.title, where: n.where, when: n.when, at: fmtClock(n.when) } : null;
});
