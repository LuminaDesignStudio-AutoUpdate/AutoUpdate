import { describe, expect, it } from "vitest";
import {
  BITMAP_BRUSH_PRESETS,
  applyPressureCurve,
  clearSelectedPixels,
  combineSelectionMasks,
  compositeFloatingPixels,
  computePressureStrokeParams,
  computeSymmetryTransforms,
  createLassoSelectionMask,
  createMagicWandSelectionMask,
  extractSelectedPixels,
  extractSelectionContourSegments,
  floodFillRgba,
  getBrushPreset,
  hexToRgbaBytes,
  invertSelectionMask,
  paintStrokeSegment,
  paintStrokeSegmentWithSymmetry,
  parseOpacityDigitKey,
  stampBrushDab,
  stepBrushHardness,
  stepBrushSize,
  translateSelectionMask
} from "../src/core/bitmapEngine";

function makeRgba(width: number, height: number): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height * 4);
}

function getAlpha(data: Uint8ClampedArray, width: number, x: number, y: number): number {
  return data[(y * width + x) * 4 + 3];
}

function fillRectRgba(
  data: Uint8ClampedArray,
  width: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: [number, number, number, number]
) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const i = (y * width + x) * 4;
      data[i] = rgba[0];
      data[i + 1] = rgba[1];
      data[i + 2] = rgba[2];
      data[i + 3] = rgba[3];
    }
  }
}

describe("Bitmap Studio QoL v0.2.2", () => {
  describe("1. Brush Presets", () => {
    it("exposes all 6 built-in clean-room presets", () => {
      expect(BITMAP_BRUSH_PRESETS.map((p) => p.id)).toEqual([
        "hard-round",
        "soft-airbrush",
        "inking-pen",
        "flat-chisel",
        "textured-charcoal",
        "pixel-sharp"
      ]);
      expect(getBrushPreset("flat-chisel").aspect).toBeLessThan(0.5);
      expect(getBrushPreset("pixel-sharp").aliased).toBe(true);
      expect(getBrushPreset("soft-airbrush").hardness).toBeLessThan(0.25);
      expect(getBrushPreset("textured-charcoal").grain).toBeGreaterThan(0);
    });

    it("stamps Flat Chisel Marker as an elongated angled tip and Pixel/Sharp with crisp hard edges", () => {
      const w = 40;
      const h = 40;
      const chiselBuf = makeRgba(w, h);
      stampBrushDab(chiselBuf, w, h, 20, 20, 10, hexToRgbaBytes("#ff0000", 1), 0.92, false, {
        presetId: "flat-chisel",
        angleDeg: 0
      });
      // Along major axis (horizontal at angle 0), x=28 is inside, whereas vertically y=28 is outside
      expect(getAlpha(chiselBuf, w, 28, 20)).toBeGreaterThan(200);
      expect(getAlpha(chiselBuf, w, 20, 28)).toBe(0);

      const pixelBuf = makeRgba(w, h);
      stampBrushDab(pixelBuf, w, h, 20, 20, 4, hexToRgbaBytes("#00ff00", 1), 0.1, false, {
        presetId: "pixel-sharp"
      });
      // Pixel brush stays 100% crisp even if hardness < 1, and fills square corners
      expect(getAlpha(pixelBuf, w, 23, 23)).toBe(255);
    });
  });

  describe("2. Surface Pro 4 Stylus Pressure Curves & Eraser Pressure", () => {
    it("applies soft, linear, and firm curves monotonically", () => {
      const p = 0.5;
      const soft = applyPressureCurve(p, "soft");
      const linear = applyPressureCurve(p, "linear");
      const firm = applyPressureCurve(p, "firm");
      expect(soft).toBeGreaterThan(linear);
      expect(linear).toBeGreaterThan(firm);
      expect(applyPressureCurve(0, "firm")).toBe(0);
      expect(applyPressureCurve(1, "soft")).toBe(1);
    });

    it("scales size and opacity independently for pen and falls back to constant for mouse", () => {
      const penBoth = computePressureStrokeParams({
        baseRadius: 20,
        baseOpacity: 1,
        rawPressure: 0.25,
        isPen: true,
        pressureSize: true,
        pressureOpacity: true,
        pressureCurve: "linear",
        minSizeRatio: 0.2
      });
      expect(penBoth.radius).toBeCloseTo(20 * (0.2 + 0.8 * 0.25), 4);
      expect(penBoth.opacity).toBeCloseTo(0.1 + 0.9 * 0.25, 4);

      const mouseFallback = computePressureStrokeParams({
        baseRadius: 20,
        baseOpacity: 0.8,
        rawPressure: 0.1,
        isPen: false,
        pressureSize: true,
        pressureOpacity: true,
        pressureCurve: "firm",
        minSizeRatio: 0.1
      });
      expect(mouseFallback.radius).toBe(20);
      expect(mouseFallback.opacity).toBe(0.8);
    });

    it("supports stylus pressure on Eraser strokes", () => {
      const w = 40;
      const h = 40;
      const lightBuf = makeRgba(w, h);
      const heavyBuf = makeRgba(w, h);
      fillRectRgba(lightBuf, w, 0, 0, w, h, [0, 0, 0, 255]);
      fillRectRgba(heavyBuf, w, 0, 0, w, h, [0, 0, 0, 255]);

      paintStrokeSegment(lightBuf, w, h, 20, 20, 20, 20, {
        radius: 10,
        rgba: [0, 0, 0, 255],
        hardness: 1,
        erase: true,
        isPen: true,
        pressure0: 0.15,
        pressure1: 0.15,
        pressureSize: true,
        pressureOpacity: false,
        pressureCurve: "linear",
        minSizeRatio: 0.15
      });
      paintStrokeSegment(heavyBuf, w, h, 20, 20, 20, 20, {
        radius: 10,
        rgba: [0, 0, 0, 255],
        hardness: 1,
        erase: true,
        isPen: true,
        pressure0: 1,
        pressure1: 1,
        pressureSize: true,
        pressureOpacity: false,
        pressureCurve: "linear",
        minSizeRatio: 0.15
      });
      // At 7px from center, heavy press erases while light press leaves pixel untouched
      expect(getAlpha(heavyBuf, w, 27, 20)).toBe(0);
      expect(getAlpha(lightBuf, w, 27, 20)).toBe(255);
    });
  });

  describe("3. Adaptive Bracket Keys & Hardness Stepping", () => {
    it("steps brush size smoothly across size tiers and clamps cleanly", () => {
      expect(stepBrushSize(5, 1)).toBe(6);
      expect(stepBrushSize(12, 1)).toBe(14);
      expect(stepBrushSize(30, 1)).toBe(35);
      expect(stepBrushSize(100, 1)).toBe(110);
      expect(stepBrushSize(200, 1)).toBe(220);
      expect(stepBrushSize(1, -1)).toBe(1);
      expect(stepBrushSize(300, 1)).toBe(300);
      // Stepping up then down returns cleanly
      expect(stepBrushSize(stepBrushSize(10, 1), -1)).toBe(10);
    });

    it("steps hardness in 10% increments clamped to 0..1", () => {
      expect(stepBrushHardness(0.5, 1)).toBe(0.6);
      expect(stepBrushHardness(0.5, -1)).toBe(0.4);
      expect(stepBrushHardness(1.0, 1)).toBe(1.0);
      expect(stepBrushHardness(0.0, -1)).toBe(0.0);
    });
  });

  describe("5. Number-Key Opacity Hotkey Parser", () => {
    it("maps single digits 1..9 -> 10%..90% and 0 -> 100%", () => {
      const r3 = parseOpacityDigitKey(3, null, 0, 1000);
      expect(r3.opacity).toBeCloseTo(0.3, 4);
      const r0 = parseOpacityDigitKey(0, null, 0, 2000);
      expect(r0.opacity).toBeCloseTo(1.0, 4);
    });

    it("combines rapid two-digit entries within 450ms and resets afterwards", () => {
      const first = parseOpacityDigitKey(4, null, 0, 1000);
      expect(first.opacity).toBeCloseTo(0.4, 4);
      const second = parseOpacityDigitKey(5, first.nextPrevDigit, first.nextTimestamp, 1250);
      expect(second.opacity).toBeCloseTo(0.45, 4);
      expect(second.nextPrevDigit).toBeNull();

      // 0 then 5 -> 5%
      const z1 = parseOpacityDigitKey(0, null, 0, 3000);
      const z2 = parseOpacityDigitKey(5, z1.nextPrevDigit, z1.nextTimestamp, 3200);
      expect(z2.opacity).toBeCloseTo(0.05, 4);

      // Slow second press (> 450ms) starts a fresh single-digit entry
      const slow = parseOpacityDigitKey(7, first.nextPrevDigit, first.nextTimestamp, 2000);
      expect(slow.opacity).toBeCloseTo(0.7, 4);
    });
  });

  describe("6. Lasso & Magic Wand Raster Selection + Lift/Move + Clipping", () => {
    it("rasterizes a Lasso polygon, combines add/subtract/invert, and extracts contour segments", () => {
      const maskA = createLassoSelectionMask(32, 32, [
        { x: 4, y: 4 },
        { x: 14, y: 4 },
        { x: 14, y: 14 },
        { x: 4, y: 14 }
      ]);
      expect(maskA.bounds).not.toBeNull();
      expect(maskA.data[8 * 32 + 8]).toBe(255);
      expect(maskA.data[2 * 32 + 2]).toBe(0);

      const maskB = createLassoSelectionMask(32, 32, [
        { x: 10, y: 4 },
        { x: 20, y: 4 },
        { x: 20, y: 14 },
        { x: 10, y: 14 }
      ]);
      const added = combineSelectionMasks(maskA, maskB, "add");
      expect(added.data[8 * 32 + 6]).toBe(255);
      expect(added.data[8 * 32 + 18]).toBe(255);

      const subbed = combineSelectionMasks(added, maskB, "subtract");
      expect(subbed.data[8 * 32 + 6]).toBe(255);
      expect(subbed.data[8 * 32 + 18]).toBe(0);

      const inv = invertSelectionMask(maskA);
      expect(inv.data[8 * 32 + 8]).toBe(0);
      expect(inv.data[0]).toBe(255);

      const segs = extractSelectionContourSegments(maskA);
      expect(segs.length).toBeGreaterThan(0);
      expect(segs.length % 4).toBe(0);
    });

    it("Magic Wand selects contiguous similar pixels within tolerance and lifts/moves only selected pixels", () => {
      const w = 30;
      const h = 30;
      const buf = makeRgba(w, h);
      // Two separate red blocks + one blue block
      fillRectRgba(buf, w, 2, 2, 6, 6, [220, 40, 40, 255]);
      fillRectRgba(buf, w, 20, 2, 6, 6, [220, 40, 40, 255]);
      fillRectRgba(buf, w, 2, 16, 6, 6, [30, 60, 230, 255]);

      const wandMask = createMagicWandSelectionMask(buf, w, h, 4, 4, 24);
      expect(wandMask.bounds).toEqual({ x: 2, y: 2, width: 6, height: 6 });
      // Disconnected red block is not selected
      expect(wandMask.data[4 * w + 22]).toBe(0);

      // Lift and move selected block by (+8, +8)
      const { floating, remaining, hasPixels } = extractSelectedPixels(buf, w, h, wandMask);
      expect(hasPixels).toBe(true);
      expect(getAlpha(remaining, w, 4, 4)).toBe(0);
      expect(getAlpha(remaining, w, 22, 4)).toBe(255);
      const moved = compositeFloatingPixels(remaining, floating, w, h, 8, 8);
      expect(getAlpha(moved, w, 12, 12)).toBe(255);
      expect(getAlpha(moved, w, 22, 4)).toBe(255);

      // Translate mask matches moved block
      const shiftedMask = translateSelectionMask(wandMask, 8, 8);
      expect(shiftedMask.bounds).toEqual({ x: 10, y: 10, width: 6, height: 6 });

      // Clear selected pixels only clears inside mask
      const changed = clearSelectedPixels(moved, w, h, shiftedMask);
      expect(changed).toBe(true);
      expect(getAlpha(moved, w, 12, 12)).toBe(0);
      expect(getAlpha(moved, w, 22, 4)).toBe(255);
    });

    it("clips Brush and Fill Bucket operations strictly to the active selection mask", () => {
      const w = 24;
      const h = 24;
      const mask = createLassoSelectionMask(w, h, [
        { x: 4, y: 4 },
        { x: 12, y: 4 },
        { x: 12, y: 12 },
        { x: 4, y: 12 }
      ]);

      const brushBuf = makeRgba(w, h);
      paintStrokeSegment(brushBuf, w, h, 2, 8, 20, 8, {
        radius: 4,
        rgba: hexToRgbaBytes("#00aaff", 1),
        hardness: 1,
        selectionMask: mask
      });
      expect(getAlpha(brushBuf, w, 8, 8)).toBe(255);
      expect(getAlpha(brushBuf, w, 18, 8)).toBe(0);

      const fillBuf = makeRgba(w, h);
      const filled = floodFillRgba(fillBuf, w, h, 8, 8, hexToRgbaBytes("#ff00ff", 1), 10, mask);
      expect(filled).toBe(true);
      expect(getAlpha(fillBuf, w, 8, 8)).toBe(255);
      expect(getAlpha(fillBuf, w, 20, 20)).toBe(0);
    });
  });

  describe("7. Symmetry Mode (Vertical, Horizontal, Quad, Radial)", () => {
    it("computes accurate mirrored and radial coordinates", () => {
      const center = { x: 50, y: 50 };
      const pt = { x: 30, y: 40 };

      const vert = computeSymmetryTransforms("vertical", 6, center, pt);
      expect(vert).toEqual([
        { x: 30, y: 40 },
        { x: 70, y: 40 }
      ]);

      const horiz = computeSymmetryTransforms("horizontal", 6, center, pt);
      expect(horiz).toEqual([
        { x: 30, y: 40 },
        { x: 30, y: 60 }
      ]);

      const quad = computeSymmetryTransforms("quad", 6, center, pt);
      expect(quad).toHaveLength(4);
      expect(quad[3]).toEqual({ x: 70, y: 60 });

      const radial = computeSymmetryTransforms("radial", 6, center, { x: 70, y: 50 });
      expect(radial).toHaveLength(6);
      // Opposite spoke (index 3, 180 deg) should be at (30, 50)
      expect(radial[3].x).toBeCloseTo(30, 4);
      expect(radial[3].y).toBeCloseTo(50, 4);
    });

    it("mirrors Brush and Eraser strokes live across all active axes", () => {
      const w = 60;
      const h = 60;
      const buf = makeRgba(w, h);
      const sym = { mode: "vertical" as const, radialSpokes: 6, centerX: 0.5, centerY: 0.5 };

      paintStrokeSegmentWithSymmetry(
        buf,
        w,
        h,
        15,
        30,
        15,
        30,
        {
          radius: 4,
          rgba: hexToRgbaBytes("#2ef2d6", 1),
          hardness: 1
        },
        sym
      );
      expect(getAlpha(buf, w, 15, 30)).toBe(255);
      expect(getAlpha(buf, w, 45, 30)).toBe(255);

      // Symmetrical erase removes both sides
      paintStrokeSegmentWithSymmetry(
        buf,
        w,
        h,
        15,
        30,
        15,
        30,
        {
          radius: 5,
          rgba: [0, 0, 0, 255],
          hardness: 1,
          erase: true
        },
        sym
      );
      expect(getAlpha(buf, w, 15, 30)).toBe(0);
      expect(getAlpha(buf, w, 45, 30)).toBe(0);
    });
  });
});
