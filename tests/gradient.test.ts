import { describe, expect, it } from "vitest";
import {
  createDefaultGradient,
  gradientAngleDeg,
  gradientPointsToWorld,
  hexWithOpacity,
  reverseGradientStops,
  sampleGradientColor,
  setGradientAngleDeg,
  worldPointsToGradient
} from "../src/core/gradient";
import { createRectPath } from "../src/core/shapes";
function makeTestDoc(paths: import("../src/types/document").VectorPath[] = []): import("../src/types/document").DraftlineDocument {
  return {
    version: 1,
    name: "Test Doc",
    artboard: {
      id: "ab-1",
      name: "Artboard",
      presetId: "custom",
      width: 800,
      height: 600,
      dpi: 96,
      unit: "in",
      background: "#ffffff"
    },
    paths
  };
}
import { exportDocumentToSvg } from "../src/core/serializer";

describe("Linear & Radial Gradients", () => {
  it("computes and sets gradient angles, reverses stops, and converts coordinates", () => {
    const g = createDefaultGradient("#2ef2d6", "linear");
    expect(gradientAngleDeg(g)).toBe(0);

    const g90 = setGradientAngleDeg(g, 90);
    expect(gradientAngleDeg(g90)).toBe(90);

    const rev = reverseGradientStops(g);
    expect(rev.stops[0].color).toBe(g.stops[1].color);
    expect(rev.stops[1].color).toBe(g.stops[0].color);

    expect(hexWithOpacity("#ff0000", 0.5)).toBe("rgba(255, 0, 0, 0.5)");
    expect(hexWithOpacity("#00ff00", 1)).toBe("rgb(0, 255, 0)");

    const bounds = { x: 100, y: 200, width: 200, height: 100 };
    const world = gradientPointsToWorld(g, bounds);
    expect(world.start).toEqual({ x: 100, y: 250 });
    expect(world.end).toEqual({ x: 300, y: 250 });

    const back = worldPointsToGradient(world.start, world.end, bounds);
    expect(back.x1).toBeCloseTo(0, 4);
    expect(back.y1).toBeCloseTo(0.5, 4);
    expect(back.x2).toBeCloseTo(1, 4);
    expect(back.y2).toBeCloseTo(0.5, 4);

    const mid = sampleGradientColor(
      [
        { id: "a", offset: 0, color: "#000000", opacity: 1 },
        { id: "b", offset: 1, color: "#ffffff", opacity: 0 }
      ],
      0.5
    );
    expect(mid.color).toBe("#808080");
    expect(mid.opacity).toBeCloseTo(0.5, 2);
  });

  it("exports linearGradient and radialGradient definitions in SVG", () => {
    const doc = makeTestDoc();
    const r1 = createRectPath(20, 20, 120, 80, {
      fill: "#2ef2d6",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    });
    r1.fillGradient = createDefaultGradient("#ff0000", "linear");

    const r2 = createRectPath(160, 20, 120, 80, {
      fill: "#a855f7",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    });
    r2.fillGradient = createDefaultGradient("#0000ff", "radial");

    doc.paths = [r1, r2];
    const svg = exportDocumentToSvg(doc);
    expect(svg).toContain(`<linearGradient id="grad-${r1.id}"`);
    expect(svg).toContain(`fill="url(#grad-${r1.id})"`);
    expect(svg).toContain(`<radialGradient id="grad-${r2.id}"`);
    expect(svg).toContain(`fill="url(#grad-${r2.id})"`);
  });
});
