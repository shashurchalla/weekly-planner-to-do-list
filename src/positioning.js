'use strict';
/* Pure geometry helpers for an overlay window: snapping, anchoring, multi-monitor moves.
 * All rectangles are {x, y, width, height} in DIPs. "wa" is a display work area
 * (the screen minus the taskbar), so everything here avoids the taskbar by design. */

const SNAP = 16; // px distance at which an edge snaps flush to the work area

const ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right', 'left-side', 'right-side'];

function clampToArea(b, wa) {
  const width = Math.round(Math.min(b.width, wa.width));
  const height = Math.round(Math.min(b.height, wa.height));
  return {
    x: Math.round(Math.min(Math.max(b.x, wa.x), wa.x + wa.width - width)),
    y: Math.round(Math.min(Math.max(b.y, wa.y), wa.y + wa.height - height)),
    width, height,
  };
}

function anchorBounds(anchor, size, wa) {
  const width = Math.min(size.width, wa.width);
  let height = Math.min(size.height, wa.height);
  if (anchor === 'left-side' || anchor === 'right-side') {
    height = wa.height;
    return { x: anchor === 'left-side' ? wa.x : wa.x + wa.width - width, y: wa.y, width, height };
  }
  const h = anchor.includes('left') ? 'l' : anchor.includes('right') ? 'r' : 'c';
  const v = anchor.startsWith('top') ? 't' : anchor.startsWith('bottom') ? 'b' : 'c';
  const x = h === 'l' ? wa.x : h === 'r' ? wa.x + wa.width - width : wa.x + Math.round((wa.width - width) / 2);
  const y = v === 't' ? wa.y : v === 'b' ? wa.y + wa.height - height : wa.y + Math.round((wa.height - height) / 2);
  return { x, y, width, height };
}

/** Which anchor (if any) a window is sitting in: flush against two edges, or a full-height side. */
function detectAnchor(b, wa, tol = 2) {
  const L = Math.abs(b.x - wa.x) <= tol;
  const R = Math.abs(b.x + b.width - (wa.x + wa.width)) <= tol;
  const T = Math.abs(b.y - wa.y) <= tol;
  const B = Math.abs(b.y + b.height - (wa.y + wa.height)) <= tol;
  if (T && B && L && !R) return 'left-side';
  if (T && B && R && !L) return 'right-side';
  if (T && L) return 'top-left';
  if (T && R) return 'top-right';
  if (B && L) return 'bottom-left';
  if (B && R) return 'bottom-right';
  return null;
}

/** After a drag: pull the window inside the work area and snap nearby edges flush. */
function snapMove(b, wa) {
  const c = clampToArea(b, wa);
  let { x, y } = c;
  if (Math.abs(x - wa.x) < SNAP) x = wa.x;
  if (Math.abs(x + c.width - (wa.x + wa.width)) < SNAP) x = wa.x + wa.width - c.width;
  if (Math.abs(y - wa.y) < SNAP) y = wa.y;
  if (Math.abs(y + c.height - (wa.y + wa.height)) < SNAP) y = wa.y + wa.height - c.height;
  return { ...c, x, y };
}

/** While resizing from `edge` (n/s/e/w/ne/...): snap the moving edges to the work area. */
function snapResize(b, edge, wa) {
  let { x, y, width, height } = b;
  if (edge.includes('e') && Math.abs(x + width - (wa.x + wa.width)) < SNAP) width = wa.x + wa.width - x;
  if (edge.includes('s') && Math.abs(y + height - (wa.y + wa.height)) < SNAP) height = wa.y + wa.height - y;
  if (edge.includes('w') && Math.abs(x - wa.x) < SNAP) { width += x - wa.x; x = wa.x; }
  if (edge.includes('n') && Math.abs(y - wa.y) < SNAP) { height += y - wa.y; y = wa.y; }
  return { x, y, width, height };
}

/** Same relative spot on another display (used for "move to next display"). */
function relocate(b, fromWa, toWa) {
  const width = Math.min(b.width, toWa.width);
  const height = Math.min(b.height, toWa.height);
  const rx = fromWa.width - b.width > 0 ? (b.x - fromWa.x) / (fromWa.width - b.width) : 0.5;
  const ry = fromWa.height - b.height > 0 ? (b.y - fromWa.y) / (fromWa.height - b.height) : 0.5;
  return clampToArea({
    x: toWa.x + Math.max(0, Math.min(1, rx)) * (toWa.width - width),
    y: toWa.y + Math.max(0, Math.min(1, ry)) * (toWa.height - height),
    width, height,
  }, toWa);
}

/** Change size but keep the corner nearest the screen edge fixed (expand/collapse "in place"). */
function resizeInPlace(b, size, wa) {
  const right = b.x + b.width / 2 > wa.x + wa.width / 2;
  const bottom = b.y + b.height / 2 > wa.y + wa.height / 2;
  return clampToArea({
    x: right ? b.x + b.width - size.width : b.x,
    y: bottom ? b.y + b.height - size.height : b.y,
    width: size.width, height: size.height,
  }, wa);
}

function sameRect(a, b, tol = 2) {
  return !!a && !!b && Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol &&
    Math.abs(a.width - b.width) <= tol && Math.abs(a.height - b.height) <= tol;
}

module.exports = { ANCHORS, SNAP, clampToArea, anchorBounds, detectAnchor, snapMove, snapResize, relocate, resizeInPlace, sameRect };
