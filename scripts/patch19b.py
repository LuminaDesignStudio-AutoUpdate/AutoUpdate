
p='src/core/shapeBuilder.ts'
s=open(p).read()

start=s.index('/** Find closest parameter t in [0, 1]')
end=s.index('interface EdgeCurveMatch {')
s=s[:start]+r'''function distSqToCubic(pt: Vec2, seg: SourceCubicSegment, t: number): number {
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

'''+s[end:]

start=s.index('function matchEdgeToCurvedSource(')
end=s.index('/** Deduplicate consecutive vertices')
s=s[:start]+r'''/**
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

'''+s[end:]
open(p,'w').write(s)
print('ok')
