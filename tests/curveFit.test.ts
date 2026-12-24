import { describe, expect, it } from "vitest";
import { fitSmoothBezierAnchors, simplifyRDP } from "../src/core/curveFit";

describe("Ramer-Douglas-Peucker & cubic Bezier curve fitting", () => {
  it("simplifies collinear points down to endpoints", () => {
    const line = [
      { x: 0, y: 0 },
      { x: 10, y: 0.2 },
      { x: 20, y: -0.1 },
      { x: 30, y: 0.1 },
      { x: 40, y: 0 }
    ];
    const simplified = simplifyRDP(line, 1);
    expect(simplified).toEqual([
      { x: 0, y: 0 },
      { x: 40, y: 0 }
    ]);
  });

  it("preserves sharp corner vertices above epsilon", () => {
    const vShape = [
      { x: 0, y: 0 },
      { x: 50, y: 80 },
      { x: 100, y: 0 }
    ];
    const simplified = simplifyRDP(vShape, 5);
    expect(simplified.length).toBe(3);
    expect(simplified[1]).toEqual({ x: 50, y: 80 });
  });

  it("fits a smooth cubic Bezier path with fewer anchors than raw samples", () => {
    // 60 points along a sine wave
    const raw = Array.from({ length: 60 }, (_, i) => ({
      x: i * 5,
      y: Math.sin(i * 0.2) * 50
    }));

    const { anchors, closed } = fitSmoothBezierAnchors(raw, 4, 0);
    expect(closed).toBe(false);
    expect(anchors.length).toBeGreaterThanOrEqual(4);
    expect(anchors.length).toBeLessThan(raw.length / 2);

    // Interior anchors should have smooth Bezier handles
    const interior = anchors[Math.floor(anchors.length / 2)];
    expect(interior.inHandle).not.toBeNull();
    expect(interior.outHandle).not.toBeNull();
    expect(interior.mode).toBe("smooth");
  });

  it("auto-closes loop strokes when endpoints are within closeThreshold", () => {
    const circlePts = Array.from({ length: 33 }, (_, i) => {
      const a = (i / 32) * Math.PI * 2;
      return { x: 100 + Math.cos(a) * 60, y: 100 + Math.sin(a) * 60 };
    });
    const { anchors, closed } = fitSmoothBezierAnchors(circlePts, 3, 15);
    expect(closed).toBe(true);
    expect(anchors.length).toBeGreaterThanOrEqual(4);
  });
});
