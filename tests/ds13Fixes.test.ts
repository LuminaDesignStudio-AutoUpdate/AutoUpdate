import { describe, expect, it } from "vitest";
import { offsetVectorPath, offsetVectorPaths } from "../src/core/offsetPath";
import { createDefaultStyle } from "../src/core/shapes";
import { convertTextToOutlines, createTextPath } from "../src/core/textOutlines";
import { shouldEndInlineTextEdit } from "../src/core/inlineTextEdit";
import type { AnchorPoint, StrokeJoin, Vec2, VectorPath } from "../src/types/document";

const style = createDefaultStyle();
const joins: StrokeJoin[] = ["miter", "round", "bevel"];

function flatten(as: AnchorPoint[], steps = 16): Vec2[] {
  const pts: Vec2[] = [];
  const n = as.length;
  for (let i = 0; i < n; i++) {
    const a = as[i];
    const b = as[(i + 1) % n];
    pts.push({ x: a.x, y: a.y });
    if (a.outHandle || b.inHandle) {
      const c1 = a.outHandle ?? a;
      const c2 = b.inHandle ?? b;
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const u = 1 - t;
        pts.push({
          x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
          y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y
        });
      }
    }
  }
  return pts;
}

function ringsOf(p: VectorPath): Vec2[][] {
  return [flatten(p.anchors), ...(p.subpaths ?? []).map((s) => flatten(s))];
}

function segHit(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o = (p: Vec2, q: Vec2, r: Vec2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}

/** Count proper self-intersections within a ring and crossings between rings. */
function countIntersections(rings: Vec2[][]): number {
  let count = 0;
  for (let ri = 0; ri < rings.length; ri++) {
    const r = rings[ri];
    const n = r.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        if (segHit(r[i], r[(i + 1) % n], r[j], r[(j + 1) % n])) count++;
      }
    }
    for (let rj = ri + 1; rj < rings.length; rj++) {
      const s = rings[rj];
      for (let i = 0; i < n; i++) for (let j = 0; j < s.length; j++) {
        if (segHit(r[i], r[(i + 1) % n], s[j], s[(j + 1) % s.length])) count++;
      }
    }
  }
  return count;
}

function area(pts: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

function outlinedWord(content: string, fontFamily = "sans"): VectorPath[] {
  const t = createTextPath(40, 150, style, { content, fontSize: 120, fontFamily, fontWeight: 700 });
  return convertTextToOutlines(t);
}

function distToPolyline(p: Vec2, rings: Vec2[][]): number {
  let best = Infinity;
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length];
      const dx = b.x - a.x, dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      let t = l2 < 1e-12 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
    }
  }
  return best;
}

describe("DS-13 offset path robustness on outlined glyphs", () => {
  for (const font of ["sans", "serif", "mono"]) {
    it(`R glyph (${font}): outward/inward offsets keep clean counters with no self-intersections or diagonal chords`, () => {
      const [r] = outlinedWord("R", font);
      expect(r.subpaths?.length).toBe(1);
      const origRings = ringsOf(r);
      const origHoleArea = area(origRings[1]);
      for (const join of joins) {
        for (const d of [3, 6, 10]) {
          const out = offsetVectorPath(r, d, { join, miterLimit: 4 });
          expect(out.length).toBe(1);
          const rings = ringsOf(out[0]);
          expect(countIntersections(rings)).toBe(0);
          // Every boundary point of the result lies at ~|d| (or further, at concave joins) from the original boundary
          for (const ring of rings) {
            for (const p of ring) {
              expect(distToPolyline(p, origRings)).toBeGreaterThan(d - 0.6);
            }
          }
          if (out[0].subpaths && out[0].subpaths.length > 0) {
            expect(area(flatten(out[0].subpaths[0]))).toBeLessThan(origHoleArea);
          }
        }
        for (const d of [-2, -4]) {
          const out = offsetVectorPath(r, d, { join, miterLimit: 4 });
          expect(out.length).toBeGreaterThan(0);
          for (const o of out) expect(countIntersections(ringsOf(o))).toBe(0);
        }
      }
    });
  }

  it("R counter disappears cleanly at large outward offsets", () => {
    const [r] = outlinedWord("R", "sans");
    for (const join of joins) {
      const out = offsetVectorPath(r, 30, { join, miterLimit: 4 });
      expect(out.length).toBe(1);
      expect(out[0].subpaths?.length ?? 0).toBe(0);
      expect(countIntersections(ringsOf(out[0]))).toBe(0);
    }
  });

  it("outlined DRAFTLINE (all glyphs, +/- offsets, all joins) is fast and yields valid non-self-intersecting rings", () => {
    let total = 0;
    for (const font of ["sans", "serif", "mono"]) {
      const outlined = outlinedWord("DRAFTLINE", font);
      expect(outlined.length).toBe(9);
      for (const join of joins) {
        for (const d of [4, 8, 14, -3]) {
          const t0 = performance.now();
          const out = offsetVectorPaths(outlined, d, { join, miterLimit: 4 });
          total += performance.now() - t0;
          expect(out.length).toBeGreaterThanOrEqual(9);
          for (const o of out) {
            expect(countIntersections(ringsOf(o))).toBe(0);
            for (const a of [...o.anchors, ...(o.subpaths ?? []).flat()]) {
              expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
            }
          }
        }
      }
    }
    expect(total).toBeLessThan(3000);
  });

});

describe("DS-13 inline text edit cleanup guard", () => {
  const text = { id: "t1", kind: "text" as const, visible: true, locked: false };
  const other = { id: "p2", kind: "path" as const, visible: true, locked: false };
  const base = { editingTextId: "t1", selectedPathIds: new Set(["t1"]), paths: [text, other], toolChanged: false };

  it("keeps editing while the edited text stays selected and no tool change happens", () => {
    expect(shouldEndInlineTextEdit(base)).toBe(false);
    expect(shouldEndInlineTextEdit({ ...base, editingTextId: null })).toBe(false);
  });
  it("ends editing when the text is deselected or another object is selected", () => {
    expect(shouldEndInlineTextEdit({ ...base, selectedPathIds: new Set() })).toBe(true);
    expect(shouldEndInlineTextEdit({ ...base, selectedPathIds: new Set(["p2"]) })).toBe(true);
  });
  it("ends editing when the tool changes", () => {
    expect(shouldEndInlineTextEdit({ ...base, toolChanged: true })).toBe(true);
  });
  it("ends editing when the text is deleted, converted to outlines, hidden or locked", () => {
    expect(shouldEndInlineTextEdit({ ...base, paths: [other] })).toBe(true);
    expect(shouldEndInlineTextEdit({ ...base, paths: [{ ...text, kind: "path" as const }, other] })).toBe(true);
    expect(shouldEndInlineTextEdit({ ...base, paths: [{ ...text, visible: false }, other] })).toBe(true);
    expect(shouldEndInlineTextEdit({ ...base, paths: [{ ...text, locked: true }, other] })).toBe(true);
  });
});
