import polygonClipping, { type MultiPolygon, type Polygon, type Ring } from "polygon-clipping";
import type { AnchorPoint, StrokeJoin, Vec2, VectorPath } from "../types/document";
import { evalCubic, uid } from "./math";
import { ringArea } from "./shapeBuilder";

export interface OffsetPathOptions {
  join: StrokeJoin;
  miterLimit: number;
}

/** Signed area of a polygon point list in screen coords (Y-down). > 0 means CW. */
function signedArea(pts: Vec2[]): number {
  let sum = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

/** Convert polygon-clipping Ring (closed [x,y][]) to open Vec2[] without duplicate closing point or tiny edges. */
function ringToCleanPts(ring: Ring, minEdge = 0.05): Vec2[] {
  const raw: Vec2[] = [];
  const end =
    ring.length > 1 &&
    Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 1e-6
      ? ring.length - 1
      : ring.length;
  for (let i = 0; i < end; i++) {
    const pt = { x: ring[i][0], y: ring[i][1] };
    if (raw.length === 0 || Math.hypot(pt.x - raw[raw.length - 1].x, pt.y - raw[raw.length - 1].y) >= minEdge) {
      raw.push(pt);
    }
  }
  while (raw.length > 2 && Math.hypot(raw[0].x - raw[raw.length - 1].x, raw[0].y - raw[raw.length - 1].y) < minEdge) {
    raw.pop();
  }
  return raw;
}

/** Remove nearly-collinear redundant vertices from a closed point list. */
function removeCollinear(pts: Vec2[], tol = 1e-3): Vec2[] {
  if (pts.length < 4) return pts;
  const out: Vec2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const cross = Math.abs((cur.x - prev.x) * dy - (cur.y - prev.y) * dx) / len;
    if (cross > tol) out.push(cur);
  }
  return out.length >= 3 ? out : pts;
}

/** Intersect two infinite lines (p1 + t*d1) and (p2 + u*d2). Returns null if parallel. */
function intersectLines(p1: Vec2, d1: Vec2, p2: Vec2, d2: Vec2): Vec2 | null {
  const denom = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(denom) < 1e-9) return null;
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const t = (rx * d2.y - ry * d2.x) / denom;
  if (!Number.isFinite(t)) return null;
  return { x: p1.x + t * d1.x, y: p1.y + t * d1.y };
}

/** Proper segment-segment intersection for two non-adjacent segments (a->b) and (c->d). */
function segmentIntersection(a: Vec2, b: Vec2, c: Vec2, d: Vec2): { pt: Vec2; t: number; u: number } | null {
  const minAx = Math.min(a.x, b.x), maxAx = Math.max(a.x, b.x);
  const minCx = Math.min(c.x, d.x), maxCx = Math.max(c.x, d.x);
  if (maxAx < minCx - 1e-6 || maxCx < minAx - 1e-6) return null;
  const minAy = Math.min(a.y, b.y), maxAy = Math.max(a.y, b.y);
  const minCy = Math.min(c.y, d.y), maxCy = Math.max(c.y, d.y);
  if (maxAy < minCy - 1e-6 || maxCy < minAy - 1e-6) return null;

  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-9) return null;
  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const t = (qpx * sY - qpy * sX) / denom;
  const u = (qpx * rY - qpy * rX) / denom;
  const eps = 1e-5;
  if (t > eps && t < 1 - eps && u > eps && u < 1 - eps) {
    return { pt: { x: a.x + t * rX, y: a.y + t * rY }, t, u };
  }
  return null;
}

/**
 * Split a potentially self-intersecting closed ring into simple loops and keep only
 * loops whose winding matches expectedSign (+1 for CW outer, -1 for CCW hole).
 * This cleanly discards inverted negative-area loops caused by inward offsetting past the medial axis.
 */
function resolveRingSelfIntersections(pts: Vec2[], expectedSign: 1 | -1): Vec2[][] {
  if (pts.length < 3) return [];

  const queue: Vec2[][] = [pts];
  const valid: Vec2[][] = [];
  let guard = 0;
  const MAX_SPLITS = 256;

  while (queue.length > 0 && guard < MAX_SPLITS) {
    const cur = queue.pop()!;
    const n = cur.length;
    if (n < 3) continue;

    let splitFound = false;
    for (let i = 0; i < n && !splitFound; i++) {
      const a = cur[i];
      const b = cur[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const c = cur[j];
        const d = cur[(j + 1) % n];
        const hit = segmentIntersection(a, b, c, d);
        if (hit) {
          // Split into two sub-loops at hit.pt:
          // Loop 1: hit.pt -> cur[i+1 .. j]
          // Loop 2: hit.pt -> cur[j+1 .. n-1, 0 .. i]
          const loop1: Vec2[] = [hit.pt];
          for (let k = i + 1; k <= j; k++) loop1.push(cur[k]);
          const loop2: Vec2[] = [hit.pt];
          for (let k = j + 1; k < n; k++) loop2.push(cur[k]);
          for (let k = 0; k <= i; k++) loop2.push(cur[k]);

          if (loop1.length >= 3) queue.push(loop1);
          if (loop2.length >= 3) queue.push(loop2);
          splitFound = true;
          guard++;
          break;
        }
      }
    }

    if (!splitFound) {
      const area = signedArea(cur);
      if (area * expectedSign > 0.5) {
        valid.push(cur);
      }
    }
  }

  return valid;
}

function ptsToPolygon(pts: Vec2[]): Polygon {
  const ring: Ring = pts.map((p) => [p.x, p.y]);
  ring.push([pts[0].x, pts[0].y]);
  return [ring];
}

function safeUnionPolys(polys: Polygon[]): MultiPolygon {
  if (polys.length === 0) return [];
  if (polys.length === 1) return [polys[0]];
  let acc: MultiPolygon = [polys[0]];
  for (let i = 1; i < polys.length; i++) {
    try {
      acc = polygonClipping.union(acc, [polys[i]]);
    } catch {
      // Skip degenerate polygon rather than crashing
    }
  }
  return acc;
}

/** Sample an open VectorPath contour into a clean polyline. */
function sampleOpenContour(anchors: AnchorPoint[], maxSteps = 12): Vec2[] {
  const pts: Vec2[] = [];
  const n = anchors.length;
  if (n < 2) return pts;
  for (let i = 0; i < n - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (i === 0) pts.push({ x: a.x, y: a.y });
    if (!a.outHandle && !b.inHandle) {
      pts.push({ x: b.x, y: b.y });
    } else {
      const p1 = a.outHandle ?? { x: a.x, y: a.y };
      const p2 = b.inHandle ?? { x: b.x, y: b.y };
      const chord = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.max(4, Math.min(maxSteps, Math.ceil(chord / 6)));
      for (let s = 1; s <= steps; s++) {
        pts.push(evalCubic({ x: a.x, y: a.y }, p1, p2, { x: b.x, y: b.y }, s / steps));
      }
    }
  }
  // Deduplicate near-identical consecutive points
  const clean: Vec2[] = [];
  for (const p of pts) {
    if (clean.length === 0 || Math.hypot(p.x - clean[clean.length - 1].x, p.y - clean[clean.length - 1].y) > 1e-3) {
      clean.push(p);
    }
  }
  return clean;
}

/** Build a single closed offset outline around an open polyline of half-width r. */
function offsetOpenPolyline(pts: Vec2[], r: number, join: StrokeJoin, miterLimit: number): MultiPolygon {
  const n = pts.length;
  if (n < 2) return [];
  const ml = Math.max(1, miterLimit);

  const buildSide = (list: Vec2[]): Vec2[] => {
    const edges: { a: Vec2; b: Vec2; tx: number; ty: number; nx: number; ny: number }[] = [];
    for (let i = 0; i < list.length - 1; i++) {
      const dx = list[i + 1].x - list[i].x;
      const dy = list[i + 1].y - list[i].y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const tx = dx / len;
      const ty = dy / len;
      const nx = ty;
      const ny = -tx;
      edges.push({
        a: { x: list[i].x + nx * r, y: list[i].y + ny * r },
        b: { x: list[i + 1].x + nx * r, y: list[i + 1].y + ny * r },
        tx,
        ty,
        nx,
        ny
      });
    }
    if (edges.length === 0) return [];
    const side: Vec2[] = [edges[0].a];
    for (let i = 1; i < edges.length; i++) {
      const prev = edges[i - 1];
      const cur = edges[i];
      const vx = prev.b.x - prev.nx * r;
      const vy = prev.b.y - prev.ny * r;
      const cross = prev.tx * cur.ty - prev.ty * cur.tx;
      if (cross > 1e-5) {
        if (join === "bevel") {
          side.push(prev.b, cur.a);
        } else if (join === "round") {
          const sa = Math.atan2(prev.b.y - vy, prev.b.x - vx);
          const ea = Math.atan2(cur.a.y - vy, cur.a.x - vx);
          let sweep = ea - sa;
          while (sweep <= 0) sweep += Math.PI * 2;
          const steps = Math.max(2, Math.min(12, Math.ceil(sweep / (Math.PI / 9))));
          for (let s = 0; s <= steps; s++) {
            const ang = sa + (sweep * s) / steps;
            side.push({ x: vx + Math.cos(ang) * r, y: vy + Math.sin(ang) * r });
          }
        } else {
          const inter = intersectLines(prev.a, { x: prev.tx, y: prev.ty }, cur.a, { x: cur.tx, y: cur.ty });
          if (inter && Math.hypot(inter.x - vx, inter.y - vy) <= r * ml + 1e-4) {
            side.push(inter);
          } else {
            side.push(prev.b, cur.a);
          }
        }
      } else {
        const inter = intersectLines(prev.a, { x: prev.tx, y: prev.ty }, cur.a, { x: cur.tx, y: cur.ty });
        if (inter && Math.hypot(inter.x - vx, inter.y - vy) <= r * Math.max(ml, 4)) {
          side.push(inter);
        } else {
          side.push(prev.b, cur.a);
        }
      }
    }
    side.push(edges[edges.length - 1].b);
    return side;
  };

  const fwd = buildSide(pts);
  const rev = buildSide([...pts].reverse());
  if (fwd.length < 2 || rev.length < 2) return [];

  const ringPts: Vec2[] = [...fwd];
  const pushCap = (center: Vec2, from: Vec2, to: Vec2) => {
    if (join === "round") {
      const sa = Math.atan2(from.y - center.y, from.x - center.x);
      const ea = Math.atan2(to.y - center.y, to.x - center.x);
      let sweep = ea - sa;
      while (sweep <= 0) sweep += Math.PI * 2;
      const steps = 8;
      for (let s = 1; s < steps; s++) {
        const ang = sa + (sweep * s) / steps;
        ringPts.push({ x: center.x + Math.cos(ang) * r, y: center.y + Math.sin(ang) * r });
      }
    }
  };
  pushCap(pts[pts.length - 1], fwd[fwd.length - 1], rev[0]);
  ringPts.push(...rev);
  pushCap(pts[0], rev[rev.length - 1], fwd[0]);

  const loops = resolveRingSelfIntersections(ringPts, 1);
  return safeUnionPolys(loops.map(ptsToPolygon));
}

/**
 * Convert an offset polygon ring back into clean AnchorPoints.
 * Fits smooth cubic handles on curved runs (e.g. round joins or offset circles)
 * while keeping crisp corner anchors on straight miter/bevel edges.
 */
/** Perpendicular distance from p to segment a-b. */
function distToSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Douglas-Peucker simplification of an open polyline (keeps endpoints). */
function douglasPeucker(pts: Vec2[], tol: number): Vec2[] {
  const n = pts.length;
  if (n <= 2) return pts.slice();
  const keep = new Array<boolean>(n).fill(false);
  keep[0] = true;
  keep[n - 1] = true;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [s, e] = stack.pop()!;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = distToSeg(pts[i], pts[s], pts[e]);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx > 0 && maxD > tol) {
      keep[idx] = true;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * Simplify a closed ring with Douglas-Peucker, anchored at its sharpest vertices so that
 * genuine corners are always preserved while dense curve samples are reduced within `tol`.
 */
function simplifyClosedRing(pts: Vec2[], tol: number): Vec2[] {
  const n = pts.length;
  if (n <= 4) return pts.slice();
  const turn = (i: number): number => {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const a1 = Math.atan2(cur.y - prev.y, cur.x - prev.x);
    const a2 = Math.atan2(next.y - cur.y, next.x - cur.x);
    let d = a2 - a1;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return Math.abs(d);
  };
  const cornerIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    if (turn(i) > (28 * Math.PI) / 180) cornerIdx.push(i);
  }
  if (cornerIdx.length < 2) {
    // Smooth closed loop: split at two opposite vertices
    const a = 0;
    const b = Math.floor(n / 2);
    const first = douglasPeucker(pts.slice(a, b + 1), tol);
    const second = douglasPeucker([...pts.slice(b), pts[0]], tol);
    return [...first.slice(0, -1), ...second.slice(0, -1)];
  }
  const out: Vec2[] = [];
  for (let k = 0; k < cornerIdx.length; k++) {
    const s = cornerIdx[k];
    const e = cornerIdx[(k + 1) % cornerIdx.length];
    const seg: Vec2[] = [];
    let i = s;
    seg.push(pts[i]);
    while (i !== e) {
      i = (i + 1) % n;
      seg.push(pts[i]);
    }
    const simp = douglasPeucker(seg, tol);
    out.push(...simp.slice(0, -1));
  }
  return out.length >= 3 ? out : pts.slice();
}

/**
 * Convert an offset polygon ring back into clean AnchorPoints.
 * Sharp corners stay corner anchors; curved runs become smooth anchors with
 * Catmull-Rom tangents whose handles are clamped to <= 0.35 x segment length.
 */
function offsetRingToAnchors(ring: Ring, preserveCurves: boolean): AnchorPoint[] {
  const pts = ringToCleanPts(ring, 0.02);
  if (pts.length < 3) return [];

  const simplified = simplifyClosedRing(pts, 0.12);
  const verts = simplified.length >= 3 ? simplified : pts;
  const m = verts.length;

  const cornerAnchor = (p: Vec2): AnchorPoint => ({
    id: uid("a"),
    x: p.x,
    y: p.y,
    inHandle: null,
    outHandle: null,
    mode: "corner"
  });

  if (!preserveCurves || m <= 3) return verts.map(cornerAnchor);

  const turnAt = (i: number): number => {
    const prev = verts[(i - 1 + m) % m];
    const cur = verts[i];
    const next = verts[(i + 1) % m];
    const a1 = Math.atan2(cur.y - prev.y, cur.x - prev.x);
    const a2 = Math.atan2(next.y - cur.y, next.x - cur.x);
    let d = a2 - a1;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return Math.abs(d);
  };
  const isCorner = verts.map((_, i) => turnAt(i) > (28 * Math.PI) / 180);
  if (isCorner.every(Boolean)) return verts.map(cornerAnchor);

  const anchors: AnchorPoint[] = [];
  for (let i = 0; i < m; i++) {
    const cur = verts[i];
    if (isCorner[i]) {
      anchors.push(cornerAnchor(cur));
      continue;
    }
    const prev = verts[(i - 1 + m) % m];
    const next = verts[(i + 1) % m];
    const dPrev = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const dNext = Math.hypot(next.x - cur.x, next.y - cur.y);
    // Tangent: along neighbour chord for smooth interior points; for a smooth point
    // next to a corner use the direction of the curved side only when both neighbours are smooth.
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);
    let inLen = dPrev * 0.3;
    let outLen = dNext * 0.3;
    if (tLen < 1e-6) {
      anchors.push(cornerAnchor(cur));
      continue;
    }
    tx /= tLen;
    ty /= tLen;
    inLen = Math.min(inLen, 0.35 * dPrev);
    outLen = Math.min(outLen, 0.35 * dNext);
    // Don't extend a handle into a corner neighbour beyond the corner direction: fine.
    anchors.push({
      id: uid("a"),
      x: cur.x,
      y: cur.y,
      inHandle: { x: cur.x - tx * inLen, y: cur.y - ty * inLen },
      outHandle: { x: cur.x + tx * outLen, y: cur.y + ty * outLen },
      mode: "smooth"
    });
  }
  return anchors;
}

// ---------------------------------------------------------------------------
// Robust Minkowski-band offset for closed contours
// ---------------------------------------------------------------------------

/** Pair type used for [x, y] tuples. */
type XY = [number, number];

function closeRing(pts: Vec2[]): Ring {
  const ring: Ring = pts.map((p) => [p.x, p.y] as XY);
  ring.push([pts[0].x, pts[0].y]);
  return ring;
}

/** Snap all coordinates to a grid (helps polygon-clipping avoid near-coincident vertex failures). */
function snapMp(mp: MultiPolygon, grid: number): MultiPolygon {
  return mp
    .map((poly) =>
      poly
        .map((ring) => {
          const out: Ring = [];
          for (const [x, y] of ring) {
            const sx = Math.round(x / grid) * grid;
            const sy = Math.round(y / grid) * grid;
            if (out.length === 0 || out[out.length - 1][0] !== sx || out[out.length - 1][1] !== sy) out.push([sx, sy]);
          }
          if (out.length > 1 && (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1])) {
            out.push([out[0][0], out[0][1]]);
          }
          return out;
        })
        .filter((ring) => ring.length >= 4)
    )
    .filter((poly) => poly.length > 0);
}

/** Union two multi-polygons, retrying with progressively coarser coordinate snapping if polygon-clipping fails. */
function robustUnion(a: MultiPolygon, b: MultiPolygon): MultiPolygon | null {
  try {
    return polygonClipping.union(a, b);
  } catch {
    // retry below
  }
  for (const grid of UNION_SNAP_GRIDS) {
    try {
      return polygonClipping.union(snapMp(a, grid), snapMp(b, grid));
    } catch {
      // try next grid
    }
  }
  return null;
}

const UNION_SNAP_GRIDS = [1e-6, 1e-5, 1e-4, 1e-3];

/** Balanced pairwise union: O(N log N) polygon-clipping work instead of a linear fold. */
function unionTree(polys: Polygon[]): MultiPolygon {
  if (polys.length === 0) return [];
  let level: MultiPolygon[] = polys.map((p) => [p]);
  while (level.length > 1) {
    const next: MultiPolygon[] = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 >= level.length) {
        next.push(level[i]);
        continue;
      }
      const u = robustUnion(level[i], level[i + 1]);
      // Fall back to concatenating (still a valid MultiPolygon) rather than crashing
      next.push(u ?? [...level[i], ...level[i + 1]]);
    }
    level = next;
  }
  return level[0];
}

function safeUnion(a: MultiPolygon, b: MultiPolygon): MultiPolygon | null {
  return robustUnion(a, b);
}

function safeDifference(a: MultiPolygon, b: MultiPolygon): MultiPolygon | null {
  try {
    return polygonClipping.difference(a, b);
  } catch {
    // retry with snapping
  }
  for (const grid of UNION_SNAP_GRIDS) {
    try {
      return polygonClipping.difference(snapMp(a, grid), snapMp(b, grid));
    } catch {
      // try next grid
    }
  }
  return null;
}

/** Adaptive cubic flattening: split until the curve is within `tol` px of its chord. */
function flattenCubicAdaptive(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, tol: number, out: Vec2[], depth = 0): void {
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const chord = Math.hypot(dx, dy);
  let flat = false;
  if (chord < 1e-9) {
    flat = Math.hypot(p1.x - p0.x, p1.y - p0.y) <= tol && Math.hypot(p2.x - p0.x, p2.y - p0.y) <= tol;
  } else {
    const d1 = Math.abs((p1.x - p0.x) * dy - (p1.y - p0.y) * dx) / chord;
    const d2 = Math.abs((p2.x - p0.x) * dy - (p2.y - p0.y) * dx) / chord;
    // Control points must also lie between the endpoints along the chord (no loops/cusps)
    const t1 = ((p1.x - p0.x) * dx + (p1.y - p0.y) * dy) / (chord * chord);
    const t2 = ((p2.x - p0.x) * dx + (p2.y - p0.y) * dy) / (chord * chord);
    flat = d1 <= tol && d2 <= tol && t1 >= -0.01 && t1 <= 1.01 && t2 >= -0.01 && t2 <= 1.01;
  }
  if (flat || depth >= 12) {
    out.push({ x: p3.x, y: p3.y });
    return;
  }
  const m01 = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const m12 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const m23 = { x: (p2.x + p3.x) / 2, y: (p2.y + p3.y) / 2 };
  const m012 = { x: (m01.x + m12.x) / 2, y: (m01.y + m12.y) / 2 };
  const m123 = { x: (m12.x + m23.x) / 2, y: (m12.y + m23.y) / 2 };
  const mid = { x: (m012.x + m123.x) / 2, y: (m012.y + m123.y) / 2 };
  flattenCubicAdaptive(p0, m01, m012, mid, tol, out, depth + 1);
  flattenCubicAdaptive(mid, m123, m23, p3, tol, out, depth + 1);
}

/** Flatten a closed contour adaptively (straight segments stay single edges). */
function flattenClosedAdaptive(anchors: AnchorPoint[], tol: number): Vec2[] {
  const n = anchors.length;
  const out: Vec2[] = [];
  if (n < 3) return out;
  out.push({ x: anchors[0].x, y: anchors[0].y });
  for (let i = 0; i < n; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % n];
    if (!a.outHandle && !b.inHandle) {
      out.push({ x: b.x, y: b.y });
    } else {
      flattenCubicAdaptive(
        { x: a.x, y: a.y },
        a.outHandle ?? { x: a.x, y: a.y },
        b.inHandle ?? { x: b.x, y: b.y },
        { x: b.x, y: b.y },
        tol,
        out
      );
    }
  }
  out.pop(); // closing duplicate
  const clean: Vec2[] = [];
  for (const p of out) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (clean.length === 0 || Math.hypot(p.x - clean[clean.length - 1].x, p.y - clean[clean.length - 1].y) > 1e-4) {
      clean.push(p);
    }
  }
  while (clean.length > 2 && Math.hypot(clean[0].x - clean[clean.length - 1].x, clean[0].y - clean[clean.length - 1].y) <= 1e-4) {
    clean.pop();
  }
  return clean;
}

interface FlatContour {
  pts: Vec2[];
  area: number; // absolute
  rep: Vec2;
}

function pointInPts(pt: Vec2, pts: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const yi = pts[i].y;
    const yj = pts[j].y;
    if (yi > pt.y !== yj > pt.y && pt.x < ((pts[j].x - pts[i].x) * (pt.y - yi)) / (yj - yi + 1e-12) + pts[i].x) {
      inside = !inside;
    }
  }
  return inside;
}

function repPoint(pts: Vec2[]): Vec2 {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  const c = { x: cx / pts.length, y: cy / pts.length };
  if (pointInPts(c, pts)) return c;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const mx = (p.x + q.x) / 2;
    const my = (p.y + q.y) / 2;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) continue;
    const a = { x: mx - (dy / len) * 0.05, y: my + (dx / len) * 0.05 };
    if (pointInPts(a, pts)) return a;
    const b = { x: mx + (dy / len) * 0.05, y: my - (dx / len) * 0.05 };
    if (pointInPts(b, pts)) return b;
  }
  return { x: pts[0].x, y: pts[0].y };
}

interface OrientedRing {
  pts: Vec2[]; // normalized: outer CW (signedArea > 0), hole CCW (signedArea < 0)
  isHole: boolean;
}

/**
 * Flatten all contours of a closed path adaptively and classify them into islands
 * (outer ring + holes) by even-odd nesting depth, matching pathToMultiPolygon.
 */
function buildOrientedIslands(path: VectorPath, tol: number): OrientedRing[][] {
  const contours: AnchorPoint[][] = [path.anchors];
  if (path.subpaths) {
    for (const sp of path.subpaths) if (sp.length >= 3) contours.push(sp);
  }
  const flats: FlatContour[] = [];
  for (const c of contours) {
    let pts = flattenClosedAdaptive(c, tol);
    if (pts.length < 3) continue;
    pts = removeCollinear(pts, Math.min(0.02, tol * 0.1));
    if (pts.length < 3) continue;
    const area = Math.abs(signedArea(pts));
    if (area < 1e-4) continue;
    flats.push({ pts, area, rep: repPoint(pts) });
  }
  if (flats.length === 0) return [];
  flats.sort((a, b) => b.area - a.area);
  const depth: number[] = new Array(flats.length).fill(0);
  const parent: number[] = new Array(flats.length).fill(-1);
  for (let i = 0; i < flats.length; i++) {
    // nearest (smallest) containing ancestor = last container in descending-area order
    for (let j = i - 1; j >= 0; j--) {
      if (pointInPts(flats[i].rep, flats[j].pts)) {
        depth[i] = depth[j] + 1;
        parent[i] = j;
        break;
      }
    }
  }
  const islands: OrientedRing[][] = [];
  const islandOf: number[] = new Array(flats.length).fill(-1);
  for (let i = 0; i < flats.length; i++) {
    const pts = flats[i].pts.slice();
    const sa = signedArea(pts);
    if (depth[i] % 2 === 0) {
      if (sa < 0) pts.reverse();
      islandOf[i] = islands.length;
      islands.push([{ pts, isHole: false }]);
    } else {
      if (sa > 0) pts.reverse();
      // hole belongs to its parent outer (parent depth even)
      let p = parent[i];
      while (p >= 0 && depth[p] % 2 !== 0) p = parent[p];
      const isl = p >= 0 ? islandOf[p] : -1;
      if (isl >= 0) islands[isl].push({ pts, isHole: true });
    }
  }
  return islands;
}

function islandsToMultiPolygon(islands: OrientedRing[][]): MultiPolygon {
  return islands.map((isl) => isl.map((r) => closeRing(r.pts)));
}

interface BandEdge {
  p0: Vec2;
  p1: Vec2;
  tx: number;
  ty: number;
  nx: number; // outward normal (points away from filled material)
  ny: number;
}

/**
 * Build the offset band pieces (edge quads + diverging-corner join caps) for one ring.
 * `side` = +1 grows the band on the outward side of the boundary, -1 on the inward side.
 */
function buildRingBand(
  ring: Vec2[],
  r: number,
  side: 1 | -1,
  join: StrokeJoin,
  miterLimit: number
): Polygon[] {
  const n = ring.length;
  const edges: BandEdge[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = ring[i];
    const p1 = ring[(i + 1) % n];
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-7) continue;
    edges.push({ p0, p1, tx: dx / len, ty: dy / len, nx: dy / len, ny: -dx / len });
  }
  const m = edges.length;
  if (m < 3) return [];
  const out: Polygon[] = [];
  const ml = Math.max(1, miterLimit);
  // Overlap slightly past the boundary into the opposite side so union/difference never leaves seams.
  const eps = Math.min(1e-3, r * 0.01);
  const sn = side * r; // signed offset distance along outward normal
  const ext = -side * eps; // signed extension toward the opposite side

  for (const e of edges) {
    const a0 = { x: e.p0.x + e.nx * ext, y: e.p0.y + e.ny * ext };
    const a1 = { x: e.p1.x + e.nx * ext, y: e.p1.y + e.ny * ext };
    const b1 = { x: e.p1.x + e.nx * sn, y: e.p1.y + e.ny * sn };
    const b0 = { x: e.p0.x + e.nx * sn, y: e.p0.y + e.ny * sn };
    out.push([closeRing([a0, a1, b1, b0])]);
  }

  for (let i = 0; i < m; i++) {
    const prev = edges[(i - 1 + m) % m];
    const cur = edges[i];
    const v = cur.p0;
    const cross = prev.tx * cur.ty - prev.ty * cur.tx;
    const dot = prev.tx * cur.tx + prev.ty * cur.ty;
    if (Math.abs(cross) < 1e-9 && dot > 0) continue;
    // Diverging (needs a join cap) when the turn direction matches the offset side.
    // cross > 0 is a CW turn; with side=+1 (outward) CW corners of a CW ring diverge.
    const diverging = cross * side > 0 || (Math.abs(cross) < 1e-9 && dot < 0);
    if (!diverging) continue;

    const A = { x: v.x + prev.nx * side * r, y: v.y + prev.ny * side * r };
    const B = { x: v.x + cur.nx * side * r, y: v.y + cur.ny * side * r };
    const base = { x: v.x - prev.nx * side * eps, y: v.y - prev.ny * side * eps };
    const cap: Vec2[] = [base, A];

    if (join === "round") {
      const sa = Math.atan2(A.y - v.y, A.x - v.x);
      const ea = Math.atan2(B.y - v.y, B.x - v.x);
      let sweep = ea - sa;
      if (cross > 0) {
        while (sweep <= 0) sweep += Math.PI * 2;
      } else {
        while (sweep >= 0) sweep -= Math.PI * 2;
      }
      // ~0.2px sagitta tolerance, bounded step count
      const maxStep = r > 0.2 ? 2 * Math.acos(Math.max(-1, 1 - 0.2 / r)) : Math.PI / 4;
      const steps = Math.max(2, Math.min(32, Math.ceil(Math.abs(sweep) / Math.max(maxStep, Math.PI / 32))));
      for (let s = 1; s < steps; s++) {
        const ang = sa + (sweep * s) / steps;
        cap.push({ x: v.x + Math.cos(ang) * r, y: v.y + Math.sin(ang) * r });
      }
    } else if (join === "miter") {
      const inter = intersectLines(
        { x: prev.p0.x + prev.nx * sn, y: prev.p0.y + prev.ny * sn },
        { x: prev.tx, y: prev.ty },
        { x: cur.p0.x + cur.nx * sn, y: cur.p0.y + cur.ny * sn },
        { x: cur.tx, y: cur.ty }
      );
      if (inter && Math.hypot(inter.x - v.x, inter.y - v.y) <= r * ml + 1e-6) {
        cap.push(inter);
      }
    }
    cap.push(B);
    if (cap.length >= 3 && Math.abs(signedArea(cap)) > 1e-9) {
      out.push([closeRing(cap)]);
    }
  }
  return out;
}

/** Remove tiny sliver rings / degenerate polygons from a clipping result. */
function cleanMultiPolygon(mp: MultiPolygon, minArea = 0.5): MultiPolygon {
  const out: MultiPolygon = [];
  for (const poly of mp) {
    if (poly.length === 0) continue;
    if (ringArea(poly[0]) < minArea) continue;
    const rings: Polygon = [poly[0]];
    for (let i = 1; i < poly.length; i++) {
      if (ringArea(poly[i]) >= minArea * 0.5) rings.push(poly[i]);
    }
    out.push(rings);
  }
  return out;
}

/**
 * Compute an outward (distancePx > 0) or inward (distancePx < 0) offset of a VectorPath.
 * Closed contours (including compound paths with holes / multiple islands) use an exact
 * Minkowski band: every boundary edge contributes an offset quad and every diverging corner
 * a join cap (miter / round / bevel). Unioning the bands with the original (outward) or
 * subtracting them (inward) yields a topologically clean result: holes shrink and vanish
 * cleanly, thin stems disappear instead of inverting, and no diagonal chords can appear.
 * Open paths are converted into a closed stroke outline of half-width |distancePx|.
 */
export function offsetVectorPath(
  path: VectorPath,
  distancePx: number,
  options: OffsetPathOptions
): VectorPath[] {
  try {
    if (path.kind === "text" || path.anchors.length < 2) return [];
    if (!Number.isFinite(distancePx)) return [];
    const absDist = Math.abs(distancePx);
    if (absDist < 0.05) {
      return [
        {
          ...path,
          id: uid("off"),
          name: `${path.name} (Offset)`,
          anchors: path.anchors.map((a) => ({
            ...a,
            id: uid("a"),
            inHandle: a.inHandle ? { ...a.inHandle } : null,
            outHandle: a.outHandle ? { ...a.outHandle } : null
          })),
          subpaths: path.subpaths?.map((sp) =>
            sp.map((a) => ({
              ...a,
              id: uid("a"),
              inHandle: a.inHandle ? { ...a.inHandle } : null,
              outHandle: a.outHandle ? { ...a.outHandle } : null
            }))
          )
        }
      ];
    }

    const hasCurves =
      options.join === "round" ||
      path.anchors.some((a) => a.inHandle !== null || a.outHandle !== null) ||
      Boolean(path.subpaths?.some((sp) => sp.some((a) => a.inHandle !== null || a.outHandle !== null)));

    let resultMp: MultiPolygon = [];

    if (!path.closed) {
      if (distancePx < 0) return [];
      const openPts = sampleOpenContour(path.anchors, 12);
      resultMp = offsetOpenPolyline(openPts, absDist, options.join, options.miterLimit);
    } else {
      const islands = buildOrientedIslands(path, 0.2);
      if (islands.length === 0) return [];
      const origMp = islandsToMultiPolygon(islands);
      const side: 1 | -1 = distancePx > 0 ? 1 : -1;
      const bands: Polygon[] = [];
      for (const isl of islands) {
        for (const ring of isl) {
          bands.push(...buildRingBand(ring.pts, absDist, side, options.join, options.miterLimit));
        }
      }
      const bandMp = bands.length > 0 ? unionTree(bands) : [];
      let res: MultiPolygon | null;
      const combine = (o: MultiPolygon, bm: MultiPolygon) =>
        side > 0 ? (bm.length > 0 ? safeUnion(o, bm) : o) : bm.length > 0 ? safeDifference(o, bm) : o;
      res = combine(origMp, bandMp);
      for (const grid of [1e-4, 1e-3, 1e-2]) {
        if (res !== null) break;
        res = combine(snapMp(origMp, grid), snapMp(bandMp, grid));
      }
      // Clipping failure on degenerate input yields no result rather than crashing.
      resultMp = cleanMultiPolygon(res ?? []);
    }

    const results: VectorPath[] = [];
    for (const poly of resultMp) {
      if (poly.length === 0 || ringArea(poly[0]) < 1.0) continue;
      const anchors = offsetRingToAnchors(poly[0], hasCurves);
      if (anchors.length < 3) continue;
      const subpaths =
        poly.length > 1
          ? poly
              .slice(1)
              .map((h) => offsetRingToAnchors(h, hasCurves))
              .filter((a) => a.length >= 3)
          : undefined;
      results.push({
        id: uid("off"),
        name: `${path.name} (Offset)`,
        kind: "path",
        anchors,
        subpaths: subpaths && subpaths.length > 0 ? subpaths : undefined,
        closed: true,
        style: { ...path.style },
        visible: true,
        locked: false
      });
    }

    return results;
  } catch {
    return [];
  }
}

export function offsetVectorPaths(
  paths: VectorPath[],
  distancePx: number,
  options: OffsetPathOptions
): VectorPath[] {
  const out: VectorPath[] = [];
  for (const p of paths) {
    if (!p.visible || p.locked || p.kind === "text") continue;
    try {
      out.push(...offsetVectorPath(p, distancePx, options));
    } catch {
      // Never crash caller on a single degenerate path
    }
  }
  return out;
}
