import type { AnchorPoint, Vec2 } from "../types/document";
import { dist, distToSegment, uid } from "./math";

/**
 * Ramer-Douglas-Peucker polyline simplification.
 * Reduces dense stylus/mouse samples while preserving shape within epsilon.
 */
export function simplifyRDP(points: Vec2[], epsilon: number): Vec2[] {
  if (points.length <= 2) return points.slice();
  if (epsilon <= 0) return points.slice();

  let maxDist = -1;
  let splitIndex = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = distToSegment(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      splitIndex = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyRDP(points.slice(0, splitIndex + 1), epsilon);
    const right = simplifyRDP(points.slice(splitIndex), epsilon);
    return left.slice(0, -1).concat(right);
  }

  return [first, last];
}

/** Remove consecutive near-duplicate points. */
export function deduplicatePoints(points: Vec2[], minDistance = 1.5): Vec2[] {
  if (points.length <= 1) return points.slice();
  const result: Vec2[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (dist(points[i], result[result.length - 1]) >= minDistance) {
      result.push(points[i]);
    }
  }
  const last = points[points.length - 1];
  if (dist(last, result[result.length - 1]) > 1e-4) {
    result.push(last);
  }
  return result;
}

/**
 * Detect sharp intentional corner indices using a local chord turning-angle test
 * so micro-jitter doesn't trigger false corners while real corners (> ~52 deg) stay crisp.
 */
function detectCornerIndices(points: Vec2[], closed: boolean): Set<number> {
  const corners = new Set<number>();
  const n = points.length;
  if (n < 5) return corners;
  const window = Math.min(3, Math.floor((n - 1) / 2));
  const cosThreshold = Math.cos((52 * Math.PI) / 180); // ~0.615

  for (let i = 0; i < n; i++) {
    if (!closed && (i < window || i >= n - window)) continue;
    const prev = points[(i - window + n) % n];
    const curr = points[i];
    const next = points[(i + window) % n];
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 6 || l2 < 6) continue;
    const cosAngle = (v1x * v2x + v1y * v2y) / (l1 * l2);
    // Turning angle > 52 deg => dot product < cos(52 deg)
    if (cosAngle < cosThreshold) {
      corners.add(i);
    }
  }
  return corners;
}

/**
 * Corner-preserving weighted moving-average stroke stabilization pass.
 * Filters mouse tremor and stylus micro-jitter before RDP simplification & Bezier fitting
 * while keeping endpoints and sharp intentional corners pinned.
 */
export function stabilizeStrokePoints(
  points: Vec2[],
  smoothing: number,
  closed = false
): Vec2[] {
  const s = Math.max(0, Math.min(10, smoothing));
  if (s <= 0.25 || points.length < 4) return points.slice();

  const corners = detectCornerIndices(points, closed);
  const passes = Math.max(1, Math.round(s * 0.8)); // 1..8 passes
  const alpha = Math.min(0.65, 0.2 + s * 0.045);
  let cur = points.map((p) => ({ x: p.x, y: p.y }));
  const n = cur.length;

  for (let pass = 0; pass < passes; pass++) {
    const next = cur.map((p) => ({ x: p.x, y: p.y }));
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      if (corners.has(i)) continue;
      const pPrev = cur[(i - 1 + n) % n];
      const pCurr = cur[i];
      const pNext = cur[(i + 1) % n];
      // Weighted 3-point Gaussian average [0.25, 0.5, 0.25] blended by alpha
      const avgX = 0.25 * pPrev.x + 0.5 * pCurr.x + 0.25 * pNext.x;
      const avgY = 0.25 * pPrev.y + 0.5 * pCurr.y + 0.25 * pNext.y;
      next[i] = {
        x: pCurr.x + (avgX - pCurr.x) * alpha,
        y: pCurr.y + (avgY - pCurr.y) * alpha
      };
    }
    cur = next;
  }
  return cur;
}

/**
 * Fit smooth cubic Bezier AnchorPoints through a raw freehand stroke.
 * Uses deduplication + corner-preserving stroke stabilization + RDP + Catmull-Rom cubic Bezier fitting.
 * smoothing: 0 (raw/tight) to 10 (very smooth). Default: 7.
 */
export function fitSmoothBezierAnchors(
  rawPoints: Vec2[],
  smoothing = 7,
  closeThreshold = 0
): { anchors: AnchorPoint[]; closed: boolean } {
  const s = Math.max(0, Math.min(10, smoothing));
  const minDist = 1.2 + s * 0.16;
  const deduped = deduplicatePoints(rawPoints, minDist);
  if (deduped.length === 0) return { anchors: [], closed: false };
  if (deduped.length === 1) {
    return {
      anchors: [
        {
          id: uid("pt"),
          x: deduped[0].x,
          y: deduped[0].y,
          inHandle: null,
          outHandle: null,
          mode: "corner"
        }
      ],
      closed: false
    };
  }

  const closed =
    closeThreshold > 0 &&
    deduped.length >= 4 &&
    dist(deduped[0], deduped[deduped.length - 1]) <= closeThreshold;

  const workPts = closed ? deduped.slice(0, -1) : deduped;
  const stabilized = stabilizeStrokePoints(workPts, s, closed);
  const corners = detectCornerIndices(stabilized, closed);

  // Map smoothing [0..10] -> epsilon [0.8..16.5] with a gentle smooth curve
  const epsilon = 0.8 + s * 1.45 + (s * s) * 0.012;
  const simplified = simplifyRDP(stabilized, epsilon);

  if (simplified.length <= 2) {
    return {
      anchors: simplified.map((p) => ({
        id: uid("pt"),
        x: p.x,
        y: p.y,
        inHandle: null,
        outHandle: null,
        mode: "corner"
      })),
      closed: false
    };
  }

  // Track which simplified vertices correspond to sharp corners so we don't round them off
  const cornerPts = Array.from(corners).map((idx) => stabilized[idx]);
  const isSharpCorner = (p: Vec2): boolean =>
    cornerPts.some((cp) => Math.hypot(cp.x - p.x, cp.y - p.y) < 1e-3);

  // Centripetal Catmull-Rom tangents -> smooth cubic Bezier handles
  const tension = 0.24; // Balanced Illustrator-like smoothness without overshoot
  const n = simplified.length;
  const anchors: AnchorPoint[] = [];

  for (let i = 0; i < n; i++) {
    const curr = simplified[i];
    const prev = i > 0 ? simplified[i - 1] : closed ? simplified[n - 1] : curr;
    const next = i < n - 1 ? simplified[i + 1] : closed ? simplified[0] : curr;

    if (isSharpCorner(curr)) {
      anchors.push({
        id: uid("pt"),
        x: curr.x,
        y: curr.y,
        inHandle: null,
        outHandle: null,
        mode: "corner"
      });
      continue;
    }

    const dPrev = dist(curr, prev);
    const dNext = dist(curr, next);

    // Direction vector across prev -> next
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty);

    let inHandle: Vec2 | null = null;
    let outHandle: Vec2 | null = null;

    if (tLen > 1e-6) {
      const ux = tx / tLen;
      const uy = ty / tLen;

      if (i > 0 || closed) {
        const lenIn = dPrev * tension;
        inHandle = { x: curr.x - ux * lenIn, y: curr.y - uy * lenIn };
      }
      if (i < n - 1 || closed) {
        const lenOut = dNext * tension;
        outHandle = { x: curr.x + ux * lenOut, y: curr.y + uy * lenOut };
      }
    }

    anchors.push({
      id: uid("pt"),
      x: curr.x,
      y: curr.y,
      inHandle,
      outHandle,
      mode: inHandle && outHandle ? "smooth" : "corner"
    });
  }

  return { anchors, closed };
}
