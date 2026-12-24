import { describe, expect, it } from "vitest";
import {
  hitTestDirectSelect,
  hitTestMarquee,
  hitTestPath,
  hitTestPathsTopMost,
  hitTestTransformHandle
} from "../src/core/hitTest";
import { getPathBounds } from "../src/core/math";
import { createDefaultStyle, createEllipsePath, createLinePath, createRectPath } from "../src/core/shapes";

describe("Hit testing", () => {
  it("hits filled interior and stroke of shapes, and respects visibility/lock", () => {
    const style = createDefaultStyle();
    const rect = createRectPath(100, 100, 120, 80, style);

    expect(hitTestPath({ x: 160, y: 140 }, rect, 5)).toBe(true);
    expect(hitTestPath({ x: 99, y: 140 }, rect, 5)).toBe(true);
    expect(hitTestPath({ x: 20, y: 20 }, rect, 5)).toBe(false);

    const locked = { ...rect, locked: true };
    expect(hitTestPath({ x: 160, y: 140 }, locked, 5)).toBe(false);

    const hidden = { ...rect, visible: false };
    expect(hitTestPath({ x: 160, y: 140 }, hidden, 5)).toBe(false);
  });

  it("returns top-most path when paths overlap", () => {
    const style = createDefaultStyle();
    const bottom = createRectPath(0, 0, 100, 100, style, "Bottom");
    const top = createEllipsePath(20, 20, 60, 60, style, "Top");

    const hit = hitTestPathsTopMost({ x: 50, y: 50 }, [bottom, top], 5);
    expect(hit?.id).toBe(top.id);
  });

  it("hits open line strokes without requiring a fill", () => {
    const line = createLinePath({ x: 0, y: 0 }, { x: 100, y: 0 }, createDefaultStyle());
    expect(hitTestPath({ x: 50, y: 2 }, line, 5)).toBe(true);
    expect(hitTestPath({ x: 50, y: 25 }, line, 5)).toBe(false);
  });

  it("prioritizes Bezier handles over anchors in Direct Select", () => {
    const ellipse = createEllipsePath(100, 100, 200, 200, createDefaultStyle());
    const selected = new Set([ellipse.id]);
    const topAnchor = ellipse.anchors[0];

    const handleHit = hitTestDirectSelect(topAnchor.outHandle!, [ellipse], selected, 6);
    expect(handleHit).toEqual({
      kind: "handle",
      pathId: ellipse.id,
      anchorId: topAnchor.id,
      handle: "out"
    });

    const anchorHit = hitTestDirectSelect({ x: topAnchor.x, y: topAnchor.y }, [ellipse], selected, 6);
    expect(anchorHit).toEqual({
      kind: "anchor",
      pathId: ellipse.id,
      anchorId: topAnchor.id
    });
  });

  it("selects intersecting visible unlocked paths with marquee and hits transform handles", () => {
    const style = createDefaultStyle();
    const r1 = createRectPath(10, 10, 40, 40, style);
    const r2 = createRectPath(200, 200, 50, 50, style);

    const hits = hitTestMarquee({ x: 0, y: 0, width: 80, height: 80 }, [r1, r2]);
    expect(hits).toEqual([r1.id]);

    const bounds = getPathBounds(r1);
    expect(hitTestTransformHandle({ x: 50, y: 50 }, bounds, 1)).toBe("se");
    expect(hitTestTransformHandle({ x: 30, y: 10 - 26 }, bounds, 1)).toBe("rotate");
  });
});

describe("hitTestOuterCornerRotate (outer-corner rotation zones)", () => {
  const bounds = { x: 100, y: 100, width: 200, height: 150 };

  it("detects outer rotation zones just outside all 4 corners", async () => {
    const { hitTestOuterCornerRotate, hitTestTransformHandle } = await import("../src/core/hitTest");
    // Outside NW corner (~16px diagonally away)
    expect(hitTestTransformHandle({ x: 88, y: 88 }, bounds, 1)).toBeNull();
    expect(hitTestOuterCornerRotate({ x: 88, y: 88 }, bounds, 1)).toBe("nw");
    // Outside NE corner
    expect(hitTestOuterCornerRotate({ x: 312, y: 88 }, bounds, 1)).toBe("ne");
    // Outside SE corner
    expect(hitTestOuterCornerRotate({ x: 312, y: 262 }, bounds, 1)).toBe("se");
    // Outside SW corner
    expect(hitTestOuterCornerRotate({ x: 88, y: 262 }, bounds, 1)).toBe("sw");
  });

  it("does not trigger inside the bounding box, on the resize handle itself, or far away", async () => {
    const { hitTestOuterCornerRotate } = await import("../src/core/hitTest");
    expect(hitTestOuterCornerRotate({ x: 150, y: 150 }, bounds, 1)).toBeNull();
    expect(hitTestOuterCornerRotate({ x: 100, y: 100 }, bounds, 1)).toBeNull();
    expect(hitTestOuterCornerRotate({ x: 40, y: 40 }, bounds, 1)).toBeNull();
  });
});
