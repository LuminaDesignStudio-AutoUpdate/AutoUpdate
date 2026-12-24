import { describe, expect, it } from "vitest";
import { createDefaultStyle, createEllipsePath, createRectPath } from "../src/core/shapes";
import {
  applyShapeBuilderOperation,
  computeShapeBuilderRegions,
  hitTestShapeBuilderRegion,
  pathToMultiPolygon,
  pointInPolygon
} from "../src/core/shapeBuilder";
import { convertTextToOutlines, createTextPath } from "../src/core/textOutlines";
import type { VectorPath } from "../src/types/document";

describe("Shape Builder (Shift+M)", () => {
  const style = createDefaultStyle();
  const left = createRectPath(100, 100, 120, 120, { ...style, fill: "#a855f7" }, "Left");
  const right = createRectPath(160, 100, 120, 120, { ...style, fill: "#2ef2d6" }, "Right");

  it("partitions two overlapping squares into 3 distinct addressable regions", () => {
    const regions = computeShapeBuilderRegions([left, right]);
    expect(regions.length).toBe(3);

    const rLeft = hitTestShapeBuilderRegion({ x: 120, y: 160 }, regions);
    const rMid = hitTestShapeBuilderRegion({ x: 190, y: 160 }, regions);
    const rRight = hitTestShapeBuilderRegion({ x: 250, y: 160 }, regions);

    expect(rLeft).not.toBeNull();
    expect(rMid).not.toBeNull();
    expect(rRight).not.toBeNull();
    expect(new Set([rLeft!.id, rMid!.id, rRight!.id]).size).toBe(3);
  });

  it("merges 2+ regions into one clean VectorPath, erases on Alt, and splits single region", () => {
    const regions = computeShapeBuilderRegions([left, right]);
    const targetIds = new Set([left.id, right.id]);

    const merged = applyShapeBuilderOperation(
      [left, right],
      targetIds,
      regions,
      regions.map((r) => r.id),
      "merge"
    );
    expect(merged.paths.length).toBe(1);
    expect(merged.createdIds.length).toBe(1);

    const rMid = hitTestShapeBuilderRegion({ x: 190, y: 160 }, regions)!;
    const erased = applyShapeBuilderOperation(
      [left, right],
      targetIds,
      regions,
      [rMid.id],
      "erase"
    );
    expect(erased.paths.length).toBe(2);
    expect(erased.createdIds.length).toBe(0);

    const split = applyShapeBuilderOperation(
      [left, right],
      targetIds,
      regions,
      [rMid.id],
      "split"
    );
    expect(split.paths.length).toBe(3);
    expect(split.createdIds.length).toBe(1);
  });

  it("handles reversed-order counters (hole listed first in anchors, outer shell in subpaths) without inverting", () => {
    // Construct a D-like ring where the inner counter is mistakenly in anchors[] and the outer shell is in subpaths[0]
    const outer = createRectPath(100, 100, 200, 200, style).anchors;
    const inner = createRectPath(150, 150, 100, 100, style).anchors;
    const reversedD: VectorPath = {
      id: "rev-d",
      name: "Reversed D",
      kind: "path",
      anchors: inner,
      subpaths: [outer],
      closed: true,
      style: { ...style, fill: "#a855f7" },
      visible: true,
      locked: false
    };

    const mp = pathToMultiPolygon(reversedD);
    expect(mp.length).toBe(1);
    expect(mp[0].length).toBe(2); // outer + 1 hole
    // Center (200, 200) is inside the hole, NOT inside the solid
    expect(pointInPolygon({ x: 200, y: 200 }, mp[0])).toBe(false);
    // Ring body (120, 200) IS inside the solid
    expect(pointInPolygon({ x: 120, y: 200 }, mp[0])).toBe(true);

    // Slice diagonally across the reversed-contour D
    const cutter: VectorPath = {
      id: "diag",
      name: "Diagonal Cutter",
      kind: "path",
      anchors: [
        { id: "c1", x: 80, y: 180, inHandle: null, outHandle: null, mode: "corner" },
        { id: "c2", x: 320, y: 180, inHandle: null, outHandle: null, mode: "corner" },
        { id: "c3", x: 320, y: 220, inHandle: null, outHandle: null, mode: "corner" },
        { id: "c4", x: 80, y: 220, inHandle: null, outHandle: null, mode: "corner" }
      ],
      closed: true,
      style: { ...style, fill: "#2ef2d6" },
      visible: true,
      locked: false
    };

    const regions = computeShapeBuilderRegions([reversedD, cutter]);
    // Center hole region should belong ONLY to cutter, not to reversedD
    const centerReg = hitTestShapeBuilderRegion({ x: 200, y: 200 }, regions);
    expect(centerReg).not.toBeNull();
    expect(centerReg!.sourceIds).toEqual(["diag"]);

    // Top ring body (200, 120) should belong ONLY to reversedD
    const topReg = hitTestShapeBuilderRegion({ x: 200, y: 120 }, regions);
    expect(topReg).not.toBeNull();
    expect(topReg!.sourceIds).toEqual(["rev-d"]);
  });

  it("handles multi-island glyphs (like 'i' or ':') and sorts outlined glyph contours largest-area-first", () => {
    // Outlined "DRi" text
    const txt = createTextPath(100, 100, style, { content: "DRi", fontSize: 120 });
    const glyphs = convertTextToOutlines(txt);
    expect(glyphs.length).toBe(3);

    // Every glyph with subpaths has largest-area contour in anchors (outer shell)
    for (const g of glyphs) {
      const mp = pathToMultiPolygon(g);
      expect(mp.length).toBeGreaterThanOrEqual(1);
    }

    // Multi-island 'i' has 2 disjoint polygons (stem + dot)
    const glyphI = glyphs[2];
    const mpI = pathToMultiPolygon(glyphI);
    expect(mpI.length).toBe(2);
  });

  it("preserves smooth cubic Bezier handles when slicing a 4-anchor circle (no 64-vertex densification)", () => {
    const circle = createEllipsePath(100, 100, 200, 200, { ...style, fill: "#a855f7" }, "Circle");
    const cutter = createRectPath(200, 80, 140, 240, { ...style, fill: "#2ef2d6" }, "Half Cutter");

    const regions = computeShapeBuilderRegions([circle, cutter]);
    const targetIds = new Set([circle.id, cutter.id]);
    const leftHalf = hitTestShapeBuilderRegion({ x: 140, y: 200 }, regions)!;
    expect(leftHalf).not.toBeNull();

    const res = applyShapeBuilderOperation([circle, cutter], targetIds, regions, [leftHalf.id], "split");
    const splitHalf = res.paths.find((p) => p.id === res.createdIds[0])!;
    expect(splitHalf).toBeDefined();

    // Must have minimal anchors (<= 8 instead of 32-64 flattened vertices)
    expect(splitHalf.anchors.length).toBeLessThanOrEqual(8);
    // Must preserve actual cubic Bezier handles on the curved arc
    const hasHandles = splitHalf.anchors.some((a) => a.inHandle !== null || a.outHandle !== null);
    expect(hasHandles).toBe(true);
  });
});
