import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/presets";
import {
  deserializeProjectJson,
  exportDocumentToSvg,
  serializeProjectJson
} from "../src/core/serializer";
import { unitToPx } from "../src/core/units";
import { MAX_ARTBOARD_IN, MAX_ARTBOARD_MM, MAX_ARTBOARD_PX, MIN_ZOOM } from "../src/state/editorStore";
import { computeClippedGridRange } from "../src/render/canvasRenderer";

describe("Custom Artboard Dimensions (in / mm) & Large-Format Guardrails", () => {
  it("exports exact physical inches and round-trips .draftline.json", () => {
    const doc = createEmptyDocument("logo-square");
    doc.artboard.presetId = "custom";
    doc.artboard.name = "Custom 24 × 36 in";
    doc.artboard.unit = "in";
    doc.artboard.width = unitToPx(24, "in");
    doc.artboard.height = unitToPx(36, "in");

    const svg = exportDocumentToSvg(doc);
    expect(svg).toContain('width="24in"');
    expect(svg).toContain('height="36in"');

    const restored = deserializeProjectJson(serializeProjectJson(doc));
    expect(restored.artboard.presetId).toBe("custom");
    expect(restored.artboard.width).toBe(24 * 96);
    expect(restored.artboard.height).toBe(36 * 96);
  });

  it("exports exact physical millimeters when unit is mm", () => {
    const doc = createEmptyDocument("logo-square");
    doc.artboard.presetId = "custom";
    doc.artboard.unit = "mm";
    doc.artboard.width = unitToPx(600, "mm");
    doc.artboard.height = unitToPx(900, "mm");

    const svg = exportDocumentToSvg(doc);
    expect(svg).toContain('width="600mm"');
    expect(svg).toContain('height="900mm"');
  });

  it("supports up to 2,500 × 2,500 in (63,500 × 63,500 mm) and 0.2% zoom floor", () => {
    expect(MAX_ARTBOARD_IN).toBe(2500);
    expect(MAX_ARTBOARD_MM).toBe(63500);
    expect(MAX_ARTBOARD_PX).toBe(240000);
    expect(MIN_ZOOM).toBe(0.002);
    expect(unitToPx(2500, "in")).toBe(240000);
    expect(Math.round(unitToPx(63500, "mm"))).toBe(240000);
  });

  it("clips drawGrid to visible viewport bounds on a 2,500-inch artboard at 100% zoom", () => {
    // 2,500 x 2,500 in = 240,000 x 240,000 px artboard, viewed through a 1200x800 screen at 100% zoom
    const range = computeClippedGridRange(
      240000,
      240000,
      24,
      1.0,
      5000,
      5000,
      6200,
      5800
    );
    // Unclipped would draw 20,000 lines; clipped draws only ~84 visible lines!
    expect(range.lineCount).toBeLessThan(120);
    expect(range.lineCount).toBeGreaterThan(50);
  });
});
