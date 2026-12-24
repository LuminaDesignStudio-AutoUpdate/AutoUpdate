import { describe, expect, it } from "vitest";
import {
  applyCornerRadii,
  clampCornerRadius,
  cornerRadiusFromDrag,
  getCornerInfo,
  getLiveCorners,
  hitTestCornerWidget,
  cornerWidgetWorldPos,
  roundedCornerAnchors
} from "../src/core/cornerRound";
import { evalCubic } from "../src/core/math";
import { createDefaultStyle, createRectPath } from "../src/core/shapes";
import type { DraftlineDocument, Vec2, VectorPath } from "../src/types/document";

const style = createDefaultStyle();

function docOf(...paths: VectorPath[]): DraftlineDocument {
  return {
    version: 1,
    name: "t",
    artboard: { id: "a", name: "a", presetId: "logo-square", width: 1000, height: 1000, dpi: 72, unit: "in", background: "#fff" },
    paths
  };
}

describe("Live corner widgets", () => {
  it("detects the 4 sharp corners of a rectangle with maxR = half the shorter side", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    for (let i = 0; i < 4; i++) {
      const c = getCornerInfo(rect, i)!;
      expect(c).not.toBeNull();
      expect(c.theta).toBeCloseTo(Math.PI / 2);
      expect(c.maxR).toBeCloseTo(50);
    }
    const all = getLiveCorners(docOf(rect), new Set([rect.id]), []);
    expect(all).toHaveLength(4);
    // only selected anchors when anchors are selected
    const some = getLiveCorners(docOf(rect), new Set([rect.id]), [
      { pathId: rect.id, anchorId: rect.anchors[0].id }
    ]);
    expect(some).toHaveLength(1);
  });

  it("widget sits inside the shape along the interior bisector", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    const c = getCornerInfo(rect, 0)!;
    const { pos } = cornerWidgetWorldPos(c, 1);
    expect(pos.x).toBeGreaterThan(c.corner.x - 0.001 + (c.corner.x === 0 ? 0 : -1000));
    // inside the 100x100 rect
    expect(pos.x).toBeGreaterThan(0);
    expect(pos.x).toBeLessThan(100);
    expect(pos.y).toBeGreaterThan(0);
    expect(pos.y).toBeLessThan(100);
    expect(hitTestCornerWidget(pos, [c], 1)).toBe(c);
    expect(hitTestCornerWidget({ x: pos.x + 30, y: pos.y + 30 }, [c], 1)).toBeNull();
  });

  it("ignores smooth points and collinear points; supports interior open-path corners", () => {
    const open: VectorPath = {
      id: "o",
      name: "o",
      kind: "path",
      closed: false,
      style,
      visible: true,
      locked: false,
      anchors: [
        { id: "p0", x: 0, y: 0, inHandle: null, outHandle: null, mode: "corner" },
        { id: "p1", x: 100, y: 0, inHandle: null, outHandle: null, mode: "corner" },
        { id: "p2", x: 100, y: 100, inHandle: null, outHandle: null, mode: "corner" },
        { id: "p3", x: 200, y: 100, inHandle: null, outHandle: null, mode: "corner" }
      ]
    };
    expect(getCornerInfo(open, 0)).toBeNull(); // endpoint
    expect(getCornerInfo(open, 1)).not.toBeNull();
    expect(getCornerInfo(open, 2)).not.toBeNull();
    expect(getCornerInfo(open, 3)).toBeNull(); // endpoint
    const collinear = { ...open, anchors: open.anchors.map((a, i) => ({ ...a, x: i * 50, y: 0 })) };
    expect(getCornerInfo(collinear, 1)).toBeNull();
  });

  it("rounds a single corner into two tangent anchors joined by a circular arc", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    const target = rect.anchors[0];
    const c = getCornerInfo(rect, 0)!;
    const [a1, a2] = roundedCornerAnchors(c, 20);
    // tangent distance = r / tan(45deg) = r
    expect(Math.hypot(a1.x - c.corner.x, a1.y - c.corner.y)).toBeCloseTo(20);
    expect(Math.hypot(a2.x - c.corner.x, a2.y - c.corner.y)).toBeCloseTo(20);

    const { doc, newAnchors } = applyCornerRadii(docOf(rect), [
      { pathId: rect.id, anchorId: target.id, radius: 20 }
    ]);
    const anchors = doc.paths[0].anchors;
    expect(anchors).toHaveLength(5);
    expect(newAnchors).toHaveLength(2);

    // Every point on the arc is ~20 from the arc center
    const i1 = anchors.findIndex((a) => a.id === newAnchors[0].anchorId);
    const p = doc.paths[0].anchors;
    const A = p[i1];
    const B = p[(i1 + 1) % p.length];
    const center: Vec2 = { x: c.corner.x + c.bisector.x * (20 / Math.sin(c.theta / 2)), y: c.corner.y + c.bisector.y * (20 / Math.sin(c.theta / 2)) };
    for (let k = 0; k <= 10; k++) {
      const pt = evalCubic(A, A.outHandle!, B.inHandle!, B, k / 10);
      expect(Math.hypot(pt.x - center.x, pt.y - center.y)).toBeCloseTo(20, 1);
    }
  });

  it("rounds a 60-degree corner with a circular arc too", () => {
    const tri: VectorPath = {
      id: "tri",
      name: "tri",
      kind: "path",
      closed: true,
      style,
      visible: true,
      locked: false,
      anchors: [
        { id: "t0", x: 0, y: 0, inHandle: null, outHandle: null, mode: "corner" },
        { id: "t1", x: 200, y: 0, inHandle: null, outHandle: null, mode: "corner" },
        { id: "t2", x: 100, y: 173.205, inHandle: null, outHandle: null, mode: "corner" }
      ]
    };
    const c = getCornerInfo(tri, 0)!;
    expect((c.theta * 180) / Math.PI).toBeCloseTo(60, 1);
    const r = 15;
    const { doc } = applyCornerRadii(docOf(tri), [{ pathId: "tri", anchorId: "t0", radius: r }]);
    const p = doc.paths[0].anchors;
    const i1 = p.findIndex((a) => a.id !== "t0" && a.id !== "t1" && a.id !== "t2");
    const A = p[i1];
    const B = p[(i1 + 1) % p.length];
    const center = { x: c.corner.x + c.bisector.x * (r / Math.sin(c.theta / 2)), y: c.corner.y + c.bisector.y * (r / Math.sin(c.theta / 2)) };
    for (let k = 0; k <= 8; k++) {
      const pt = evalCubic(A, A.outHandle!, B.inHandle!, B, k / 8);
      expect(Math.hypot(pt.x - center.x, pt.y - center.y)).toBeCloseTo(r, 1);
    }
  });

  it("clamps: rounding all 4 corners of a 100x100 square to max yields a clean circle", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    const corners = getLiveCorners(docOf(rect), new Set([rect.id]), []);
    const targets = corners.map((c) => ({
      pathId: c.pathId,
      anchorId: c.anchorId,
      radius: clampCornerRadius(c, 500)
    }));
    expect(targets.every((t) => Math.abs(t.radius - 50) < 1e-6)).toBe(true);
    const { doc } = applyCornerRadii(docOf(rect), targets);
    const p = doc.paths[0].anchors;
    expect(p).toHaveLength(8);
    // Sample the whole outline: every point lies on the circle centered at (50,50), r=50
    const n = p.length;
    for (let i = 0; i < n; i++) {
      const a = p[i];
      const b = p[(i + 1) % n];
      for (let k = 0; k <= 10; k++) {
        const pt = evalCubic(a, a.outHandle ?? a, b.inHandle ?? b, b, k / 10);
        expect(Math.hypot(pt.x - 50, pt.y - 50)).toBeCloseTo(50, 1);
      }
    }
  });

  it("clamps a 200x100 rectangle to a pill (maxR = 50)", () => {
    const rect = createRectPath(0, 0, 200, 100, style);
    const corners = getLiveCorners(docOf(rect), new Set([rect.id]), []);
    expect(corners.every((c) => Math.abs(c.maxR - 50) < 1e-6)).toBe(true);
  });

  it("radius from drag follows inward bisector motion; r <= 1 restores sharp", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    const c = getCornerInfo(rect, 0)!;
    const start = cornerWidgetWorldPos(c, 1).pos;
    const inward = { x: start.x + c.bisector.x * 24, y: start.y + c.bisector.y * 24 };
    expect(cornerRadiusFromDrag(c, start, inward)).toBeCloseTo(24);
    const outward = { x: start.x - c.bisector.x * 10, y: start.y - c.bisector.y * 10 };
    expect(clampCornerRadius(c, cornerRadiusFromDrag(c, start, outward))).toBe(0);
    expect(clampCornerRadius(c, 0.8)).toBe(0);
    const { doc } = applyCornerRadii(docOf(rect), [{ pathId: rect.id, anchorId: rect.anchors[0].id, radius: 0 }]);
    expect(doc.paths[0].anchors).toHaveLength(4);
  });
});
