import { describe, expect, it } from "vitest";
import { snapPointToTargets } from "../src/core/smartGuides";
import { createRectPath } from "../src/core/shapes";

describe("Shape-Creation Smart Snapping", () => {
  const artboard = { width: 800, height: 600 };
  const existing = createRectPath(100, 120, 200, 150, {
    fill: "#2ef2d6",
    stroke: null,
    strokeWidth: 0,
    strokeCap: "round",
    strokeJoin: "round",
    opacity: 1
  });

  it("snaps cursor point directly onto an existing shape corner", () => {
    const res = snapPointToTargets({ x: 303, y: 123 }, [existing], artboard, 7);
    expect(res.snappedX).toBe(true);
    expect(res.snappedY).toBe(true);
    expect(res.point).toEqual({ x: 300, y: 120 });
    expect(res.guides.length).toBe(2);
  });

  it("snaps cursor X to an existing shape edge while leaving Y free", () => {
    const res = snapPointToTargets({ x: 104, y: 410 }, [existing], artboard, 7);
    expect(res.snappedX).toBe(true);
    expect(res.snappedY).toBe(false);
    expect(res.point.x).toBe(100);
    expect(res.point.y).toBe(410);
    expect(res.guides.some((g) => g.orientation === "vertical" && g.pos === 100)).toBe(true);
  });

  it("snaps to artboard center when no shapes are nearby", () => {
    const res = snapPointToTargets({ x: 403, y: 297 }, [], artboard, 7);
    expect(res.snappedX).toBe(true);
    expect(res.snappedY).toBe(true);
    expect(res.point).toEqual({ x: 400, y: 300 });
  });
});
