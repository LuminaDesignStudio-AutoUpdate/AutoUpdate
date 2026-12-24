import { describe, expect, it } from "vitest";
import {
  cubicSegmentBounds,
  distToSegment,
  evalCubic,
  getPathBounds,
  rotatePathAround,
  scalePathAround,
  translatePath
} from "../src/core/math";
import { createDefaultStyle, createEllipsePath, createRectPath } from "../src/core/shapes";

describe("Bezier math & bounding boxes", () => {
  it("evaluates cubic Bezier endpoints and midpoint accurately", () => {
    const p0 = { x: 0, y: 0 };
    const p1 = { x: 0, y: 100 };
    const p2 = { x: 100, y: 100 };
    const p3 = { x: 100, y: 0 };

    expect(evalCubic(p0, p1, p2, p3, 0)).toEqual({ x: 0, y: 0 });
    expect(evalCubic(p0, p1, p2, p3, 1)).toEqual({ x: 100, y: 0 });
    const mid = evalCubic(p0, p1, p2, p3, 0.5);
    expect(mid.x).toBeCloseTo(50, 5);
    expect(mid.y).toBeCloseTo(75, 5);
  });

  it("computes exact analytical tight bounding box of a curved cubic segment", () => {
    // Arch peaking at y = 75 when t = 0.5
    const b = cubicSegmentBounds(
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      { x: 100, y: 100 },
      { x: 100, y: 0 }
    );
    expect(b.x).toBeCloseTo(0, 5);
    expect(b.y).toBeCloseTo(0, 5);
    expect(b.width).toBeCloseTo(100, 5);
    expect(b.height).toBeCloseTo(75, 5);
  });

  it("computes exact bounds for rect and ellipse cubic Bezier paths", () => {
    const style = createDefaultStyle();
    const rect = createRectPath(50, 80, 200, 120, style);
    const rb = getPathBounds(rect);
    expect(rb).toEqual({ x: 50, y: 80, width: 200, height: 120 });

    const ellipse = createEllipsePath(100, 200, 300, 160, style);
    const eb = getPathBounds(ellipse);
    expect(eb.x).toBeCloseTo(100, 3);
    expect(eb.y).toBeCloseTo(200, 3);
    expect(eb.width).toBeCloseTo(300, 3);
    expect(eb.height).toBeCloseTo(160, 3);
  });

  it("translates, scales, and rotates paths accurately", () => {
    const rect = createRectPath(0, 0, 100, 50, createDefaultStyle());
    const moved = translatePath(rect, 25, -10);
    expect(getPathBounds(moved)).toEqual({ x: 25, y: -10, width: 100, height: 50 });

    const scaled = scalePathAround(rect, { x: 0, y: 0 }, 2, 3);
    expect(getPathBounds(scaled)).toEqual({ x: 0, y: 0, width: 200, height: 150 });

    const rotated = rotatePathAround(rect, { x: 50, y: 25 }, Math.PI / 2);
    const rotB = getPathBounds(rotated);
    expect(rotB.width).toBeCloseTo(50, 4);
    expect(rotB.height).toBeCloseTo(100, 4);
  });

  it("computes perpendicular distance to line segment", () => {
    expect(distToSegment({ x: 5, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(4, 5);
    expect(distToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(5, 5);
  });
});
