
p='src/core/shapeBuilder.ts'
s=open(p).read()

start=s.index('export function flattenContour(')
end=s.index('export function ringArea(')
s=s[:start]+r'''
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

'''+s[end:]

s=s.replace('export function pathToMultiPolygon(path: VectorPath, stepsPerCurve = 24): MultiPolygon {','export function pathToMultiPolygon(path: VectorPath, stepsPerCurve?: number): MultiPolygon {')
s=s.replace('  const SAMPLE_N = 16;','  const SAMPLE_N = 64;')
s=s.replace('''      const isCurve = a.outHandle !== null || b.inHandle !== null;''','''      const handleEps = 1e-7;
      const outCurved =
        a.outHandle !== null && Math.hypot(a.outHandle.x - p0.x, a.outHandle.y - p0.y) > handleEps;
      const inCurved =
        b.inHandle !== null && Math.hypot(b.inHandle.x - p3.x, b.inHandle.y - p3.y) > handleEps;
      const isCurve = outCurved || inCurved;''')
open(p,'w').write(s)
print("ok")
