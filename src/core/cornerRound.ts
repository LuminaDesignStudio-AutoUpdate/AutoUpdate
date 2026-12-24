import type {
  AnchorPoint,
  DraftlineDocument,
  SelectedAnchorRef,
  Vec2,
  VectorPath
} from "../types/document";
import { dist, uid } from "./math";
import { isPointInClosedPath } from "./hitTest";
import { anchorKey } from "./pathEdit";

/**
 * Live Corners: find sharp corners (between two straight segments) and round
 * them with true circular cubic Bezier arcs.
 */

export interface CornerInfo {
  pathId: string;
  anchorId: string;
  index: number;
  /** The sharp corner position. */
  corner: Vec2;
  /** Unit vectors from the corner toward the previous / next anchor. */
  u1: Vec2;
  u2: Vec2;
  len1: number;
  len2: number;
  /** Interior angle at the corner in radians (0..PI). */
  theta: number;
  /** Unit vector along the angle bisector, pointing into the interior. */
  bisector: Vec2;
  /** Largest radius allowed before adjacent rounded corners would collide. */
  maxR: number;
}

const COLLINEAR_EPS = 0.02; // radians (~1.1 degrees)

function straight(h1: Vec2 | null, h2: Vec2 | null): boolean {
  return h1 === null && h2 === null;
}

/** Inspect one anchor; returns corner info if it is an eligible sharp corner. */
export function getCornerInfo(path: VectorPath, index: number): CornerInfo | null {
  const { anchors, closed } = path;
  const n = anchors.length;
  if (n < 3) return null;
  if (!closed && (index <= 0 || index >= n - 1)) return null;
  const a = anchors[index];
  const prev = anchors[(index - 1 + n) % n];
  const next = anchors[(index + 1) % n];
  if (!a || !prev || !next) return null;
  if (a.inHandle || a.outHandle) return null;
  if (!straight(prev.outHandle, a.inHandle)) return null;
  if (!straight(a.outHandle, next.inHandle)) return null;

  const len1 = dist(a, prev);
  const len2 = dist(a, next);
  if (len1 < 1e-6 || len2 < 1e-6) return null;
  const u1 = { x: (prev.x - a.x) / len1, y: (prev.y - a.y) / len1 };
  const u2 = { x: (next.x - a.x) / len2, y: (next.y - a.y) / len2 };
  const cosT = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
  const theta = Math.acos(cosT);
  if (theta < COLLINEAR_EPS || theta > Math.PI - COLLINEAR_EPS) return null;

  let bx = u1.x + u2.x;
  let by = u1.y + u2.y;
  const bl = Math.hypot(bx, by) || 1;
  bx /= bl;
  by /= bl;

  // Closed shapes: make sure the bisector points into the filled interior
  // (handles reflex corners and either winding direction).
  if (closed) {
    const probe = Math.min(len1, len2) * 0.05;
    const insidePlus = isPointInClosedPath({ x: a.x + bx * probe, y: a.y + by * probe }, path);
    const insideMinus = isPointInClosedPath({ x: a.x - bx * probe, y: a.y - by * probe }, path);
    if (!insidePlus && insideMinus) {
      bx = -bx;
      by = -by;
    }
  }

  const maxR = (Math.min(len1, len2) / 2) * Math.tan(theta / 2);
  return {
    pathId: path.id,
    anchorId: a.id,
    index,
    corner: { x: a.x, y: a.y },
    u1,
    u2,
    len1,
    len2,
    theta,
    bisector: { x: bx, y: by },
    maxR
  };
}

/**
 * Corners that show live-corner widgets in Direct Select: eligible sharp corners
 * among the selected anchors, or — when a path is selected but no individual
 * anchor is — every eligible corner of the selected paths.
 */
export function getLiveCorners(
  doc: DraftlineDocument,
  selectedPathIds: Set<string>,
  selectedAnchors: SelectedAnchorRef[]
): CornerInfo[] {
  const out: CornerInfo[] = [];
  const sel = new Set(selectedAnchors.map((r) => anchorKey(r.pathId, r.anchorId)));
  const useAnchors = sel.size > 0;
  for (const p of doc.paths) {
    if (!p.visible || p.locked) continue;
    if (!useAnchors && !selectedPathIds.has(p.id)) continue;
    if (useAnchors && !selectedPathIds.has(p.id) && !selectedAnchors.some((r) => r.pathId === p.id))
      continue;
    for (let i = 0; i < p.anchors.length; i++) {
      if (useAnchors && !sel.has(anchorKey(p.id, p.anchors[i].id))) continue;
      const c = getCornerInfo(p, i);
      if (c) out.push(c);
    }
  }
  return out;
}

/** Screen-space widget placement: offset along the interior bisector. */
export function cornerWidgetWorldPos(
  c: CornerInfo,
  zoom: number,
  offsetPx = 18
): { pos: Vec2; offsetWorld: number } {
  const half = c.theta / 2;
  // Distance from corner to where the bisector meets the chord between edge midpoints
  const midBisectorDist = (Math.min(c.len1, c.len2) / 2) * Math.cos(half);
  const offsetWorld = Math.min(offsetPx / zoom, Math.max(6 / zoom, midBisectorDist));
  return {
    pos: { x: c.corner.x + c.bisector.x * offsetWorld, y: c.corner.y + c.bisector.y * offsetWorld },
    offsetWorld
  };
}

export function hitTestCornerWidget(
  point: Vec2,
  corners: CornerInfo[],
  zoom: number,
  radiusPx = 9
): CornerInfo | null {
  let best: CornerInfo | null = null;
  let bestD = Infinity;
  for (const c of corners) {
    const { pos } = cornerWidgetWorldPos(c, zoom);
    const d = dist(point, pos);
    if (d <= radiusPx / zoom && d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

/**
 * Radius from dragging: how far the pointer moved inward along the bisector,
 * measured from where the drag started.
 */
export function cornerRadiusFromDrag(
  c: CornerInfo,
  startPointer: Vec2,
  pointer: Vec2
): number {
  const dx = pointer.x - startPointer.x;
  const dy = pointer.y - startPointer.y;
  return dx * c.bisector.x + dy * c.bisector.y;
}

export function clampCornerRadius(c: CornerInfo, r: number): number {
  if (r <= 1) return 0;
  return Math.min(r, c.maxR);
}

/**
 * Build the two tangent anchors + circular arc that replace a sharp corner.
 * Handle length h = r * (4/3) * tan((PI - theta) / 4) along each tangent.
 */
export function roundedCornerAnchors(c: CornerInfo, r: number): [AnchorPoint, AnchorPoint] {
  const half = c.theta / 2;
  const t = r / Math.tan(half);
  const h = r * (4 / 3) * Math.tan((Math.PI - c.theta) / 4);
  const t1 = { x: c.corner.x + c.u1.x * t, y: c.corner.y + c.u1.y * t };
  const t2 = { x: c.corner.x + c.u2.x * t, y: c.corner.y + c.u2.y * t };
  const a1: AnchorPoint = {
    id: uid("pt"),
    x: t1.x,
    y: t1.y,
    inHandle: null,
    outHandle: { x: t1.x - c.u1.x * h, y: t1.y - c.u1.y * h },
    mode: "corner"
  };
  const a2: AnchorPoint = {
    id: uid("pt"),
    x: t2.x,
    y: t2.y,
    inHandle: { x: t2.x - c.u2.x * h, y: t2.y - c.u2.y * h },
    outHandle: null,
    mode: "corner"
  };
  return [a1, a2];
}

export interface CornerTarget {
  pathId: string;
  anchorId: string;
  radius: number;
}

/**
 * Apply rounding to the given corners of the ORIGINAL document.
 * radius <= 0 leaves the corner sharp. Returns the new document and the refs of
 * the generated tangent anchors (so they can become the selection).
 */
export function applyCornerRadii(
  doc: DraftlineDocument,
  targets: { pathId: string; anchorId: string; radius: number }[]
): { doc: DraftlineDocument; newAnchors: SelectedAnchorRef[] } {
  const newAnchors: SelectedAnchorRef[] = [];
  const byPath = new Map<string, Map<string, number>>();
  for (const t of targets) {
    if (t.radius <= 0) continue;
    let m = byPath.get(t.pathId);
    if (!m) byPath.set(t.pathId, (m = new Map()));
    m.set(t.anchorId, t.radius);
  }
  if (byPath.size === 0) return { doc, newAnchors };

  const paths = doc.paths.map((p) => {
    const m = byPath.get(p.id);
    if (!m || p.locked) return p;
    const anchors: AnchorPoint[] = [];
    let changed = false;
    p.anchors.forEach((a, i) => {
      const r = m.get(a.id);
      const info = r !== undefined ? getCornerInfo(p, i) : null;
      if (r === undefined || !info) {
        anchors.push(a);
        return;
      }
      const rr = Math.min(r, info.maxR);
      if (rr <= 0) {
        anchors.push(a);
        return;
      }
      const [a1, a2] = roundedCornerAnchors(info, rr);
      anchors.push(a1, a2);
      newAnchors.push({ pathId: p.id, anchorId: a1.id }, { pathId: p.id, anchorId: a2.id });
      changed = true;
    });
    return changed ? { ...p, kind: "path" as const, anchors } : p;
  });
  return { doc: { ...doc, paths }, newAnchors };
}
