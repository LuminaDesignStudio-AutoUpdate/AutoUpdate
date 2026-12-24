import { describe, expect, it } from "vitest";
import { createDefaultStyle, createEllipsePath, createRectPath } from "../src/core/shapes";
import { applyPathfinderOperation, type PathfinderOp } from "../src/core/pathfinder";

describe("Full Pathfinder Toolset (10 operations)", () => {
  const style = createDefaultStyle();
  const rectA = createRectPath(100, 100, 120, 120, { ...style, fill: "#ef4444" }, "Rect A");
  const rectB = createRectPath(160, 100, 120, 120, { ...style, fill: "#3b82f6" }, "Rect B");
  const sel = new Set([rectA.id, rectB.id]);

  it("Unite merges two overlapping rects into 1 path", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "unite");
    expect(res.paths.length).toBe(1);
    expect(res.createdIds.length).toBe(1);
  });

  it("Subtract (Minus Front) removes front shape from back shape", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "subtract");
    expect(res.paths.length).toBe(1);
    expect(res.paths[0].style.fill).toBe("#ef4444");
  });

  it("Minus Back removes back shape from front shape", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "minusBack");
    expect(res.paths.length).toBe(1);
    expect(res.paths[0].style.fill).toBe("#3b82f6");
  });

  it("Intersect keeps only overlapping region", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "intersect");
    expect(res.paths.length).toBe(1);
  });

  it("Exclude (XOR) produces 2 non-overlapping regions", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "exclude");
    expect(res.paths.length).toBe(2);
  });

  it("Divide splits two overlapping rects into 3 pieces", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "divide");
    expect(res.paths.length).toBe(3);
  });

  it("Trim removes hidden overlap of back shape while keeping front intact", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "trim");
    expect(res.paths.length).toBe(2);
  });

  it("Merge unites same-fill overlapping shapes into 1 path", () => {
    const sameB = createRectPath(160, 100, 120, 120, { ...style, fill: "#ef4444" }, "Same B");
    const res = applyPathfinderOperation([rectA, sameB], new Set([rectA.id, sameB.id]), "merge");
    expect(res.paths.length).toBe(1);
  });

  it("Crop clips lower shape to topmost shape boundary", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "crop");
    expect(res.paths.length).toBe(1);
    expect(res.paths[0].style.fill).toBe("#ef4444");
  });

  it("Outline converts overlapping boundaries into open stroked segments", () => {
    const res = applyPathfinderOperation([rectA, rectB], sel, "outline");
    expect(res.paths.length).toBeGreaterThanOrEqual(6);
    for (const seg of res.paths) {
      expect(seg.closed).toBe(false);
      expect(seg.style.fill).toBeNull();
      expect(seg.style.stroke).not.toBeNull();
    }
  });

  it("preserves smooth cubic Bezier curves on Pathfinder Subtract of two circles", () => {
    const c1 = createEllipsePath(100, 100, 160, 160, { ...style, fill: "#a855f7" }, "C1");
    const c2 = createEllipsePath(180, 100, 160, 160, { ...style, fill: "#2ef2d6" }, "C2");
    const res = applyPathfinderOperation([c1, c2], new Set([c1.id, c2.id]), "subtract");
    expect(res.paths.length).toBe(1);
    expect(res.paths[0].anchors.length).toBeLessThanOrEqual(10);
    expect(res.paths[0].anchors.some((a) => a.inHandle !== null || a.outHandle !== null)).toBe(true);
  });

  it("all 10 operations are handled cleanly", () => {
    const ops: PathfinderOp[] = [
      "unite", "subtract", "intersect", "exclude",
      "divide", "trim", "merge", "crop", "outline", "minusBack"
    ];
    for (const op of ops) {
      const res = applyPathfinderOperation([rectA, rectB], sel, op);
      expect(res.createdIds.length).toBeGreaterThan(0);
    }
  });
});
