import { describe, expect, it } from "vitest";
import {
  computeResizeTransform,
  computeShapeDrag,
  type ResizeHandleId
} from "../src/core/transformMath";
import type { Rect } from "../src/types/document";

// Start bounds: x 100..300 (w 200), y 100..200 (h 100). Center (200, 150).
const B: Rect = { x: 100, y: 100, width: 200, height: 100 };
const none = { shift: false, alt: false };
const shift = { shift: true, alt: false };
const alt = { shift: false, alt: true };
const both = { shift: true, alt: true };

const r = (b: Rect) => [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 1e6) / 1e6);

describe("bounding-box resize — corner handle (se)", () => {
  // Drag se corner from (300,200) to (400, 230)
  const p = { x: 400, y: 230 };

  it("default: opposite corner (nw) anchored", () => {
    const t = computeResizeTransform(B, "se", p, none);
    expect(t.origin).toEqual({ x: 100, y: 100 });
    expect(r(t.bounds)).toEqual([100, 100, 300, 130]);
  });

  it("Shift: proportional, nw anchored", () => {
    const t = computeResizeTransform(B, "se", p, shift);
    expect(t.origin).toEqual({ x: 100, y: 100 });
    expect(t.sx).toBeCloseTo(t.sy);
    expect(t.sx).toBeCloseTo(1.5); // max(300/200, 130/100)
    expect(r(t.bounds)).toEqual([100, 100, 300, 150]);
  });

  it("Alt: scales from center", () => {
    const t = computeResizeTransform(B, "se", p, alt);
    expect(t.origin).toEqual({ x: 200, y: 150 });
    expect(t.sx).toBeCloseTo(2); // (400-200)/100
    expect(t.sy).toBeCloseTo(1.6); // (230-150)/50
    expect(r(t.bounds)).toEqual([0, 70, 400, 160]);
  });

  it("Shift+Alt: proportional from center", () => {
    const t = computeResizeTransform(B, "se", p, both);
    expect(t.origin).toEqual({ x: 200, y: 150 });
    expect(t.sx).toBeCloseTo(2);
    expect(t.sy).toBeCloseTo(2);
    expect(r(t.bounds)).toEqual([0, 50, 400, 200]);
  });

  it("Alt keeps the center fixed for every corner handle", () => {
    const corners: [ResizeHandleId, { x: number; y: number }][] = [
      ["nw", { x: 40, y: 60 }],
      ["ne", { x: 360, y: 60 }],
      ["sw", { x: 40, y: 240 }],
      ["se", { x: 360, y: 240 }]
    ];
    for (const [h, pt] of corners) {
      for (const mods of [alt, both]) {
        const b = computeResizeTransform(B, h, pt, mods).bounds;
        expect(b.x + b.width / 2).toBeCloseTo(200);
        expect(b.y + b.height / 2).toBeCloseTo(150);
      }
    }
  });
});

describe("bounding-box resize — edge handle (e)", () => {
  const p = { x: 350, y: 999 }; // y ignored for an east handle

  it("default: opposite edge (w) anchored, height unchanged", () => {
    const t = computeResizeTransform(B, "e", p, none);
    expect(r(t.bounds)).toEqual([100, 100, 250, 100]);
  });

  it("Shift: proportional, west edge anchored, vertically centered", () => {
    const t = computeResizeTransform(B, "e", p, shift);
    expect(t.sx).toBeCloseTo(1.25);
    expect(t.sy).toBeCloseTo(1.25);
    expect(r(t.bounds)).toEqual([100, 87.5, 250, 125]);
  });

  it("Alt: scales from center on x only", () => {
    const t = computeResizeTransform(B, "e", p, alt);
    expect(t.sx).toBeCloseTo(1.5); // (350-200)/100
    expect(r(t.bounds)).toEqual([50, 100, 300, 100]);
  });

  it("Shift+Alt: proportional from center", () => {
    const t = computeResizeTransform(B, "e", p, both);
    expect(t.sx).toBeCloseTo(1.5);
    expect(t.sy).toBeCloseTo(1.5);
    expect(r(t.bounds)).toEqual([50, 75, 300, 150]);
  });
});

describe("bounding-box resize — edge handle (n)", () => {
  const p = { x: -5, y: 50 }; // drag top edge up by 50

  it("default: bottom anchored", () => {
    expect(r(computeResizeTransform(B, "n", p, none).bounds)).toEqual([100, 50, 200, 150]);
  });

  it("Shift: proportional, bottom anchored, horizontally centered", () => {
    expect(r(computeResizeTransform(B, "n", p, shift).bounds)).toEqual([50, 50, 300, 150]);
  });

  it("Alt: from center on y only", () => {
    expect(r(computeResizeTransform(B, "n", p, alt).bounds)).toEqual([100, 50, 200, 200]);
  });

  it("Shift+Alt: proportional from center", () => {
    expect(r(computeResizeTransform(B, "n", p, both).bounds)).toEqual([0, 50, 400, 200]);
  });
});

describe("resize flip / collapse guards", () => {
  it("dragging past the anchor flips with a minimum scale", () => {
    const t = computeResizeTransform(B, "e", { x: 100, y: 0 }, none);
    expect(Math.abs(t.sx)).toBeGreaterThan(0);
  });
});

describe("shape creation — rectangle", () => {
  const start = { x: 100, y: 100 };
  const cur = { x: 160, y: 130 };

  it("default: corner to corner", () => {
    const g = computeShapeDrag("rect", start, cur, none);
    expect([g.x, g.y, g.width, g.height]).toEqual([100, 100, 60, 30]);
  });

  it("Shift: square", () => {
    const g = computeShapeDrag("rect", start, cur, shift);
    expect([g.x, g.y, g.width, g.height]).toEqual([100, 100, 60, 60]);
  });

  it("Alt: from center", () => {
    const g = computeShapeDrag("rect", start, cur, alt);
    expect([g.x, g.y, g.width, g.height]).toEqual([40, 70, 120, 60]);
  });

  it("Shift+Alt: square from center", () => {
    const g = computeShapeDrag("rect", start, cur, both);
    expect([g.x, g.y, g.width, g.height]).toEqual([40, 40, 120, 120]);
  });

  it("Alt works when dragging up-left", () => {
    const g = computeShapeDrag("ellipse", start, { x: 80, y: 90 }, alt);
    expect([g.x, g.y, g.width, g.height]).toEqual([80, 90, 40, 20]);
  });
});

describe("shape creation — line", () => {
  const start = { x: 100, y: 100 };

  it("default", () => {
    const g = computeShapeDrag("line", start, { x: 150, y: 120 }, none);
    expect(g.start).toEqual(start);
    expect(g.end).toEqual({ x: 150, y: 120 });
  });

  it("Shift: snaps to 45° increments", () => {
    const g = computeShapeDrag("line", start, { x: 150, y: 105 }, shift);
    expect(g.end.y).toBeCloseTo(100);
    expect(g.end.x).toBeCloseTo(100 + Math.hypot(50, 5));
  });

  it("Alt: from center", () => {
    const g = computeShapeDrag("line", start, { x: 150, y: 120 }, alt);
    expect(g.start).toEqual({ x: 50, y: 80 });
    expect(g.end).toEqual({ x: 150, y: 120 });
  });

  it("Shift+Alt: 45° line from center", () => {
    const g = computeShapeDrag("line", start, { x: 150, y: 140 }, both);
    const half = Math.hypot(50, 40) / Math.SQRT2;
    expect(g.start.x).toBeCloseTo(100 - half);
    expect(g.start.y).toBeCloseTo(100 - half);
    expect(g.end.x).toBeCloseTo(100 + half);
    expect(g.end.y).toBeCloseTo(100 + half);
  });
});
