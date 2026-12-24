import { describe, expect, it } from "vitest";
import { offsetVectorPath, offsetVectorPaths } from "../src/core/offsetPath";
import { createDefaultStyle, createEllipsePath, createLinePath, createRectPath } from "../src/core/shapes";
import { convertTextToOutlines, createTextPath } from "../src/core/textOutlines";
import { getPathBounds } from "../src/core/math";
import type { StrokeJoin, VectorPath } from "../src/types/document";

const style = createDefaultStyle();

describe("Offset Path (fast direct edge-normal offsetting)", () => {
  it("expands a square outward by +10px with miter joins", () => {
    const sq = createRectPath(100, 100, 100, 100, style);
    const out = offsetVectorPath(sq, 10, { join: "miter", miterLimit: 4 });
    expect(out.length).toBe(1);
    const b = getPathBounds(out[0]);
    expect(b.x).toBeCloseTo(90, 0);
    expect(b.y).toBeCloseTo(90, 0);
    expect(b.width).toBeCloseTo(120, 0);
    expect(b.height).toBeCloseTo(120, 0);
  });

  it("shrinks a square inward by -15px", () => {
    const sq = createRectPath(100, 100, 100, 100, style);
    const out = offsetVectorPath(sq, -15, { join: "miter", miterLimit: 4 });
    expect(out.length).toBe(1);
    const b = getPathBounds(out[0]);
    expect(b.width).toBeCloseTo(70, 0);
    expect(b.height).toBeCloseTo(70, 0);
  });

  it("supports round and bevel joins cleanly", () => {
    const sq = createRectPath(100, 100, 100, 100, style);
    const roundOut = offsetVectorPath(sq, 20, { join: "round", miterLimit: 4 });
    const bevelOut = offsetVectorPath(sq, 20, { join: "bevel", miterLimit: 4 });
    expect(roundOut.length).toBe(1);
    expect(bevelOut.length).toBe(1);
    expect(roundOut[0].anchors.some((a) => a.inHandle !== null || a.outHandle !== null)).toBe(true);
    expect(bevelOut[0].anchors.length).toBe(8);
  });

  it("offsets compound paths with holes (outer expands, hole shrinks)", () => {
    const ring: VectorPath = {
      id: "ring",
      name: "Ring",
      kind: "path",
      anchors: createRectPath(100, 100, 200, 200, style).anchors,
      subpaths: [createRectPath(150, 150, 100, 100, style).anchors],
      closed: true,
      style,
      visible: true,
      locked: false
    };
    const out = offsetVectorPath(ring, 10, { join: "miter", miterLimit: 4 });
    expect(out.length).toBe(1);
    expect(out[0].subpaths?.length).toBe(1);
    const b = getPathBounds(out[0]);
    expect(b.width).toBeCloseTo(220, 0);
  });

  it("offsets open paths into closed stroke outlines and preserves smooth curves on circles", () => {
    const line = createLinePath({ x: 100, y: 100 }, { x: 200, y: 100 }, style);
    const lineOut = offsetVectorPath(line, 10, { join: "round", miterLimit: 4 });
    expect(lineOut.length).toBe(1);
    expect(lineOut[0].closed).toBe(true);

    const circle = createEllipsePath(100, 100, 100, 100, style);
    const circleOut = offsetVectorPath(circle, 15, { join: "round", miterLimit: 4 });
    expect(circleOut.length).toBe(1);
    const cb = getPathBounds(circleOut[0]);
    expect(cb.width).toBeCloseTo(130, 0);
  });

  it("offsets outlined 'DRAFTLINE' text (positive & negative, Miter/Round/Bevel) rapidly without crashing", () => {
    const textPath = createTextPath(80, 200, style, {
      content: "DRAFTLINE",
      fontSize: 72,
      fontFamily: "sans",
      fontWeight: 700
    });
    const outlined = convertTextToOutlines(textPath);
    expect(outlined.length).toBeGreaterThanOrEqual(8);

    const joins: StrokeJoin[] = ["miter", "round", "bevel"];
    const t0 = performance.now();
    for (const join of joins) {
      const pos = offsetVectorPaths(outlined, 6, { join, miterLimit: 4 });
      expect(pos.length).toBeGreaterThanOrEqual(outlined.length);
      const neg = offsetVectorPaths(outlined, -2, { join, miterLimit: 4 });
      expect(neg.length).toBeGreaterThan(0);
    }
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(2000);
  });
});
