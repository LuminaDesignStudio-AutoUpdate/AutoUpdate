import { describe, expect, it } from "vitest";
import { hexToHsv, hexToRgb, hsvToHex, normalizeHex, rgbToHex } from "../src/core/color";

describe("Color Conversion & Swatch Helpers", () => {
  it("normalizes 3-digit and 6-digit hex strings", () => {
    expect(normalizeHex("#abc")).toBe("#aabbcc");
    expect(normalizeHex("A855F7")).toBe("#a855f7");
    expect(normalizeHex("not-a-color")).toBeNull();
  });

  it("round-trips HEX <-> RGB <-> HSV accurately", () => {
    for (const hex of ["#a855f7", "#2ef2d6", "#ffffff", "#000000", "#ef4444", "#f59e0b"]) {
      const rgb = hexToRgb(hex);
      expect(rgbToHex(rgb.r, rgb.g, rgb.b)).toBe(hex);
      const hsv = hexToHsv(hex);
      expect(hsvToHex(hsv)).toBe(hex);
    }
  });
});
