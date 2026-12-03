'use strict';
/* Windows-only window effects via direct user32/dwmapi calls.
 *
 * Why not Electron's backgroundMaterial (acrylic/mica)? Windows swaps those for a
 * solid colour whenever the window loses focus. The accent "blur behind" used here
 * stays blurred and see-through when the window is inactive, which is what an
 * overlay needs. Everything fails soft: if any call is unavailable we return false
 * and the app falls back to plain (unblurred) transparency.
 */
let fx = null;

function load() {
  if (fx !== null) return fx;
  fx = false;
  if (process.platform !== 'win32') return fx;
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const dwmapi = koffi.load('dwmapi.dll');
    const ACCENT_POLICY = koffi.struct('WP_ACCENT_POLICY', {
      AccentState: 'int', AccentFlags: 'int', GradientColor: 'uint32', AnimationId: 'int',
    });
    koffi.struct('WP_WINCOMPATTRDATA', { Attribute: 'int', Data: 'void *', SizeOfData: 'size_t' });
    const SetWindowCompositionAttribute = user32.func(
      'bool __stdcall SetWindowCompositionAttribute(intptr_t hwnd, WP_WINCOMPATTRDATA *data)');
    const DwmSetWindowAttribute = dwmapi.func(
      'long __stdcall DwmSetWindowAttribute(intptr_t hwnd, uint32_t attr, int32_t *value, uint32_t size)');
    const kernel32 = koffi.load('kernel32.dll');
    fx = {
      koffi, ACCENT_POLICY, SetWindowCompositionAttribute, DwmSetWindowAttribute,
      // foreground-window inspection (context awareness)
      GetForegroundWindow: user32.func('intptr_t __stdcall GetForegroundWindow()'),
      GetWindowThreadProcessId: user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, uint32_t *pid)'),
      GetWindowTextW: user32.func('int __stdcall GetWindowTextW(intptr_t hwnd, uint16_t *buf, int max)'),
      GetClassNameW: user32.func('int __stdcall GetClassNameW(intptr_t hwnd, uint16_t *buf, int max)'),
      GetWindowRect: user32.func('bool __stdcall GetWindowRect(intptr_t hwnd, int32_t *rect)'),
      IsWindowVisible: user32.func('bool __stdcall IsWindowVisible(intptr_t hwnd)'),
      DwmGetWindowAttribute: dwmapi.func('long __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, int32_t *value, uint32_t size)'),
      OpenProcess: kernel32.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)'),
      QueryFullProcessImageNameW: kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr_t h, uint32_t flags, uint16_t *buf, uint32_t *size)'),
      CloseHandle: kernel32.func('bool __stdcall CloseHandle(intptr_t h)'),
    };
  } catch (e) {
    console.error('[winfx] unavailable:', e && e.message);
    fx = false;
  }
  return fx;
}

function hwndOf(win) {
  const b = win.getNativeWindowHandle();
  return Number(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0));
}

const ACCENT_ENABLE_TRANSPARENTGRADIENT = 2;
const ACCENT_ENABLE_BLURBEHIND = 3;
const WCA_ACCENT_POLICY = 19;

/** Turn the see-through blur behind the window on/off. Returns true when the call succeeded.
 * "Off" is a fully transparent accent, NOT ACCENT_DISABLED: disabling the accent on a transparent
 * Electron window makes Windows paint its background black. */
function setBlur(win, on) {
  const f = load();
  if (!f || !win || win.isDestroyed()) return false;
  let p = null;
  try {
    p = f.koffi.alloc(f.ACCENT_POLICY, 1);
    f.koffi.encode(p, f.ACCENT_POLICY, {
      AccentState: on ? ACCENT_ENABLE_BLURBEHIND : ACCENT_ENABLE_TRANSPARENTGRADIENT,
      AccentFlags: on ? 0 : 2, // 2 = use GradientColor, which is 0x00000000 (fully transparent)
      GradientColor: 0, AnimationId: 0,
    });
    return !!f.SetWindowCompositionAttribute(hwndOf(win), {
      Attribute: WCA_ACCENT_POLICY, Data: p, SizeOfData: f.koffi.sizeof(f.ACCENT_POLICY),
    });
  } catch (e) {
    console.error('[winfx] setBlur failed:', e && e.message);
    return false;
  } finally {
    if (p) try { f.koffi.free(p); } catch (_) {}
  }
}

/** Ask Windows 11 to round the window corners (ignored on Windows 10). */
function setRounded(win, on) {
  const f = load();
  if (!f || !win || win.isDestroyed()) return false;
  try {
    const DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    const pref = Int32Array.of(on ? 2 /* ROUND */ : 1 /* DONOTROUND */);
    return f.DwmSetWindowAttribute(hwndOf(win), DWMWA_WINDOW_CORNER_PREFERENCE, pref, 4) === 0;
  } catch (_) { return false; }
}

const u16str = (arr, len) => Buffer.from(arr.buffer, 0, Math.max(0, len) * 2).toString('utf16le');
const exeCache = new Map(); // pid -> exe name (cheap: avoids reopening the process every poll)

/** Info about the window the user is currently in: { hwnd, app, title, cls, rect:{x,y,width,height} (physical px) } */
function foreground() {
  const f = load();
  if (!f) return null;
  try {
    const hwnd = Number(f.GetForegroundWindow());
    if (!hwnd) return null;
    const pidArr = new Uint32Array(1);
    f.GetWindowThreadProcessId(hwnd, pidArr);
    const pid = pidArr[0];

    const tbuf = new Uint16Array(512);
    const title = u16str(tbuf, f.GetWindowTextW(hwnd, tbuf, 512));
    const cbuf = new Uint16Array(256);
    const cls = u16str(cbuf, f.GetClassNameW(hwnd, cbuf, 256));
    const r = new Int32Array(4);
    f.GetWindowRect(hwnd, r);

    // hidden or cloaked windows can still be "foreground" (e.g. the snipping overlay after a screenshot)
    let visible = true, cloaked = false;
    try { visible = !!f.IsWindowVisible(hwnd); } catch (_) {}
    try { const c = new Int32Array(1); if (f.DwmGetWindowAttribute(hwnd, 14 /* DWMWA_CLOAKED */, c, 4) === 0) cloaked = c[0] !== 0; } catch (_) {}

    let app = exeCache.get(pid);
    if (app === undefined) {
      app = '';
      const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
      const h = Number(f.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid));
      if (h) {
        const pbuf = new Uint16Array(1024);
        const size = Uint32Array.of(1024);
        if (f.QueryFullProcessImageNameW(h, 0, pbuf, size)) {
          const full = u16str(pbuf, size[0]);
          app = full.split(/[\\/]/).pop() || '';
        }
        f.CloseHandle(h);
      }
      if (exeCache.size > 200) exeCache.clear();
      exeCache.set(pid, app);
    }
    return { hwnd, pid, app, title, cls, visible, cloaked, rect: { x: r[0], y: r[1], width: r[2] - r[0], height: r[3] - r[1] } };
  } catch (e) {
    return null;
  }
}

module.exports = { setBlur, setRounded, foreground, hwndOf, available: () => !!load() };
