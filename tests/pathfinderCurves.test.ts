
import { describe, expect, it } from "vitest";
import { createDefaultStyle, createEllipsePath, createRectPath } from "../src/core/shapes";
import { applyPathfinderOperation, type PathfinderOp } from "../src/core/pathfinder";
import {
  applyShapeBuilderOperation,
  computeShapeBuilderRegions
} from "../src/core/shapeBuilder";
import { evalCubic } from "../src/core/math";
import type { AnchorPoint, VectorPath } from "../src/types/document";

interface Ell { cx: number; cy: number; rx: number; ry: number; ang: number }

function rotatePath(p: VectorPath, cx: number, cy: number, deg: number): VectorPath {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const f = (q: { x: number; y: number } | null) =>
    q ? { x: cx + (q.x - cx) * c - (q.y - cy) * s, y: cy + (q.x - cx) * s + (q.y - cy) * c } : null;
  const fa = (a: AnchorPoint): AnchorPoint => ({
    ...a,
    x: f(a)!.x,
    y: f(a)!.y,
    inHandle: f(a.inHandle),
    outHandle: f(a.outHandle)
  });
  return { ...p, anchors: p.anchors.map(fa), subpaths: p.subpaths?.map((sp) => sp.map(fa)) };
}

function mkEll(e: Ell, name: string): VectorPath {
  const st = createDefaultStyle();
  return rotatePath(createEllipsePath(e.cx - e.rx, e.cy - e.ry, 2 * e.rx, 2 * e.ry, st, name), e.cx, e.cy, e.ang);
}

/** Geometric distance from a point to an ellipse boundary (rotated-frame sampling + refinement). */
function ellDist(p: { x: number; y: number }, e: Ell): number {
  const r = (-e.ang * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const x = (p.x - e.cx) * c - (p.y - e.cy) * s;
  const y = (p.x - e.cx) * s + (p.y - e.cy) * c;
  const d = (t: number) => Math.hypot(e.rx * Math.cos(t) - x, e.ry * Math.sin(t) - y);
  const N = 720;
  let bt = 0;
  let best = Infinity;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * 2 * Math.PI;
    const dd = d(t);
    if (dd < best) {
      best = dd;
      bt = t;
    }
  }
  let lo = bt - (2 * Math.PI) / N;
  let hi = bt + (2 * Math.PI) / N;
  for (let k = 0; k < 60; k++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (d(m1) < d(m2)) hi = m2;
    else lo = m1;
  }
  return d((lo + hi) / 2);
}

function contoursOf(p: VectorPath): AnchorPoint[][] {
  return [p.anchors, ...(p.subpaths ?? [])];
}

function countAnchors(paths: VectorPath[]): number {
  return paths.reduce((sum, p) => sum + contoursOf(p).reduce((s, c) => s + c.length, 0), 0);
}

/** Number of segments that carry no Bezier handles at all (straight lines). */
function straightSegments(paths: VectorPath[]): number {
  let straight = 0;
  for (const p of paths) {
    for (const an of contoursOf(p)) {
      const n = an.length;
      const cnt = p.closed ? n : n - 1;
      for (let i = 0; i < cnt; i++) {
        const a = an[i];
        const b = an[(i + 1) % n];
        if (!a.outHandle && !b.inHandle) straight++;
      }
    }
  }
  return straight;
}

function maxDeviation(paths: VectorPath[], ells: Ell[], extra?: (q: { x: number; y: number }) => number): number {
  let max = 0;
  for (const p of paths) {
    for (const an of contoursOf(p)) {
      const n = an.length;
      const cnt = p.closed ? n : n - 1;
      for (let i = 0; i < cnt; i++) {
        const a = an[i];
        const b = an[(i + 1) % n];
        const p0 = { x: a.x, y: a.y };
        const p3 = { x: b.x, y: b.y };
        const p1 = a.outHandle ?? p0;
        const p2 = b.inHandle ?? p3;
        for (let k = 0; k <= 16; k++) {
          const q = evalCubic(p0, p1, p2, p3, k / 16);
          let dd = Math.min(...ells.map((e) => ellDist(q, e)));
          if (extra) dd = Math.min(dd, extra(q));
          max = Math.max(max, dd);
        }
      }
    }
  }
  return max;
}

const ALL_OPS: PathfinderOp[] = [
  "unite", "subtract", "minusBack", "intersect", "exclude",
  "divide", "trim", "merge", "crop", "outline"
];

function runOp(paths: VectorPath[], op: PathfinderOp): VectorPath[] {
  const res = applyPathfinderOperation(paths, new Set(paths.map((p) => p.id)), op);
  return res.paths.filter((p) => res.createdIds.includes(p.id));
}

describe("Pathfinder / Shape Builder curve preservation", () => {
  const circleCases: [string, number][] = [
    ["small circles r=40", 40],
    ["medium circles r=250", 250],
    ["large print circles r=1200 (12.5 in)", 1200]
  ];

  for (const [label, r] of circleCases) {
    it("Minus Front on " + label + " keeps a smooth crescent with few anchors", () => {
      const ells: Ell[] = [
        { cx: r, cy: r, rx: r, ry: r, ang: 0 },
        { cx: r * 1.8, cy: r, rx: r, ry: r, ang: 0 }
      ];
      const out = runOp(ells.map((e, i) => mkEll(e, "C" + i)), "subtract");
      expect(out.length).toBe(1);
      expect(countAnchors(out)).toBeLessThanOrEqual(10);
      expect(straightSegments(out)).toBe(0);
      expect(maxDeviation(out, ells)).toBeLessThan(0.5);
    });
  }

  const shapeCases: [string, Ell[]][] = [
    ...circleCases.map(([l, r]) => [l, [
      { cx: r, cy: r, rx: r, ry: r, ang: 0 },
      { cx: r * 1.8, cy: r, rx: r, ry: r, ang: 0 }
    ]] as [string, Ell[]]),
    ["stretched ellipses rx=800 ry=180", [
      { cx: 800, cy: 180, rx: 800, ry: 180, ang: 0 },
      { cx: 1300, cy: 240, rx: 800, ry: 180, ang: 0 }
    ]],
    ["rotated stretched ellipses", [
      { cx: 800, cy: 300, rx: 800, ry: 180, ang: 30 },
      { cx: 1100, cy: 380, rx: 700, ry: 220, ang: -20 }
    ]],
    ["LUMINA logo crescent (rotated eccentric ellipses, 50deg)", [
      { cx: 3510, cy: 1610, rx: 2070, ry: 470, ang: 50 },
      { cx: 3540, cy: 1574, rx: 1930, ry: 457, ang: 50 }
    ]],
    ["LUMINA logo crescent (rotated eccentric ellipses, 106deg)", [
      { cx: 3500, cy: 1600, rx: 2210, ry: 444, ang: 106 },
      { cx: 3530, cy: 1636, rx: 2080, ry: 434, ang: 106 }
    ]],
    ["LUMINA logo crescent with differing rotation", [
      { cx: 3500, cy: 1600, rx: 2070, ry: 470, ang: 50 },
      { cx: 3530, cy: 1640, rx: 1930, ry: 457, ang: 58 }
    ]]
  ];

  for (const [label, ells] of shapeCases) {
    it("all 10 Pathfinder ops on " + label + " preserve curves (no faceting, sub-pixel)", () => {
      const paths = ells.map((e, i) => mkEll(e, "E" + i));
      for (const op of ALL_OPS) {
        const out = runOp(paths, op);
        expect(out.length, op).toBeGreaterThan(0);
        expect(straightSegments(out), op + " straight segments").toBe(0);
        expect(maxDeviation(out, ells), op + " deviation").toBeLessThan(0.5);
        for (const p of out) {
          for (const c of contoursOf(p)) expect(c.length, op + " anchors").toBeLessThanOrEqual(12);
        }
      }
    });
  }

  it("sequential Minus Front with a third circle keeps smooth curves", () => {
    for (const r of [250, 1200]) {
      const e1: Ell = { cx: 0, cy: 0, rx: r, ry: r, ang: 0 };
      const e2: Ell = { cx: r * 0.8, cy: 0, rx: r, ry: r, ang: 0 };
      const e3: Ell = { cx: -r * 0.3, cy: r * 0.9, rx: r * 0.7, ry: r * 0.7, ang: 0 };
      const c1 = mkEll(e1, "c1");
      const c2 = mkEll(e2, "c2");
      const first = applyPathfinderOperation([c1, c2], new Set([c1.id, c2.id]), "subtract");
      const c3 = mkEll(e3, "c3");
      const second = applyPathfinderOperation([...first.paths, c3], new Set([...first.createdIds, c3.id]), "subtract");
      const out = second.paths.filter((p) => second.createdIds.includes(p.id));
      expect(out.length).toBe(1);
      expect(countAnchors(out)).toBeLessThanOrEqual(10);
      expect(straightSegments(out)).toBe(0);
      expect(maxDeviation(out, [e1, e2, e3])).toBeLessThan(0.5);
    }
  });

  it("compound ring (with hole) Minus Front a circle preserves curves on outer and hole contours", () => {
    const eo: Ell = { cx: 0, cy: 0, rx: 500, ry: 500, ang: 0 };
    const ei: Ell = { cx: 0, cy: 0, rx: 350, ry: 350, ang: 0 };
    const ec: Ell = { cx: 400, cy: 100, rx: 300, ry: 300, ang: 0 };
    const o = mkEll(eo, "o");
    const i = mkEll(ei, "i");
    const ring = applyPathfinderOperation([o, i], new Set([o.id, i.id]), "subtract");
    expect(ring.paths[0].subpaths?.length).toBe(1);
    expect(straightSegments(ring.paths)).toBe(0);
    const c = mkEll(ec, "c");
    const res = applyPathfinderOperation([...ring.paths, c], new Set([...ring.createdIds, c.id]), "subtract");
    const out = res.paths.filter((p) => res.createdIds.includes(p.id));
    expect(out.length).toBeGreaterThan(0);
    expect(straightSegments(out)).toBe(0);
    expect(countAnchors(out)).toBeLessThanOrEqual(14);
    expect(maxDeviation(out, [eo, ei, ec])).toBeLessThan(0.5);
  });

  it("rectangle Minus Front circle keeps straight rectangle edges straight and the arc curved", () => {
    const st = createDefaultStyle();
    const rc = createRectPath(-300, -300, 600, 600, st, "R");
    const ec: Ell = { cx: 300, cy: 0, rx: 250, ry: 250, ang: 0 };
    const c = mkEll(ec, "c");
    const out = runOp([rc, c], "subtract");
    expect(out.length).toBe(1);
    expect(countAnchors(out)).toBe(7);
    expect(straightSegments(out)).toBe(5);
    const rectDist = (q: { x: number; y: number }) =>
      Math.min(Math.abs(q.x + 300), Math.abs(q.x - 300), Math.abs(q.y + 300), Math.abs(q.y - 300));
    expect(maxDeviation(out, [ec], rectDist)).toBeLessThan(0.5);
  });

  it("circle Minus Front rectangle keeps the circle arc curved and the cut straight", () => {
    const st = createDefaultStyle();
    const rc = createRectPath(-300, -300, 600, 600, st, "R");
    const ec: Ell = { cx: 300, cy: 0, rx: 250, ry: 250, ang: 0 };
    const c = mkEll(ec, "c");
    const out = runOp([c, rc], "subtract");
    expect(out.length).toBe(1);
    expect(countAnchors(out)).toBe(3);
    expect(straightSegments(out)).toBe(1);
    const rectDist = (q: { x: number; y: number }) =>
      Math.min(Math.abs(q.x + 300), Math.abs(q.x - 300), Math.abs(q.y + 300), Math.abs(q.y - 300));
    expect(maxDeviation(out, [ec], rectDist)).toBeLessThan(0.5);
  });

  it("Shape Builder merge / erase on overlapping circles preserves curves", () => {
    const ells: Ell[] = [
      { cx: 0, cy: 0, rx: 600, ry: 600, ang: 0 },
      { cx: 500, cy: 0, rx: 600, ry: 600, ang: 0 }
    ];
    const paths = ells.map((e, i) => mkEll(e, "E" + i));
    const ids = new Set(paths.map((p) => p.id));
    const regions = computeShapeBuilderRegions(paths);
    expect(regions.length).toBe(3);

    const merged = applyShapeBuilderOperation(paths, ids, regions, regions.map((r) => r.id), "merge");
    expect(countAnchors(merged.paths)).toBeLessThanOrEqual(10);
    expect(straightSegments(merged.paths)).toBe(0);
    expect(maxDeviation(merged.paths, ells)).toBeLessThan(0.5);

    const lens = regions.find((r) => r.sourceIds.length === 2)!;
    const erased = applyShapeBuilderOperation(paths, ids, regions, [lens.id], "erase");
    expect(straightSegments(erased.paths)).toBe(0);
    expect(maxDeviation(erased.paths, ells)).toBeLessThan(0.5);
    for (const p of erased.paths) expect(countAnchors([p])).toBeLessThanOrEqual(10);

    const onlyA = regions.find((r) => r.sourceIds.length === 1 && r.sourceIds[0] === paths[0].id)!;
    const partial = applyShapeBuilderOperation(paths, ids, regions, [onlyA.id, lens.id], "merge");
    expect(straightSegments(partial.paths)).toBe(0);
    expect(maxDeviation(partial.paths, ells)).toBeLessThan(0.5);
  });

  it("Shape Builder on LUMINA-logo-scale rotated ellipses preserves curves", () => {
    const ells: Ell[] = [
      { cx: 3510, cy: 1610, rx: 2070, ry: 470, ang: 50 },
      { cx: 3540, cy: 1574, rx: 1930, ry: 457, ang: 50 }
    ];
    const paths = ells.map((e, i) => mkEll(e, "E" + i));
    const ids = new Set(paths.map((p) => p.id));
    const regions = computeShapeBuilderRegions(paths);
    const merged = applyShapeBuilderOperation(paths, ids, regions, regions.map((r) => r.id), "merge");
    expect(straightSegments(merged.paths)).toBe(0);
    expect(maxDeviation(merged.paths, ells)).toBeLessThan(0.5);
    const split = applyShapeBuilderOperation(paths, ids, regions, [regions[0].id], "split");
    expect(straightSegments(split.paths)).toBe(0);
    expect(maxDeviation(split.paths, ells)).toBeLessThan(0.5);
  });
});
