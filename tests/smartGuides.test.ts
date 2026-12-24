import { describe, expect, it } from "vitest";
import { computeMoveSnap, computeResizeSnap } from "../src/core/smartGuides";

describe("Smart Guides snapping", () => {
  const artboard = { width: 960, height: 960 };

  it("snaps a moving object center to the artboard center and emits vertical & horizontal guides", () => {
    // Center at (483, 477) vs artboard center (480, 480) -> within 6px threshold
    const moving = { x: 433, y: 427, width: 100, height: 100 };
    const snap = computeMoveSnap(moving, [], artboard, 6);
    expect(snap.dx).toBeCloseTo(-3, 6);
    expect(snap.dy).toBeCloseTo(3, 6);
    expect(snap.guides.some((g) => g.orientation === "vertical" && Math.abs(g.pos - 480) < 1e-4)).toBe(true);
    expect(snap.guides.some((g) => g.orientation === "horizontal" && Math.abs(g.pos - 480) < 1e-4)).toBe(true);
  });

  it("snaps a moving object edge to another object's edge", () => {
    const other = [{ x: 200, y: 100, width: 100, height: 80 }];
    // Moving left edge at 304 vs other right edge at 300 -> dx = -4
    const moving = { x: 304, y: 300, width: 60, height: 60 };
    const snap = computeMoveSnap(moving, other, artboard, 6);
    expect(snap.dx).toBeCloseTo(-4, 6);
    expect(snap.dy).toBe(0);
    expect(snap.guides).toHaveLength(1);
    expect(snap.guides[0].orientation).toBe("vertical");
    expect(snap.guides[0].pos).toBe(300);
  });

  it("does not snap when outside threshold", () => {
    const moving = { x: 120, y: 130, width: 50, height: 50 };
    const snap = computeMoveSnap(moving, [], artboard, 6);
    expect(snap.dx).toBe(0);
    expect(snap.dy).toBe(0);
    expect(snap.guides).toHaveLength(0);
  });

  it("snaps resize handle edges to other object edges and artboard center", () => {
    const other = [{ x: 200, y: 100, width: 150, height: 100 }];
    const snap = computeResizeSnap({ x: 353, y: 484 }, other, artboard, 6);
    expect(snap.snapX).toBe(350);
    expect(snap.snapY).toBe(480);
    expect(snap.guides).toHaveLength(2);
  });
});
