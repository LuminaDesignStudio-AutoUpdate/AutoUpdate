import type { AnchorPoint, Rect, Vec2, VectorPath } from "../types/document";
import {
  dist,
  distToCubic,
  evalCubic,
  getAllPathSegments,
  getPathBounds,
  getPathSegments,
} from "./math";
import { pathIntersectsRect } from "./geometry";

function flattenContour(anchors: AnchorPoint[], closed: boolean, stepsPerCurve: number): Vec2[] {
  const poly: Vec2[] = [];
  const segments = getPathSegments({ anchors, closed } as VectorPath);
  for (const seg of segments) {
    if (seg.isLine) {
      poly.push(seg.p0);
    } else {
      for (let i = 0; i < stepsPerCurve; i++) {
        poly.push(evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, i / stepsPerCurve));
      }
    }
  }
  return poly;
}

function toggleByPolygon(point: Vec2, poly: Vec2[], inside: boolean): boolean {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/**
 * Even-odd point-in-fill test across the main contour AND every subpath, so holes
 * (letter counters) and secondary contours of compound paths are handled correctly.
 */
export function isPointInFilledPath(point: Vec2, path: VectorPath, stepsPerCurve = 16): boolean {
  let inside = false;
  if (path.closed && path.anchors.length >= 3) {
    inside = toggleByPolygon(point, flattenContour(path.anchors, path.closed, stepsPerCurve), inside);
  }
  if (path.subpaths) {
    for (const sp of path.subpaths) {
      if (sp.length >= 3) inside = toggleByPolygon(point, flattenContour(sp, true, stepsPerCurve), inside);
    }
  }
  return inside;
}

/** Ray-casting point-in-polygon check against flattened cubic path. */
export function isPointInClosedPath(point: Vec2, path: VectorPath, stepsPerCurve = 16): boolean {
  if (path.subpaths && path.subpaths.length > 0) return isPointInFilledPath(point, path, stepsPerCurve);
  if (!path.closed || path.anchors.length < 3) return false;
  const poly: Vec2[] = [];
  const segments = getPathSegments(path);
  for (const seg of segments) {
    if (seg.isLine) {
      poly.push(seg.p0);
    } else {
      for (let i = 0; i < stepsPerCurve; i++) {
        poly.push(evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, i / stepsPerCurve));
      }
    }
  }

  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Hit test a single VectorPath at artboard-space point with zoom-adjusted tolerance. */
export function hitTestPath(point: Vec2, path: VectorPath, tolerance: number, allowLocked = false): boolean {
  if (!path.visible || (!allowLocked && path.locked) || path.anchors.length === 0) return false;

  const strokePad = Math.max(tolerance, (path.style.stroke ? path.style.strokeWidth : 0) / 2 + tolerance);
  const b = getPathBounds(path);
  if (
    point.x < b.x - strokePad ||
    point.x > b.x + b.width + strokePad ||
    point.y < b.y - strokePad ||
    point.y > b.y + b.height + strokePad
  ) {
    return false;
  }

  // Check stroke/outline proximity first (all contours, including compound subpaths)
  const segments = getAllPathSegments(path);
  for (const seg of segments) {
    if (distToCubic(point, seg) <= strokePad) {
      return true;
    }
  }

  // Check filled interior if closed and has fill or is a Bitmap Notebook (even-odd across all contours)
  if (path.closed && (path.style.fill !== null || path.fillGradient || path.mesh || path.kind === "bitmap-notebook")) {
    return isPointInClosedPath(point, path);
  }

  return false;
}

/** Return top-most hit path ID, searching top-to-bottom. */
export function hitTestPathsTopMost(
  point: Vec2,
  paths: VectorPath[],
  tolerance: number,
  allowLocked = false
): VectorPath | null {
  for (let i = paths.length - 1; i >= 0; i--) {
    if (hitTestPath(point, paths[i], tolerance, allowLocked)) {
      return paths[i];
    }
  }
  return null;
}

/** Find all visible, unlocked path IDs whose bounds intersect marquee rect. */
export function hitTestMarquee(
  marquee: Rect,
  paths: VectorPath[],
  options: { outlineView?: boolean } = {}
): string[] {
  const norm: Rect = {
    x: Math.min(marquee.x, marquee.x + marquee.width),
    y: Math.min(marquee.y, marquee.y + marquee.height),
    width: Math.abs(marquee.width),
    height: Math.abs(marquee.height)
  };
  return paths.filter((p) => pathIntersectsRect(p, norm, options)).map((p) => p.id);
}

/** Main-contour anchors plus every subpath anchor (compound paths). */
export function allAnchorsOf(p: VectorPath): AnchorPoint[] {
  if (!p.subpaths || p.subpaths.length === 0) return p.anchors;
  const out = p.anchors.slice();
  for (const sp of p.subpaths) for (const a of sp) out.push(a);
  return out;
}

export type DirectHitResult =
  | { kind: "handle"; pathId: string; anchorId: string; handle: "in" | "out" }
  | { kind: "anchor"; pathId: string; anchorId: string }
  | { kind: "path"; pathId: string }
  | null;

export interface DirectHitOptions {
  /** Anchors whose handles are currently drawn (and therefore grabbable). */
  handleAnchorKeys?: Set<string> | null;
  /** Handle tip hit radius (world units). Defaults to tolerance. */
  handleTolerance?: number;
}

/**
 * Direct-Select hit testing. Priority:
 *   1. Bezier handle tips of displayed handles (generous radius),
 *   2. anchor points (selected paths first, then any visible unlocked path),
 *   3. path outlines/fills.
 */
export function hitTestDirectSelect(
  point: Vec2,
  paths: VectorPath[],
  selectedPathIds: Set<string>,
  tolerance: number,
  options: DirectHitOptions = {}
): DirectHitResult {
  const handleTol = options.handleTolerance ?? tolerance;
  const keys = options.handleAnchorKeys ?? null;

  // 1. Handle tips (top-most path first). Pick the closest tip within radius.
  let bestHandle: DirectHitResult = null;
  let bestHandleDist = Infinity;
  for (let i = paths.length - 1; i >= 0; i--) {
    const p = paths[i];
    if (!p.visible || p.locked) continue;
    if (!keys && !selectedPathIds.has(p.id)) continue;
    for (const a of allAnchorsOf(p)) {
      if (keys && !keys.has(p.id + "\u0000" + a.id)) continue;
      for (const side of ["out", "in"] as const) {
        const h = side === "out" ? a.outHandle : a.inHandle;
        if (!h) continue;
        // A handle retracted onto (or extremely close to) its anchor is not grabbable.
        if (dist(h, a) <= tolerance * 0.35) continue;
        const d = dist(point, h);
        if (d <= handleTol && d < bestHandleDist) {
          bestHandleDist = d;
          bestHandle = { kind: "handle", pathId: p.id, anchorId: a.id, handle: side };
        }
      }
    }
    if (bestHandle) break;
  }
  if (bestHandle) return bestHandle;

  // 2. Anchor points (prioritize selected paths, then any visible unlocked path)
  const ordered = [
    ...paths.filter((p) => selectedPathIds.has(p.id)).reverse(),
    ...paths.filter((p) => !selectedPathIds.has(p.id)).reverse()
  ];
  let bestAnchor: DirectHitResult = null;
  let bestAnchorDist = Infinity;
  for (const p of ordered) {
    if (!p.visible || p.locked) continue;
    for (const a of allAnchorsOf(p)) {
      const d = dist(point, a);
      if (d <= tolerance && d < bestAnchorDist) {
        bestAnchorDist = d;
        bestAnchor = { kind: "anchor", pathId: p.id, anchorId: a.id };
      }
    }
    if (bestAnchor) break;
  }
  if (bestAnchor) return bestAnchor;

  // 3. Fallback to path hit
  const pathHit = hitTestPathsTopMost(point, paths, tolerance);
  if (pathHit) {
    return { kind: "path", pathId: pathHit.id };
  }
  return null;
}

export type TransformHandleId =
  | "nw"
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w"
  | "rotate";

export function getTransformHandles(bounds: Rect, zoom: number): Record<TransformHandleId, Vec2> {
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const rotOffset = 26 / zoom;
  return {
    nw: { x: bounds.x, y: bounds.y },
    n: { x: cx, y: bounds.y },
    ne: { x: bounds.x + bounds.width, y: bounds.y },
    e: { x: bounds.x + bounds.width, y: cy },
    se: { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    s: { x: cx, y: bounds.y + bounds.height },
    sw: { x: bounds.x, y: bounds.y + bounds.height },
    w: { x: bounds.x, y: cy },
    rotate: { x: cx, y: bounds.y - rotOffset }
  };
}

export function hitTestTransformHandle(
  point: Vec2,
  bounds: Rect,
  zoom: number,
  screenTolerance = 9
): TransformHandleId | null {
  const worldTol = screenTolerance / zoom;
  const handles = getTransformHandles(bounds, zoom);
  const order: TransformHandleId[] = ["rotate", "nw", "ne", "se", "sw", "n", "e", "s", "w"];
  for (const id of order) {
    if (dist(point, handles[id]) <= worldTol) {
      return id;
    }
  }
  return null;
}

export type CornerId = "nw" | "ne" | "se" | "sw";

/**
 * Hit-test the outer rotation zones just outside the 4 bounding-box corners.
 * Returns the corner id if the pointer is outside the inner resize handle radius
 * (innerScreenPx) and within outerScreenPx of a corner, outside the bounding box.
 */
export function hitTestOuterCornerRotate(
  point: Vec2,
  bounds: Rect,
  zoom: number,
  innerScreenPx = 9,
  outerScreenPx = 28
): CornerId | null {
  const inner = innerScreenPx / zoom;
  const outer = outerScreenPx / zoom;
  const insideBox =
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height;
  if (insideBox) return null;

  const corners: { id: CornerId; pt: Vec2; sx: number; sy: number }[] = [
    { id: "nw", pt: { x: bounds.x, y: bounds.y }, sx: -1, sy: -1 },
    { id: "ne", pt: { x: bounds.x + bounds.width, y: bounds.y }, sx: 1, sy: -1 },
    { id: "se", pt: { x: bounds.x + bounds.width, y: bounds.y + bounds.height }, sx: 1, sy: 1 },
    { id: "sw", pt: { x: bounds.x, y: bounds.y + bounds.height }, sx: -1, sy: 1 }
  ];

  const margin = 4 / zoom;
  for (const c of corners) {
    const d = dist(point, c.pt);
    if (d > inner && d <= outer) {
      const dx = (point.x - c.pt.x) * c.sx;
      const dy = (point.y - c.pt.y) * c.sy;
      if (dx >= -margin && dy >= -margin) {
        return c.id;
      }
    }
  }
  return null;
}
