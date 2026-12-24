import { describe, expect, it } from "vitest";
import { createDefaultStyle, createRectPath } from "../src/core/shapes";
import { findSimilarPathIds } from "../src/core/selectSimilar";

describe("Select Similar (Ctrl+Alt+A)", () => {
  const base = createDefaultStyle();
  const greenBrown1 = createRectPath(10, 10, 40, 40, { ...base, fill: "#22c55e", stroke: "#78350f", strokeWidth: 2 });
  const greenBrown2 = createRectPath(60, 10, 40, 40, { ...base, fill: "#22C55E", stroke: "#78350F", strokeWidth: 4 });
  const greenNone = createRectPath(110, 10, 40, 40, { ...base, fill: "#22c55e", stroke: null, strokeWidth: 2 });
  const redBrown = createRectPath(160, 10, 40, 40, { ...base, fill: "#ef4444", stroke: "#78350f", strokeWidth: 2 });
  const hiddenGreen = {
    ...createRectPath(210, 10, 40, 40, { ...base, fill: "#22c55e", stroke: "#78350f", strokeWidth: 2 }),
    visible: false
  };
  const lockedGreen = {
    ...createRectPath(260, 10, 40, 40, { ...base, fill: "#22c55e", stroke: "#78350f", strokeWidth: 2 }),
    locked: true
  };
  const all = [greenBrown1, greenBrown2, greenNone, redBrown, hiddenGreen, lockedGreen];

  it("matches Fill & Stroke by default and skips hidden/locked shapes", () => {
    const matched = findSimilarPathIds(all, new Set([greenBrown1.id]), "fillAndStroke");
    expect(Array.from(matched).sort()).toEqual([greenBrown1.id, greenBrown2.id].sort());
  });

  it("supports Fill Color, Stroke Color, Stroke Weight, and Fill+Stroke+Weight modes", () => {
    const byFill = findSimilarPathIds(all, new Set([greenBrown1.id]), "fill");
    expect(byFill.size).toBe(3); // greenBrown1, greenBrown2, greenNone

    const byStroke = findSimilarPathIds(all, new Set([greenBrown1.id]), "stroke");
    expect(byStroke.size).toBe(3); // greenBrown1, greenBrown2, redBrown

    const byWeight = findSimilarPathIds(all, new Set([greenBrown1.id]), "strokeWeight");
    expect(Array.from(byWeight).sort()).toEqual([greenBrown1.id, redBrown.id].sort());

    const byAll = findSimilarPathIds(all, new Set([greenBrown1.id]), "fillStrokeWeight");
    expect(Array.from(byAll)).toEqual([greenBrown1.id]);
  });
});
