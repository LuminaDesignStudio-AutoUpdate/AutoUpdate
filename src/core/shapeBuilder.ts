import polygonClipping, { type MultiPolygon, type Polygon, type Ring } from "polygon-clipping";
import type { AnchorPoint, Rect, ShapeStyle, Vec2, VectorPath } from "../types/document";
import { evalCubic, uid } from "./math";

export interface ShapeBuilderRegion {
  id: string;
  /** Outer ring + optional hole rings in artboard px. */
  polygon: Polygon;
  bounds: Rect;
  sourceIds: string[];
  style: ShapeStyle;
}

/** A source cubic Bezier segment extracted from an input VectorPath for curve-preserving reconstruction. */
export interface SourceCubicSegment {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
  isCurve: boolean;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Pre-sampled points along t in [0, 1] for fast initial parameter lookup. */
  samples: Vec2[];
}


/** Target maximum deviation (px) between a flattened chord and its true cubic curve. */
const FLATTEN_TOLERANCE = 0.02;
const FLATTEN_MAX_DEPTH = 10;

function distPointToLine(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

/** Upper bound on how far cubic (p0,p1,p2,p3) deviates from its chord p0->p3. */
function cubicFlatness(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2): number {
  return Math.max(distPointToLine(p1, p0, p3), distPointToLine(p2, p0, p3));
}

/**
 * Recursively bisect a cubic until every chord stays within tol of the true curve.
 * Appends interior points plus the end point p3 (not the start point p0).
 */
function flattenCubicAdaptive(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  tol: number,
  depth: number,
  out: [number, number][]
): void {
  if (depth >= FLATTEN_MAX_DEPTH || cubicFlatness(p0, p1, p2, p3) <= tol) {
    out.push([p3.x, p3.y]);
    return;
  }
  const { left, right } = splitCubicAt(p0, p1, p2, p3, 0.5);
  flattenCubicAdaptive(left[0], left[1], left[2], left[3], tol, depth + 1, out);
  flattenCubicAdaptive(right[0], right[1], right[2], right[3], tol, depth + 1, out);
}

/**
 * Flatten a contour into a polygon ring. Curves are subdivided adaptively (flatness-based)
 * so the polygon stays within a tiny fraction of a pixel of the true Bezier curve at any size.
 * When stepsPerCurve is passed explicitly, the legacy uniform sampling is used instead.
 */
export function flattenContour(anchors: AnchorPoint[], closed: boolean, stepsPerCurve?: number): Ring {
  const n = anchors.length;
  if (n < 2) return [];
  const segCount = closed ? n : n - 1;
  const pts: [number, number][] = [];

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % n];
    const p0 = { x: a.x, y: a.y };
    const p3 = { x: b.x, y: b.y };
    const hasCurve = a.outHandle !== null || b.inHandle !== null;
    pts.push([p0.x, p0.y]);
    if (hasCurve) {
      const p1 = a.outHandle ?? p0;
      const p2 = b.inHandle ?? p3;
      if (stepsPerCurve !== undefined) {
        for (let s = 1; s < stepsPerCurve; s++) {
          const pt = evalCubic(p0, p1, p2, p3, s / stepsPerCurve);
          pts.push([pt.x, pt.y]);
        }
        pts.push([p3.x, p3.y]);
      } else {
        flattenCubicAdaptive(p0, p1, p2, p3, FLATTEN_TOLERANCE, 0, pts);
      }
      pts.pop();
    }
  }
  if (!closed) {
    const last = anchors[n - 1];
    pts.push([last.x, last.y]);
  } else if (pts.length > 0) {
    pts.push([pts[0][0], pts[0][1]]);
  }
  return pts;
}

export function ringArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

export function polygonBounds(poly: Polygon): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of poly) {
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function pointInRing(pt: Vec2, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(pt: Vec2, poly: Polygon): boolean {
  if (poly.length === 0) return false;
  if (!pointInRing(pt, poly[0])) return false;
  // Must not lie inside any hole ring
  for (let i = 1; i < poly.length; i++) {
    if (pointInRing(pt, poly[i])) return false;
  }
  return true;
}

/** Pick a representative test point for a closed ring (strictly inside if possible, else first vertex). */
function ringRepresentativePoint(ring: Ring): Vec2 {
  const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.length - 1
    : ring.length;
  if (n === 0) return { x: 0, y: 0 };
  // Try centroid first
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += ring[i][0];
    cy += ring[i][1];
  }
  const centroid = { x: cx / n, y: cy / n };
  if (pointInRing(centroid, ring)) return centroid;
  // Try midpoint of a vertex chord or slight inward offset from an edge
  for (let i = 0; i < n; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % n];
    const mx = (p[0] + q[0]) * 0.5;
    const my = (p[1] + q[1]) * 0.5;
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const nx = (-dy / len) * 0.05;
    const ny = (dx / len) * 0.05;
    if (pointInRing({ x: mx + nx, y: my + ny }, ring)) return { x: mx + nx, y: my + ny };
    if (pointInRing({ x: mx - nx, y: my - ny }, ring)) return { x: mx - nx, y: my - ny };
  }
  return { x: ring[0][0], y: ring[0][1] };
}

/**
 * Convert a VectorPath (including reversed-order font counters, multi-island glyphs like i/j/:,
 * and nested rings) into a valid MultiPolygon using true even-odd nesting parity.
 */
export function pathToMultiPolygon(path: VectorPath, stepsPerCurve?: number): MultiPolygon {
  if (!path.closed || path.anchors.length < 3) return [];

  const rawContours: AnchorPoint[][] = [path.anchors];
  if (path.subpaths) {
    for (const sp of path.subpaths) {
      if (sp.length >= 3) rawContours.push(sp);
    }
  }

  interface RingInfo {
    ring: Ring;
    area: number;
    rep: Vec2;
    depth: number;
    parentIdx: number;
  }

  const infos: RingInfo[] = [];
  for (const contour of rawContours) {
    const ring = flattenContour(contour, true, stepsPerCurve);
    if (ring.length < 4) continue;
    const area = ringArea(ring);
    if (area < 1e-4) continue;
    infos.push({
      ring,
      area,
      rep: ringRepresentativePoint(ring),
      depth: 0,
      parentIdx: -1
    });
  }

  if (infos.length === 0) return [];
  if (infos.length === 1) return [[infos[0].ring]];

  // Sort descending by area so every containing ring has a smaller index than any ring it contains.
  infos.sort((a, b) => b.area - a.area);

  for (let i = 0; i < infos.length; i++) {
    let depth = 0;
    let parentIdx = -1;
    for (let j = 0; j < i; j++) {
      if (infos[j].area <= infos[i].area) continue;
      if (pointInRing(infos[i].rep, infos[j].ring)) {
        depth++;
        // Because infos is sorted largest-to-smallest, the last containing ring j is the tightest parent.
        parentIdx = j;
      }
    }
    infos[i].depth = depth;
    infos[i].parentIdx = parentIdx;
  }

  // Even depth (0, 2, 4, ...) => outer shell; odd depth (1, 3, 5, ...) => hole of its immediate parent outer shell.
  const outerMap = new Map<number, Polygon>();
  for (let i = 0; i < infos.length; i++) {
    if (infos[i].depth % 2 === 0) {
      outerMap.set(i, [infos[i].ring]);
    }
  }
  for (let i = 0; i < infos.length; i++) {
    if (infos[i].depth % 2 === 1 && infos[i].parentIdx >= 0) {
      const poly = outerMap.get(infos[i].parentIdx);
      if (poly) poly.push(infos[i].ring);
    }
  }

  return Array.from(outerMap.values());
}

// ---------------------------------------------------------------------------
// Curve-preserving cubic Bezier reconstruction (de Casteljau subdivision)
// ---------------------------------------------------------------------------

/** Exact de Casteljau subdivision of cubic (p0,p1,p2,p3) at parameter t in [0,1]. */
function splitCubicAt(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number
): { left: [Vec2, Vec2, Vec2, Vec2]; right: [Vec2, Vec2, Vec2, Vec2] } {
  const lerp = (a: Vec2, b: Vec2, u: number): Vec2 => ({
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u
  });
  const q0 = lerp(p0, p1, t);
  const q1 = lerp(p1, p2, t);
  const q2 = lerp(p2, p3, t);
  const r0 = lerp(q0, q1, t);
  const r1 = lerp(q1, q2, t);
  const s = lerp(r0, r1, t);
  return {
    left: [p0, q0, r0, s],
    right: [s, r1, q2, p3]
  };
}

/** Extract exact sub-cubic over parameter range [t0, t1] (supports t0 > t1 for reversed traversal). */
export function subdivideCubicRange(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t0: number,
  t1: number
): [Vec2, Vec2, Vec2, Vec2] {
  const reversed = t1 < t0;
  const a = Math.max(0, Math.min(1, reversed ? t1 : t0));
  const b = Math.max(0, Math.min(1, reversed ? t0 : t1));

  let seg: [Vec2, Vec2, Vec2, Vec2] = [p0, p1, p2, p3];
  if (a > 1e-6) {
    seg = splitCubicAt(seg[0], seg[1], seg[2], seg[3], a).right;
  }
  const span = 1 - a;
  if (b < 1 - 1e-6 && span > 1e-6) {
    const localT = Math.max(0, Math.min(1, (b - a) / span));
    seg = splitCubicAt(seg[0], seg[1], seg[2], seg[3], localT).left;
  }

  if (reversed) {
    return [seg[3], seg[2], seg[1], seg[0]];
  }
  return seg;
}

function evalCubicDeriv(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const mt = 1 - t;
  return {
    x: 3 * mt * mt * (p1.x - p0.x) + 6 * mt * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
    y: 3 * mt * mt * (p1.y - p0.y) + 6 * mt * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y)
  };
}

/** Extract all cubic segments (curved and straight) from a set of source VectorPaths. */
export function extractSourceSegments(paths: VectorPath[]): SourceCubicSegment[] {
  const segs: SourceCubicSegment[] = [];
  const SAMPLE_N = 64;

  const pushContour = (anchors: AnchorPoint[], closed: boolean) => {
    const n = anchors.length;
    if (n < 2) return;
    const count = closed ? n : n - 1;
    for (let i = 0; i < count; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % n];
      const p0 = { x: a.x, y: a.y };
      const p3 = { x: b.x, y: b.y };
      const handleEps = 1e-7;
      const outCurved =
        a.outHandle !== null && Math.hypot(a.outHandle.x - p0.x, a.outHandle.y - p0.y) > handleEps;
      const inCurved =
        b.inHandle !== null && Math.hypot(b.inHandle.x - p3.x, b.inHandle.y - p3.y) > handleEps;
      const isCurve = outCurved || inCurved;
      const p1 = a.outHandle ?? p0;
      const p2 = b.inHandle ?? p3;
      const samples: Vec2[] = [];
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let s = 0; s <= SAMPLE_N; s++) {
        const pt = isCurve
          ? evalCubic(p0, p1, p2, p3, s / SAMPLE_N)
          : { x: p0.x + (p3.x - p0.x) * (s / SAMPLE_N), y: p0.y + (p3.y - p0.y) * (s / SAMPLE_N) };
        samples.push(pt);
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
      segs.push({ p0, p1, p2, p3, isCurve, minX, minY, maxX, maxY, samples });
    }
  };

  for (const p of paths) {
    pushContour(p.anchors, p.closed);
    if (p.subpaths) {
      for (const sp of p.subpaths) {
        pushContour(sp, true);
      }
    }
  }
  return segs;
}

function distSqToCubic(pt: Vec2, seg: SourceCubicSegment, t: number): number {
  const q = evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, t);
  const dx = q.x - pt.x;
  const dy = q.y - pt.y;
  return dx * dx + dy * dy;
}

/** Find closest parameter t in [0, 1] and squared distance from pt to a SourceCubicSegment. */
function closestTOnSegment(pt: Vec2, seg: SourceCubicSegment): { t: number; distSq: number } {
  const n = seg.samples.length - 1;
  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i <= n; i++) {
    const dx = seg.samples[i].x - pt.x;
    const dy = seg.samples[i].y - pt.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestIdx = i;
    }
  }

  // Golden-section search inside the bracket around the best coarse sample (robust on long curves)
  let lo = Math.max(0, (bestIdx - 1) / n);
  let hi = Math.min(1, (bestIdx + 1) / n);
  const gr = (Math.sqrt(5) - 1) / 2;
  let c = hi - gr * (hi - lo);
  let d = lo + gr * (hi - lo);
  let fc = distSqToCubic(pt, seg, c);
  let fd = distSqToCubic(pt, seg, d);
  for (let iter = 0; iter < 40 && hi - lo > 1e-12; iter++) {
    if (fc < fd) {
      hi = d;
      d = c;
      fd = fc;
      c = hi - gr * (hi - lo);
      fc = distSqToCubic(pt, seg, c);
    } else {
      lo = c;
      c = d;
      fc = fd;
      d = lo + gr * (hi - lo);
      fd = distSqToCubic(pt, seg, d);
    }
  }
  let t = (lo + hi) * 0.5;

  // Newton / Gauss-Newton polish
  for (let iter = 0; iter < 6; iter++) {
    const q = evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, t);
    const dv = evalCubicDeriv(seg.p0, seg.p1, seg.p2, seg.p3, t);
    const rx = q.x - pt.x;
    const ry = q.y - pt.y;
    const denom = dv.x * dv.x + dv.y * dv.y;
    if (denom < 1e-12) break;
    const step = (rx * dv.x + ry * dv.y) / denom;
    const nt = Math.max(0, Math.min(1, t - step));
    const done = Math.abs(nt - t) < 1e-13;
    t = nt;
    if (done) break;
  }

  let best = distSqToCubic(pt, seg, t);
  // Guard: never return worse than the coarse sample or the endpoints
  for (const cand of [bestIdx / n, 0, 1]) {
    const dc = distSqToCubic(pt, seg, cand);
    if (dc < best) {
      best = dc;
      t = cand;
    }
  }
  return { t, distSq: best };
}

interface EdgeCurveMatch {
  segIdx: number;
  tStart: number;
  tEnd: number;
}

/**
 * Match a clipped polygon edge a->b against the curved source cubic segments.
 * Tolerances derive from the flattening error (chords deviate from the true curve by at most
 * ~FLATTEN_TOLERANCE, and clipping intersection vertices by a small multiple of that), with a
 * small floor for numerical jitter. Because the flattening is adaptive, the same absolute
 * tolerances work for tiny icons and multi-thousand-pixel print artwork. Interior samples of the
 * edge and of the curve piece are both checked so straight edges lying near (but not on) a curve,
 * or curve pieces that double back, are never falsely matched.
 */
function matchEdgeToCurvedSource(
  a: Vec2,
  b: Vec2,
  sourceSegs: SourceCubicSegment[]
): EdgeCurveMatch | null {
  const chordLen = Math.hypot(b.x - a.x, b.y - a.y);
  if (chordLen < 1e-9) return null;
  const endTol = Math.max(0.12, FLATTEN_TOLERANCE * 8);
  const midTol = Math.max(0.1, FLATTEN_TOLERANCE * 6);
  const endTolSq = endTol * endTol;
  const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
  const pad = endTol + midTol;
  const eMinX = Math.min(a.x, b.x) - pad;
  const eMinY = Math.min(a.y, b.y) - pad;
  const eMaxX = Math.max(a.x, b.x) + pad;
  const eMaxY = Math.max(a.y, b.y) + pad;

  let best: EdgeCurveMatch | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < sourceSegs.length; i++) {
    const seg = sourceSegs[i];
    if (!seg.isCurve) continue;
    if (seg.maxX < eMinX || seg.minX > eMaxX || seg.maxY < eMinY || seg.minY > eMaxY) continue;

    const mA = closestTOnSegment(a, seg);
    if (mA.distSq > endTolSq) continue;
    const mB = closestTOnSegment(b, seg);
    if (mB.distSq > endTolSq) continue;
    if (Math.abs(mB.t - mA.t) < 1e-7) continue;

    // Interior samples of the edge must lie on the curve piece between tStart and tEnd.
    let maxDev = 0;
    for (const u of [0.25, 0.5, 0.75]) {
      const e = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
      const tt = mA.t + (mB.t - mA.t) * u;
      // Distance from edge sample to the curve: use closest point (robust to parameterization)
      const c = closestTOnSegment(e, seg);
      const tLo = Math.min(mA.t, mB.t) - 1e-6;
      const tHi = Math.max(mA.t, mB.t) + 1e-6;
      let dEdge: number;
      if (c.t >= tLo && c.t <= tHi) {
        dEdge = Math.sqrt(c.distSq);
      } else {
        const q = evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, tt);
        dEdge = Math.hypot(q.x - e.x, q.y - e.y);
      }
      if (dEdge > maxDev) maxDev = dEdge;
    }
    if (maxDev > midTol) continue;

    // The curve piece between tStart and tEnd must stay close to the chord (reject detours/loops)
    let maxCurveDev = 0;
    for (let k = 1; k < 8; k++) {
      const q = evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, mA.t + ((mB.t - mA.t) * k) / 8);
      maxCurveDev = Math.max(maxCurveDev, distPointToLine(q, a, b));
    }
    if (maxCurveDev > midTol) continue;

    const midEval = evalCubic(seg.p0, seg.p1, seg.p2, seg.p3, (mA.t + mB.t) * 0.5);
    const score =
      mA.distSq + mB.distSq + (midEval.x - mid.x) ** 2 + (midEval.y - mid.y) ** 2 + maxDev * maxDev;
    if (score < bestScore) {
      bestScore = score;
      best = { segIdx: i, tStart: mA.t, tEnd: mB.t };
    }
  }

  return best;
}

/** Deduplicate consecutive vertices closer than eps. */
function cleanRingVertices(ring: Ring, eps = 1e-3): Vec2[] {
  const raw =
    ring.length > 1 &&
    Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < eps
      ? ring.slice(0, -1)
      : ring.slice();
  const pts: Vec2[] = [];
  for (const [x, y] of raw) {
    if (pts.length === 0 || Math.hypot(x - pts[pts.length - 1].x, y - pts[pts.length - 1].y) >= eps) {
      pts.push({ x, y });
    }
  }
  if (pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < eps) {
    pts.pop();
  }
  return pts;
}

/** Simplify nearly-collinear vertices on a straight polyline run. */
function simplifyStraightChain(pts: Vec2[], eps = 0.15): Vec2[] {
  if (pts.length <= 2) return pts;
  const kept: Vec2[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = kept[kept.length - 1];
    const cur = pts[i];
    const next = pts[i + 1];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const distPerp = Math.abs((cur.x - prev.x) * dy - (cur.y - prev.y) * dx) / len;
    if (distPerp > eps) {
      kept.push(cur);
    }
  }
  kept.push(pts[pts.length - 1]);
  return kept;
}

interface BuiltSegment {
  p0: Vec2;
  p1: Vec2 | null;
  p2: Vec2 | null;
  p3: Vec2;
}

function classifySmoothness(anchor: AnchorPoint): AnchorPoint {
  if (!anchor.inHandle || !anchor.outHandle) {
    return { ...anchor, mode: "corner" };
  }
  const ix = anchor.inHandle.x - anchor.x;
  const iy = anchor.inHandle.y - anchor.y;
  const ox = anchor.outHandle.x - anchor.x;
  const oy = anchor.outHandle.y - anchor.y;
  const ilen = Math.hypot(ix, iy);
  const olen = Math.hypot(ox, oy);
  if (ilen < 1e-4 || olen < 1e-4) {
    return { ...anchor, mode: "corner" };
  }
  const dot = (ix * ox + iy * oy) / (ilen * olen);
  // Opposite directions => dot close to -1
  return { ...anchor, mode: dot < -0.992 ? "smooth" : "corner" };
}

/**
 * Reconstruct a clipped closed polygon Ring into minimal AnchorPoints,
 * preserving original cubic Bezier curves via exact de Casteljau subdivision.
 */
export function ringToCurvePreservingAnchors(
  ring: Ring,
  sourceSegs: SourceCubicSegment[]
): AnchorPoint[] {
  const pts = cleanRingVertices(ring, 1e-3);
  const n = pts.length;
  if (n < 3) {
    return pts.map((p) => ({
      id: uid("a"),
      x: p.x,
      y: p.y,
      inHandle: null,
      outHandle: null,
      mode: "corner"
    }));
  }

  // If there are no curved source segments at all, do fast collinear simplification
  const hasCurvedSource = sourceSegs.some((s) => s.isCurve);
  if (!hasCurvedSource) {
    return simplifyClosedStraightRing(pts);
  }

  // Match each ring edge (i -> (i+1)%n) against curved source segments
  const matches: (EdgeCurveMatch | null)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    matches[i] = matchEdgeToCurvedSource(pts[i], pts[(i + 1) % n], sourceSegs);
  }

  // Find a rotation start index where a run begins (so a curved run doesn't wrap awkwardly around 0)
  let startEdge = 0;
  for (let i = 0; i < n; i++) {
    const prev = matches[(i - 1 + n) % n];
    const cur = matches[i];
    if (
      (prev === null && cur !== null) ||
      (prev !== null && cur === null) ||
      (prev !== null && cur !== null && prev.segIdx !== cur.segIdx)
    ) {
      startEdge = i;
      break;
    }
  }

  const built: BuiltSegment[] = [];
  let offset = 0;
  while (offset < n) {
    const idx = (startEdge + offset) % n;
    const m = matches[idx];

    if (m === null) {
      // Collect consecutive unmatched (straight) edges
      const chain: Vec2[] = [pts[idx]];
      while (offset < n && matches[(startEdge + offset) % n] === null) {
        const curIdx = (startEdge + offset) % n;
        chain.push(pts[(curIdx + 1) % n]);
        offset++;
      }
      const simplified = simplifyStraightChain(chain, 0.15);
      for (let k = 0; k < simplified.length - 1; k++) {
        built.push({ p0: simplified[k], p1: null, p2: null, p3: simplified[k + 1] });
      }
    } else {
      // Collect consecutive edges matching the same source cubic segment monotonically
      const segIdx = m.segIdx;
      const dir = m.tEnd >= m.tStart ? 1 : -1;
      const runStartPt = pts[idx];
      let runEndPt = pts[(idx + 1) % n];
      const tStart = m.tStart;
      let tEnd = m.tEnd;
      offset++;

      while (offset < n) {
        const nextIdx = (startEdge + offset) % n;
        const nm = matches[nextIdx];
        if (!nm || nm.segIdx !== segIdx) break;
        const nextDir = nm.tEnd >= nm.tStart ? 1 : -1;
        if (nextDir !== dir) break;
        // Ensure continuity along parameter t
        if (Math.abs(nm.tStart - tEnd) > 0.12) break;
        tEnd = nm.tEnd;
        runEndPt = pts[(nextIdx + 1) % n];
        offset++;
      }

      const src = sourceSegs[segIdx];
      const [q0, q1, q2, q3] = subdivideCubicRange(src.p0, src.p1, src.p2, src.p3, tStart, tEnd);
      // Snap endpoints to the exact clipped ring vertices and shift handles accordingly
      const d0x = runStartPt.x - q0.x;
      const d0y = runStartPt.y - q0.y;
      const d3x = runEndPt.x - q3.x;
      const d3y = runEndPt.y - q3.y;
      built.push({
        p0: runStartPt,
        p1: { x: q1.x + d0x, y: q1.y + d0y },
        p2: { x: q2.x + d3x, y: q2.y + d3y },
        p3: runEndPt
      });
    }
  }

  if (built.length === 0) return simplifyClosedStraightRing(pts);

  // Convert closed loop of BuiltSegments into AnchorPoint[]
  const anchors: AnchorPoint[] = built.map((seg, i) => {
    const prev = built[(i - 1 + built.length) % built.length];
    return classifySmoothness({
      id: uid("a"),
      x: seg.p0.x,
      y: seg.p0.y,
      inHandle: prev.p2,
      outHandle: seg.p1,
      mode: "corner"
    });
  });

  return anchors;
}

function simplifyClosedStraightRing(pts: Vec2[], eps = 0.2): AnchorPoint[] {
  if (pts.length <= 3) {
    return pts.map((p) => ({
      id: uid("a"),
      x: p.x,
      y: p.y,
      inHandle: null,
      outHandle: null,
      mode: "corner"
    }));
  }
  const kept: Vec2[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const distPerp = Math.abs((cur.x - prev.x) * dy - (cur.y - prev.y) * dx) / len;
    if (distPerp > eps) kept.push(cur);
  }
  const finalPts = kept.length >= 3 ? kept : pts;
  return finalPts.map((p) => ({
    id: uid("a"),
    x: p.x,
    y: p.y,
    inHandle: null,
    outHandle: null,
    mode: "corner"
  }));
}

/** Reconstruct a Polygon (outer ring + optional hole rings) into a curve-preserving VectorPath. */
export function reconstructPolygonToPath(
  poly: Polygon,
  style: ShapeStyle,
  name: string,
  sourceSegs: SourceCubicSegment[]
): VectorPath {
  const anchors = ringToCurvePreservingAnchors(poly[0], sourceSegs);
  const subpaths =
    poly.length > 1
      ? poly
          .slice(1)
          .map((hole) => ringToCurvePreservingAnchors(hole, sourceSegs))
          .filter((a) => a.length >= 3)
      : undefined;
  return {
    id: uid("sb"),
    name,
    kind: "path",
    anchors,
    subpaths: subpaths && subpaths.length > 0 ? subpaths : undefined,
    closed: true,
    style: { ...style },
    visible: true,
    locked: false
  };
}

/**
 * Compute the exact planar arrangement of closed regions formed by overlapping VectorPaths.
 * Every distinct overlap / non-overlap cell is returned as an addressable ShapeBuilderRegion.
 */
export function computeShapeBuilderRegions(paths: VectorPath[]): ShapeBuilderRegion[] {
  const closedPaths = paths.filter(
    (p) => p.visible && !p.locked && p.closed && p.kind !== "text" && p.anchors.length >= 3
  );
  if (closedPaths.length === 0) return [];

  const styleById = new Map<string, ShapeStyle>();
  for (const p of closedPaths) styleById.set(p.id, p.style);

  interface Cell {
    mp: MultiPolygon;
    sourceIds: string[];
  }

  let cells: Cell[] = [];

  for (const p of closedPaths) {
    const mp = pathToMultiPolygon(p);
    if (mp.length === 0) continue;

    const nextCells: Cell[] = [];
    let remainder: MultiPolygon = mp;

    for (const cell of cells) {
      const inter = polygonClipping.intersection(cell.mp, mp);
      if (inter.length > 0) {
        nextCells.push({ mp: inter, sourceIds: [...cell.sourceIds, p.id] });
        const diffCell = polygonClipping.difference(cell.mp, mp);
        if (diffCell.length > 0) {
          nextCells.push({ mp: diffCell, sourceIds: cell.sourceIds });
        }
        if (remainder.length > 0) {
          remainder = polygonClipping.difference(remainder, cell.mp);
        }
      } else {
        nextCells.push(cell);
      }
    }

    if (remainder.length > 0) {
      nextCells.push({ mp: remainder, sourceIds: [p.id] });
    }

    cells = nextCells;
  }

  // Flatten MultiPolygons into individual connected Polygon regions, filtering slivers
  const regions: ShapeBuilderRegion[] = [];
  for (const cell of cells) {
    const topSourceId = cell.sourceIds[cell.sourceIds.length - 1];
    const style = styleById.get(topSourceId) ?? closedPaths[0].style;
    for (const poly of cell.mp) {
      if (poly.length === 0 || ringArea(poly[0]) < 1.5) continue;
      regions.push({
        id: uid("sbr"),
        polygon: poly,
        bounds: polygonBounds(poly),
        sourceIds: cell.sourceIds,
        style: { ...style }
      });
    }
  }

  return regions;
}

export function hitTestShapeBuilderRegion(
  pt: Vec2,
  regions: ShapeBuilderRegion[]
): ShapeBuilderRegion | null {
  for (let i = regions.length - 1; i >= 0; i--) {
    const r = regions[i];
    if (
      pt.x < r.bounds.x ||
      pt.x > r.bounds.x + r.bounds.width ||
      pt.y < r.bounds.y ||
      pt.y > r.bounds.y + r.bounds.height
    ) {
      continue;
    }
    if (pointInPolygon(pt, r.polygon)) return r;
  }
  return null;
}

export type ShapeBuilderMode = "merge" | "erase" | "split";

/**
 * Commit a Shape Builder merge, erase, or split operation cleanly.
 * Replaces the participating source paths with curve-preserving VectorPaths.
 */
export function applyShapeBuilderOperation(
  allPaths: VectorPath[],
  targetPathIds: Set<string>,
  regions: ShapeBuilderRegion[],
  touchedRegionIds: string[],
  mode: ShapeBuilderMode
): { paths: VectorPath[]; createdIds: string[] } {
  const touchedSet = new Set(touchedRegionIds);
  if (touchedSet.size === 0) {
    return { paths: allPaths, createdIds: [] };
  }

  const targetPaths = allPaths.filter((p) => targetPathIds.has(p.id));
  const sourceSegs = extractSourceSegments(targetPaths);

  const touchedRegions = regions.filter((r) => touchedSet.has(r.id));
  const untouchedRegions = regions.filter((r) => !touchedSet.has(r.id));
  const newPaths: VectorPath[] = [];
  const createdIds: string[] = [];

  if (mode === "merge") {
    const polys = touchedRegions.map((r) => [r.polygon] as MultiPolygon);
    const merged: MultiPolygon =
      polys.length === 1 ? polys[0] : polygonClipping.union(polys[0], ...polys.slice(1));
    const style = touchedRegions[0]?.style ?? {
      fill: "#a855f7",
      stroke: "#0f172a",
      strokeWidth: 2,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    };
    for (const poly of merged) {
      if (poly.length === 0 || ringArea(poly[0]) < 1.5) continue;
      const vp = reconstructPolygonToPath(poly, style, "Merged Shape", sourceSegs);
      newPaths.push(vp);
      createdIds.push(vp.id);
    }
  } else if (mode === "split") {
    for (const r of touchedRegions) {
      const vp = reconstructPolygonToPath(r.polygon, r.style, "Split Region", sourceSegs);
      newPaths.push(vp);
      createdIds.push(vp.id);
    }
  }
  // In "erase" mode, touchedRegions are simply omitted!

  // Keep all untouched regions as clean, non-overlapping shapes
  for (const r of untouchedRegions) {
    const vp = reconstructPolygonToPath(r.polygon, r.style, "Shape Region", sourceSegs);
    newPaths.push(vp);
  }

  // Insert newPaths where the highest-z target path sat
  let insertIdx = allPaths.length;
  const remaining: VectorPath[] = [];
  for (let i = 0; i < allPaths.length; i++) {
    if (targetPathIds.has(allPaths[i].id)) {
      insertIdx = remaining.length;
    } else {
      remaining.push(allPaths[i]);
    }
  }

  const combined = [
    ...remaining.slice(0, insertIdx),
    ...newPaths,
    ...remaining.slice(insertIdx)
  ];

  return { paths: combined, createdIds };
}
