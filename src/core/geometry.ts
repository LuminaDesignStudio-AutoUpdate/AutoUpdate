import type { Rect, Vec2, VectorPath } from "../types/document";
import { evalCubic, getAllPathSegments, getPathBounds, rectsIntersect } from "./math";
import { isPointInFilledPath } from "./hitTest";

export function normalizeRectBounds(r: Rect): Rect {
  return {
    x: Math.min(r.x, r.x + r.width),
    y: Math.min(r.y, r.y + r.height),
    width: Math.abs(r.width),
    height: Math.abs(r.height)
  };
}

function pointInRect(p: Vec2, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
}

function orient(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Vec2, b: Vec2, p: Vec2): boolean {
  return (
    Math.min(a.x, b.x) - 1e-9 <= p.x &&
    p.x <= Math.max(a.x, b.x) + 1e-9 &&
    Math.min(a.y, b.y) - 1e-9 <= p.y &&
    p.y <= Math.max(a.y, b.y) + 1e-9
  );
}

/** True if segments [a,b] and [c,d] intersect (including touching / collinear overlap). */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = orient(c, d, a);
  const d2 = orient(c, d, b);
  const d3 = orient(a, b, c);
  const d4 = orient(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  if (Math.abs(d1) < 1e-9 && onSegment(c, d, a)) return true;
  if (Math.abs(d2) < 1e-9 && onSegment(c, d, b)) return true;
  if (Math.abs(d3) < 1e-9 && onSegment(a, b, c)) return true;
  if (Math.abs(d4) < 1e-9 && onSegment(a, b, d)) return true;
  return false;
}

function hasVisibleFill(path: VectorPath): boolean {
  const f = path.style.fill;
  const solid = f !== null && f !== undefined && f !== "none" && f !== "";
  return solid || Boolean(path.fillGradient && path.fillGradient.stops.length >= 2) || Boolean(path.mesh) || path.kind === "bitmap-notebook";
}

/**
 * Geometry-accurate marquee test for Select (V):
 * - Text objects keep bounding-box selection.
 * - Vector paths are selected only when the marquee touches their actual outline
 *   (main contour + every compound subpath), or — for closed filled shapes outside
 *   outline view — when the marquee lies entirely inside the filled area.
 * Empty space inside a curved path's bounding box (e.g. under a swoosh) never selects it.
 */
export function pathIntersectsRect(
  path: VectorPath,
  rect: Rect,
  options: { outlineView?: boolean; stepsPerCurve?: number } = {}
): boolean {
  if (!path.visible || path.locked) return false;
  const box = normalizeRectBounds(rect);
  const bounds = getPathBounds(path);
  const strokePad = path.style.stroke ? path.style.strokeWidth / 2 : 0;
  const padded: Rect = {
    x: bounds.x - strokePad,
    y: bounds.y - strokePad,
    width: bounds.width + strokePad * 2,
    height: bounds.height + strokePad * 2
  };
  if (!rectsIntersect(box, padded)) return false;

  if (path.kind === "text") return true;

  const steps = options.stepsPerCurve ?? 12;
  const edges: [Vec2, Vec2][] = [
    [{ x: box.x, y: box.y }, { x: box.x + box.width, y: box.y }],
    [{ x: box.x + box.width, y: box.y }, { x: box.x + box.width, y: box.y + box.height }],
    [{ x: box.x + box.width, y: box.y + box.height }, { x: box.x, y: box.y + box.height }],
    [{ x: box.x, y: box.y + box.height }, { x: box.x, y: box.y }]
  ];

  for (const seg of getAllPathSegments(path)) {
    let prev: Vec2 = seg.p0;
    if (pointInRect(prev, box)) return true;
    const n = seg.isLine ? 1 : steps;
    for (let i = 1; i <= n; i++) {
      const cur = seg.isLine ? seg.p3 : evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, i / n);
      if (pointInRect(cur, box)) return true;
      for (const [e0, e1] of edges) {
        if (segmentsIntersect(prev, cur, e0, e1)) return true;
      }
      prev = cur;
    }
  }

  // Marquee completely inside a filled shape
  if (path.closed && !options.outlineView && hasVisibleFill(path)) {
    const probe = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    if (isPointInFilledPath(probe, path)) return true;
    const corners = [
      { x: box.x, y: box.y },
      { x: box.x + box.width, y: box.y },
      { x: box.x + box.width, y: box.y + box.height },
      { x: box.x, y: box.y + box.height }
    ];
    if (corners.some((c) => isPointInFilledPath(c, path))) return true;
  }

  return false;
}
