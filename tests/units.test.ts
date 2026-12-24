import { describe, expect, it } from "vitest";
import {
  formatSvgLength,
  formatUnit,
  MM_PER_INCH,
  normalizeUnit,
  PX_PER_INCH,
  PX_PER_MM,
  pxToUnit,
  pxToUnitInput,
  unitToPx
} from "../src/core/units";
import { createEmptyDocument } from "../src/core/presets";
import { deserializeProjectJson, exportDocumentToSvg } from "../src/core/serializer";

describe("Measurement units (in / mm)", () => {
  it("converts accurately between px, inches, and millimeters at 96 px/in", () => {
    expect(PX_PER_INCH).toBe(96);
    expect(pxToUnit(96, "in")).toBeCloseTo(1, 8);
    expect(pxToUnit(96, "mm")).toBeCloseTo(MM_PER_INCH, 8);
    expect(unitToPx(2.5, "in")).toBeCloseTo(240, 8);
    expect(unitToPx(25.4, "mm")).toBeCloseTo(96, 8);
    expect(pxToUnit(unitToPx(63.5, "mm"), "mm")).toBeCloseTo(63.5, 8);
    expect(PX_PER_MM).toBeCloseTo(96 / 25.4, 8);
  });

  it("formats readable unit strings and input values", () => {
    expect(formatUnit(240, "in")).toBe("2.50 in");
    expect(formatUnit(240, "mm")).toBe("63.5 mm");
    expect(formatUnit(24, "in")).toBe("0.25 in");
    expect(formatUnit(24, "mm")).toBe("6.4 mm");
    expect(pxToUnitInput(12, "in")).toBe(0.125);
    expect(formatSvgLength(960, "in")).toBe("10in");
    expect(formatSvgLength(960, "mm")).toBe("254mm");
  });

  it("exports SVG with physical in and mm width/height and 96-px/in viewBox", () => {
    const doc = createEmptyDocument("tshirt-standard"); // 12 x 16 in = 1152 x 1536 px
    const svgIn = exportDocumentToSvg(doc);
    expect(svgIn).toContain('width="12in" height="16in" viewBox="0 0 1152 1536"');

    const docMm = { ...doc, artboard: { ...doc.artboard, unit: "mm" as const } };
    const svgMm = exportDocumentToSvg(docMm);
    expect(svgMm).toContain('width="304.8mm" height="406.4mm" viewBox="0 0 1152 1536"');
  });

  it("defaults legacy .draftline.json files without a valid unit to inches", () => {
    expect(normalizeUnit("mm")).toBe("mm");
    expect(normalizeUnit("in")).toBe("in");
    expect(normalizeUnit("px")).toBe("in");
    expect(normalizeUnit(undefined)).toBe("in");

    const raw = JSON.stringify({
      version: 1,
      name: "Legacy",
      artboard: { id: "a1", name: "Old", presetId: "logo-square", width: 960, height: 960, dpi: 300, unit: "px", background: "#fff" },
      paths: []
    });
    const loaded = deserializeProjectJson(raw);
    expect(loaded.artboard.unit).toBe("in");
  });
});
