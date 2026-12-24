import type { AnchorPoint, Rect, Vec2, VectorPath } from "../types/document";

export function uid(prefix = "id"): string {
  const rand = Math.random().toString(36).slice(2, 9);
  const time = Date.now().toString(36).slice(-4);
  return `${prefix}_${time}${rand}`;
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(v: Vec2, s: number): Vec2 {
  return { x: v.x * s, y: v.y * s };
}

export function len(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function normalize(v: Vec2): Vec2 {
  const l = len(v);
  return l > 1e-9 ? { x: v.x / l, y: v.y / l } : { x: 0, y: 0 };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

export function snapValue(value: number, gridSize: number): number {
  if (gridSize <= 0) return value;
  return Math.round(value / gridSize) * gridSize;
}

export function snapPoint(p: Vec2, gridSize: number): Vec2 {
  return { x: snapValue(p.x, gridSize), y: snapValue(p.y, gridSize) };
}

/** Evaluate cubic Bezier curve at parameter t in [0, 1]. */
export function evalCubic(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const c = 3 * mt * t2;
  const d = t2 * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y
  };
}

/** Evaluate 1D cubic Bezier at t. */
function evalCubic1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

/** Analytical extrema t values in (0, 1) for a 1D cubic Bezier. */
function cubicExtrema1D(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -3 * p0 + 9 * p1 - 9 * p2 + 3 * p3;
  const b = 6 * p0 - 12 * p1 + 6 * p2;
  const c = -3 * p0 + 3 * p1;
  const roots: number[] = [];

  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) > 1e-9) {
      const t = -c / b;
      if (t > 0 && t < 1) roots.push(t);
    }
    return roots;
  }

  const disc = b * b - 4 * a * c;
  if (disc < 0) return roots;
  const sqrtD = Math.sqrt(disc);
  const t1 = (-b + sqrtD) / (2 * a);
  const t2 = (-b - sqrtD) / (2 * a);
  if (t1 > 0 && t1 < 1) roots.push(t1);
  if (t2 > 0 && t2 < 1 && Math.abs(t2 - t1) > 1e-9) roots.push(t2);
  return roots;
}

/** Exact tight bounding box of a cubic Bezier segment. */
export function cubicSegmentBounds(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2): Rect {
  let minX = Math.min(p0.x, p3.x);
  let maxX = Math.max(p0.x, p3.x);
  let minY = Math.min(p0.y, p3.y);
  let maxY = Math.max(p0.y, p3.y);

  for (const t of cubicExtrema1D(p0.x, p1.x, p2.x, p3.x)) {
    const x = evalCubic1D(p0.x, p1.x, p2.x, p3.x, t);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  for (const t of cubicExtrema1D(p0.y, p1.y, p2.y, p3.y)) {
    const y = evalCubic1D(p0.y, p1.y, p2.y, p3.y, t);
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export interface CubicSegment {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
  isLine: boolean;
}

/** Extract all cubic segments of a VectorPath. */
export function getPathSegments(path: VectorPath): CubicSegment[] {
  const { anchors, closed } = path;
  const n = anchors.length;
  if (n < 2) return [];
  const segCount = closed ? n : n - 1;
  const segments: CubicSegment[] = [];

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % n];
    const p0 = { x: a.x, y: a.y };
    const p3 = { x: b.x, y: b.y };
    const hasCurve = a.outHandle !== null || b.inHandle !== null;
    const p1 = a.outHandle ? { ...a.outHandle } : p0;
    const p2 = b.inHandle ? { ...b.inHandle } : p3;
    segments.push({ p0, p1, p2, p3, isLine: !hasCurve });
  }
  return segments;
}

/**
 * Segments of every contour of a VectorPath: the main `anchors` contour plus every
 * secondary contour in `subpaths` (compound paths, outlined glyph holes/counters).
 * Secondary contours are always treated as closed.
 */
export function getAllPathSegments(path: VectorPath): CubicSegment[] {
  const segments = getPathSegments(path);
  if (path.subpaths && path.subpaths.length > 0) {
    for (const sp of path.subpaths) {
      if (sp.length < 2) continue;
      segments.push(...getPathSegments({ ...path, anchors: sp, subpaths: undefined, closed: true }));
    }
  }
  return segments;
}

/** Every contour (anchor list) of a VectorPath, main contour first. */
export function getPathContours(path: VectorPath): AnchorPoint[][] {
  const out: AnchorPoint[][] = [path.anchors];
  if (path.subpaths) for (const sp of path.subpaths) if (sp.length > 0) out.push(sp);
  return out;
}

/** Compute exact tight bounding box of a VectorPath in artboard coordinates (all contours). */
export function getPathBounds(path: VectorPath): Rect {
  const hasSubs = Boolean(path.subpaths && path.subpaths.some((sp) => sp.length > 0));
  if (path.anchors.length === 0 && !hasSubs) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  if (path.anchors.length === 1 && !hasSubs) {
    return { x: path.anchors[0].x, y: path.anchors[0].y, width: 0, height: 0 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const segments = hasSubs ? getAllPathSegments(path) : getPathSegments(path);
  for (const seg of segments) {
    const b = seg.isLine
      ? {
          x: Math.min(seg.p0.x, seg.p3.x),
          y: Math.min(seg.p0.y, seg.p3.y),
          width: Math.abs(seg.p3.x - seg.p0.x),
          height: Math.abs(seg.p3.y - seg.p0.y)
        }
      : cubicSegmentBounds(seg.p0, seg.p1, seg.p2, seg.p3);

    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  if (!Number.isFinite(minX)) {
    // Only degenerate (single-anchor) contours: fall back to anchor positions.
    for (const contour of getPathContours(path)) {
      for (const a of contour) {
        minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x);
        minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y);
      }
    }
    if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function roundFlipCoord(v: number): number {
  return Math.round(v * 1e6) / 1e6;
}

export type FlipAxis = "horizontal" | "vertical";

/**
 * Mirror a VectorPath across the vertical (horizontal flip) or horizontal (vertical flip)
 * axis through `center`. Mirrors every anchor and Bézier handle of the main contour and
 * every subpath, mesh nodes, and type-on-path guides (via transformPath), live text
 * (origin + rotation + scale sign), and object-bounding-box gradient coordinates.
 */
export function flipPathAround(path: VectorPath, center: Vec2, axis: FlipAxis): VectorPath {
  const horiz = axis === "horizontal";
  let next = transformPath(path, (pt) =>
    horiz ? { x: 2 * center.x - pt.x, y: pt.y } : { x: pt.x, y: 2 * center.y - pt.y }
  );
  if (next.kind === "text" && next.text && path.text) {
    const t = path.text;
    next = {
      ...next,
      text: {
        ...next.text,
        x: horiz ? 2 * center.x - t.x : t.x,
        y: horiz ? t.y : 2 * center.y - t.y,
        rotation: -t.rotation,
        scaleX: horiz ? -t.scaleX : t.scaleX,
        scaleY: horiz ? t.scaleY : -t.scaleY
      }
    };
    // Rebuild bounds anchors from the mirrored text data when not on a path.
    if (!t.textOnPath) {
      next = { ...next, anchors: transformPath({ ...path, anchors: path.anchors, subpaths: undefined, mesh: undefined }, (pt) =>
        horiz ? { x: 2 * center.x - pt.x, y: pt.y } : { x: pt.x, y: 2 * center.y - pt.y }
      ).anchors };
    }
  }
  if (next.fillGradient) {
    const g = next.fillGradient;
    next = {
      ...next,
      fillGradient: horiz
        ? { ...g, x1: roundFlipCoord(1 - g.x1), x2: roundFlipCoord(1 - g.x2) }
        : { ...g, y1: roundFlipCoord(1 - g.y1), y2: roundFlipCoord(1 - g.y2) }
    };
  }
  return next;
}

/** Union bounding box of multiple paths. */
export function getSelectionBounds(paths: VectorPath[]): Rect | null {
  if (paths.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const p of paths) {
    const b = getPathBounds(p);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

/** Distance from point p to line segment [a, b]. */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return dist(p, a);
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq, 0, 1);
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Approximate minimum distance from point p to a cubic Bezier segment via subdivision. */
export function distToCubic(p: Vec2, seg: CubicSegment, steps = 24): number {
  if (seg.isLine) {
    return distToSegment(p, seg.p0, seg.p3);
  }
  let best = Infinity;
  let prev = seg.p0;
  for (let i = 1; i <= steps; i++) {
    const cur = evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, i / steps);
    const d = distToSegment(p, prev, cur);
    if (d < best) best = d;
    prev = cur;
  }
  return best;
}

function mapAnchorList(anchors: AnchorPoint[], fn: (pt: Vec2) => Vec2): AnchorPoint[] {
  return anchors.map((a): AnchorPoint => {
    const p = fn({ x: a.x, y: a.y });
    return {
      ...a,
      x: p.x,
      y: p.y,
      inHandle: a.inHandle ? fn(a.inHandle) : null,
      outHandle: a.outHandle ? fn(a.outHandle) : null
    };
  });
}

/** Transform every anchor, subpath, and mesh node of a VectorPath with a pure point mapper. */
export function transformPath(path: VectorPath, fn: (pt: Vec2) => Vec2): VectorPath {
  return {
    ...path,
    anchors: mapAnchorList(path.anchors, fn),
    subpaths: path.subpaths ? path.subpaths.map((sp) => mapAnchorList(sp, fn)) : undefined,
    text: path.text?.textOnPath
      ? {
          ...path.text,
          textOnPath: {
            ...path.text.textOnPath,
            anchors: mapAnchorList(path.text.textOnPath.anchors, fn)
          }
        }
      : path.text,
    mesh: path.mesh
      ? {
          ...path.mesh,
          nodes: path.mesh.nodes.map((node) => {
            const p = fn({ x: node.x, y: node.y });
            return { ...node, x: p.x, y: p.y };
          })
        }
      : undefined
  };
}

export function translatePath(path: VectorPath, dx: number, dy: number): VectorPath {
  const next = transformPath(path, (pt) => ({ x: pt.x + dx, y: pt.y + dy }));
  if (next.kind === "text" && next.text) {
    return {
      ...next,
      text: { ...next.text, x: next.text.x + dx, y: next.text.y + dy }
    };
  }
  return next;
}

export function scalePathAround(
  path: VectorPath,
  origin: Vec2,
  sx: number,
  sy: number
): VectorPath {
  const next = transformPath(path, (pt) => ({
    x: origin.x + (pt.x - origin.x) * sx,
    y: origin.y + (pt.y - origin.y) * sy
  }));
  if (next.kind === "text" && next.text) {
    return {
      ...next,
      text: {
        ...next.text,
        x: origin.x + (next.text.x - origin.x) * sx,
        y: origin.y + (next.text.y - origin.y) * sy,
        scaleX: next.text.scaleX * sx,
        scaleY: next.text.scaleY * sy
      }
    };
  }
  return next;
}

export function rotatePathAround(path: VectorPath, origin: Vec2, radians: number): VectorPath {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const next = transformPath(path, (pt) => {
    const dx = pt.x - origin.x;
    const dy = pt.y - origin.y;
    return {
      x: origin.x + dx * cos - dy * sin,
      y: origin.y + dx * sin + dy * cos
    };
  });
  if (next.kind === "text" && next.text) {
    const dx = next.text.x - origin.x;
    const dy = next.text.y - origin.y;
    return {
      ...next,
      text: {
        ...next.text,
        x: origin.x + dx * cos - dy * sin,
        y: origin.y + dx * sin + dy * cos,
        rotation: next.text.rotation + radians
      }
    };
  }
  return next;
}

/** Convert screen/canvas-CSS coordinates to artboard coordinates. */
export function screenToWorld(
  screen: Vec2,
  viewport: { panX: number; panY: number; zoom: number }
): Vec2 {
  return {
    x: (screen.x - viewport.panX) / viewport.zoom,
    y: (screen.y - viewport.panY) / viewport.zoom
  };
}

/** Convert artboard coordinates to screen/canvas-CSS coordinates. */
export function worldToScreen(
  world: Vec2,
  viewport: { panX: number; panY: number; zoom: number }
): Vec2 {
  return {
    x: world.x * viewport.zoom + viewport.panX,
    y: world.y * viewport.zoom + viewport.panY
  };
}

/**
 * Snap a moved bounding box's closest horizontal edge (left or right) and closest vertical edge
 * (top or bottom) directly onto the nearest visible grid line, returning adjusted (dx, dy).
 */
export function snapBoundsMoveToGrid(
  startBounds: Rect,
  dx: number,
  dy: number,
  step: number
): { dx: number; dy: number } {
  if (!(step > 0)) return { dx, dy };
  const left = startBounds.x + dx;
  const right = left + startBounds.width;
  const snapLeft = Math.round(left / step) * step;
  const snapRight = Math.round(right / step) * step;
  const adjX =
    Math.abs(snapLeft - left) <= Math.abs(snapRight - right)
      ? snapLeft - left
      : snapRight - right;

  const top = startBounds.y + dy;
  const bottom = top + startBounds.height;
  const snapTop = Math.round(top / step) * step;
  const snapBottom = Math.round(bottom / step) * step;
  const adjY =
    Math.abs(snapTop - top) <= Math.abs(snapBottom - bottom)
      ? snapTop - top
      : snapBottom - bottom;

  return { dx: dx + adjX, dy: dy + adjY };
}

/**
 * Snap a dragged anchor's absolute world coordinate directly onto the nearest visible grid line,
 * returning adjusted (dx, dy) relative to anchorOrigin.
 */
export function snapAnchorMoveToGrid(
  anchorOrigin: Vec2,
  dx: number,
  dy: number,
  step: number
): { dx: number; dy: number } {
  if (!(step > 0)) return { dx, dy };
  const snappedX = Math.round((anchorOrigin.x + dx) / step) * step;
  const snappedY = Math.round((anchorOrigin.y + dy) / step) * step;
  return {
    dx: snappedX - anchorOrigin.x,
    dy: snappedY - anchorOrigin.y
  };
}
