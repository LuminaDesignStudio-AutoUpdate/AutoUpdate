import type { Rect, Vec2 } from "../types/document";

/**
 * Pure geometry for Illustrator-style modifier behaviour:
 *  - Shift      → constrain proportions
 *  - Alt        → scale / draw from the center
 *  - Shift+Alt  → proportional AND from the center
 */

export type ResizeHandleId = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export interface Modifiers {
  shift: boolean;
  alt: boolean;
}

export interface ResizeResult {
  /** Fixed point of the scale transform (opposite corner/edge, or center with Alt). */
  origin: Vec2;
  sx: number;
  sy: number;
  /** Resulting axis-aligned bounds of the selection after the scale. */
  bounds: Rect;
}

const MIN_SCALE = 0.02;

function clampScale(s: number): number {
  if (Math.abs(s) < MIN_SCALE) return Math.sign(s || 1) * MIN_SCALE;
  return s;
}

/**
 * Compute the scale (about `origin`) that a bounding-box handle drag produces.
 *
 * Default: the opposite corner/edge stays anchored.
 * Shift:   proportional (aspect ratio locked), same anchor.
 * Alt:     symmetric about the original center.
 * Shift+Alt: proportional and symmetric about the original center.
 */
export function computeResizeTransform(
  startBounds: Rect,
  handle: ResizeHandleId,
  pointer: Vec2,
  mods: Modifiers
): ResizeResult {
  const b = startBounds;
  const h = handle;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const left = b.x;
  const right = b.x + b.width;
  const top = b.y;
  const bottom = b.y + b.height;

  const affectsX = h.includes("e") || h.includes("w");
  const affectsY = h.includes("n") || h.includes("s");
  const isCorner = h.length === 2;

  let sx = 1;
  let sy = 1;

  if (mods.alt) {
    // Distance from center to the dragged edge follows the pointer.
    if (h.includes("e") && b.width > 0.5) sx = (pointer.x - cx) / (b.width / 2);
    if (h.includes("w") && b.width > 0.5) sx = (cx - pointer.x) / (b.width / 2);
    if (h.includes("s") && b.height > 0.5) sy = (pointer.y - cy) / (b.height / 2);
    if (h.includes("n") && b.height > 0.5) sy = (cy - pointer.y) / (b.height / 2);
  } else {
    if (h.includes("e") && b.width > 0.5) sx = (pointer.x - left) / b.width;
    if (h.includes("w") && b.width > 0.5) sx = (right - pointer.x) / b.width;
    if (h.includes("s") && b.height > 0.5) sy = (pointer.y - top) / b.height;
    if (h.includes("n") && b.height > 0.5) sy = (bottom - pointer.y) / b.height;
  }

  if (affectsX) sx = clampScale(sx);
  if (affectsY) sy = clampScale(sy);

  if (mods.shift) {
    if (isCorner) {
      const uniform = Math.max(Math.abs(sx), Math.abs(sy));
      sx = Math.sign(sx || 1) * uniform;
      sy = Math.sign(sy || 1) * uniform;
    } else if (affectsX) {
      // Edge handle: the other axis follows proportionally.
      sy = sx;
    } else if (affectsY) {
      sx = sy;
    }
  }

  let originX: number;
  let originY: number;
  if (mods.alt) {
    originX = cx;
    originY = cy;
  } else {
    originX = h.includes("w") ? right : h.includes("e") ? left : cx;
    originY = h.includes("n") ? bottom : h.includes("s") ? top : cy;
  }

  const origin = { x: originX, y: originY };
  const x0 = origin.x + (left - origin.x) * sx;
  const x1 = origin.x + (right - origin.x) * sx;
  const y0 = origin.y + (top - origin.y) * sy;
  const y1 = origin.y + (bottom - origin.y) * sy;

  return {
    origin,
    sx,
    sy,
    bounds: {
      x: Math.min(x0, x1),
      y: Math.min(y0, y1),
      width: Math.abs(x1 - x0),
      height: Math.abs(y1 - y0)
    }
  };
}

export interface ShapeDragGeometry {
  /** Top-left of the normalized box (rect/ellipse). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Line endpoints. */
  start: Vec2;
  end: Vec2;
}

/**
 * Geometry for shape tools while dragging from `start` (pointer-down) to `current`.
 *
 * Default: corner-to-corner from the pointer-down point.
 * Shift:   square / circle / 45° line increments.
 * Alt:     pointer-down point is the center; shape grows outward.
 * Shift+Alt: constrained shape grown from the center.
 */
export function computeShapeDrag(
  tool: "rect" | "ellipse" | "line",
  start: Vec2,
  current: Vec2,
  mods: Modifiers
): ShapeDragGeometry {
  let dx = current.x - start.x;
  let dy = current.y - start.y;

  if (tool === "line") {
    if (mods.shift) {
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const r = Math.hypot(dx, dy);
      dx = Math.cos(angle) * r;
      dy = Math.sin(angle) * r;
      // Kill tiny floating point residue on exact axis snaps.
      if (Math.abs(dx) < 1e-9) dx = 0;
      if (Math.abs(dy) < 1e-9) dy = 0;
    }
    const end = { x: start.x + dx, y: start.y + dy };
    const lineStart = mods.alt ? { x: start.x - dx, y: start.y - dy } : { x: start.x, y: start.y };
    return {
      x: Math.min(lineStart.x, end.x),
      y: Math.min(lineStart.y, end.y),
      width: Math.abs(end.x - lineStart.x),
      height: Math.abs(end.y - lineStart.y),
      start: lineStart,
      end
    };
  }

  if (mods.shift) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx || 1) * side;
    dy = Math.sign(dy || 1) * side;
  }

  let x: number;
  let y: number;
  let w: number;
  let h: number;
  if (mods.alt) {
    w = Math.abs(dx) * 2;
    h = Math.abs(dy) * 2;
    x = start.x - Math.abs(dx);
    y = start.y - Math.abs(dy);
  } else {
    w = Math.abs(dx);
    h = Math.abs(dy);
    x = Math.min(start.x, start.x + dx);
    y = Math.min(start.y, start.y + dy);
  }

  return {
    x,
    y,
    width: w,
    height: h,
    start: { x, y },
    end: { x: x + w, y: y + h }
  };
}
