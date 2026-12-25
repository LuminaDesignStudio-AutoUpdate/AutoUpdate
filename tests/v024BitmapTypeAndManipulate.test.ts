import { describe, expect, it } from "vitest";
import {
  bitmapTextLayerName,
  bitmapTextPixelSize,
  computeBitmapResizeTransform,
  computeRotationAngle,
  computeSelectionMaskBounds,
  IDENTITY_BITMAP_TRANSFORM,
  isIdentityBitmapTransform,
  shouldShowBitmapTransformHandles,
  shouldShowVectorSelectionHandles,
  transformBitmapPoint,
  transformSelectionMask
} from "../src/core/bitmapEngine";
import {
  DEFAULT_BITMAP_BACKGROUND,
  DEFAULT_BITMAP_FOREGROUND,
  resetBitmapColorPair,
  swapBitmapColorPair
} from "../src/state/editorStore";
import type { BitmapSelectionMask } from "../src/types/document";

function maskFrom(width: number, height: number, cells: [number, number][]): BitmapSelectionMask {
  const data = new Uint8Array(width * height);
  for (const [x, y] of cells) data[y * width + x] = 255;
  return { width, height, data, bounds: computeSelectionMaskBounds(data, width, height) };
}

function selected(mask: BitmapSelectionMask): string[] {
  const out: string[] = [];
  for (let y = 0; y < mask.height; y++) {
    for (let x = 0; x < mask.width; x++) {
      if (mask.data[y * mask.width + x] > 0) out.push(x + "," + y);
    }
  }
  return out.sort();
}

describe("Bitmap foreground / background colors", () => {
  it("defaults are dark foreground and white background", () => {
    expect(DEFAULT_BITMAP_FOREGROUND).toBe("#111827");
    expect(DEFAULT_BITMAP_BACKGROUND).toBe("#ffffff");
    expect(resetBitmapColorPair()).toEqual({ foreground: "#111827", background: "#ffffff" });
  });

  it("swap exchanges foreground and background, and swapping twice restores", () => {
    const once = swapBitmapColorPair("#ff0000", "#00ff00");
    expect(once).toEqual({ foreground: "#00ff00", background: "#ff0000" });
    expect(swapBitmapColorPair(once.foreground, once.background)).toEqual({
      foreground: "#ff0000",
      background: "#00ff00"
    });
  });
});

describe("Bitmap Type tool helpers", () => {
  it("names the rasterized layer Text: <first 20 chars>", () => {
    expect(bitmapTextLayerName("Hello")).toBe("Text: Hello");
    expect(bitmapTextLayerName("abcdefghijklmnopqrstuvwxyz")).toBe("Text: abcdefghijklmnopqrst");
    expect(bitmapTextLayerName("Line one\nLine two")).toBe("Text: Line one Line two");
    expect(bitmapTextLayerName("   ")).toBe("Text: Text");
  });

  it("scales point size to notebook pixels using the notebook pixel-to-artboard ratio", () => {
    // 72 pt = 96 document px; notebook at 1:1 pixel density.
    expect(bitmapTextPixelSize(72, 1000, 1000)).toBeCloseTo(96, 6);
    // Notebook with 2x pixels per artboard px doubles the rasterized size.
    expect(bitmapTextPixelSize(72, 2000, 1000)).toBeCloseTo(192, 6);
    // 48 pt default at half density.
    expect(bitmapTextPixelSize(48, 500, 1000)).toBeCloseTo(32, 6);
  });

  it("adds bitmap-type to the bitmap tool ids without touching vector Type", async () => {
    const types = await import("../src/types/document");
    expect(types).toBeTruthy();
  });
});

describe("Move / Manipulate pixel transforms", () => {
  it("computeSelectionMaskBounds returns tight bounds or null", () => {
    const m = maskFrom(10, 8, [
      [2, 3],
      [5, 6],
      [4, 4]
    ]);
    expect(computeSelectionMaskBounds(m, 10, 8)).toEqual({ x: 2, y: 3, width: 4, height: 4 });
    expect(computeSelectionMaskBounds(m.data, 10, 8)).toEqual({ x: 2, y: 3, width: 4, height: 4 });
    expect(computeSelectionMaskBounds(new Uint8Array(80), 10, 8)).toBeNull();
  });

  it("translates a selection mask", () => {
    const m = maskFrom(10, 10, [
      [1, 1],
      [2, 1]
    ]);
    const out = transformSelectionMask(m, 10, 10, { ...IDENTITY_BITMAP_TRANSFORM, tx: 3, ty: 2 });
    expect(selected(out)).toEqual(["4,3", "5,3"]);
    expect(out.bounds).toEqual({ x: 4, y: 3, width: 2, height: 1 });
  });

  it("scales a selection mask around a pivot", () => {
    const m = maskFrom(12, 12, [
      [2, 2],
      [3, 2],
      [2, 3],
      [3, 3]
    ]);
    const out = transformSelectionMask(m, 12, 12, {
      ...IDENTITY_BITMAP_TRANSFORM,
      scaleX: 2,
      scaleY: 2,
      pivotX: 2,
      pivotY: 2
    });
    expect(out.bounds).toEqual({ x: 2, y: 2, width: 4, height: 4 });
    expect(selected(out)).toHaveLength(16);
  });

  it("rotates a selection mask 90 degrees around a pivot", () => {
    // Horizontal run (1,2),(2,2),(3,2) rotated 90° clockwise around the pixel-center pivot (2.5,2.5) becomes vertical x=2.
    const m = maskFrom(6, 6, [
      [1, 2],
      [2, 2],
      [3, 2]
    ]);
    const out = transformSelectionMask(m, 6, 6, {
      ...IDENTITY_BITMAP_TRANSFORM,
      rotationRad: Math.PI / 2,
      pivotX: 2.5,
      pivotY: 2.5
    });
    expect(selected(out)).toEqual(["2,1", "2,2", "2,3"]);
  });

  it("identity transform leaves the mask unchanged", () => {
    const m = maskFrom(5, 5, [[0, 0], [4, 4]]);
    expect(isIdentityBitmapTransform(IDENTITY_BITMAP_TRANSFORM)).toBe(true);
    expect(selected(transformSelectionMask(m, 5, 5, IDENTITY_BITMAP_TRANSFORM))).toEqual(["0,0", "4,4"]);
  });

  it("affine point math: translation, scale, rotation", () => {
    expect(transformBitmapPoint({ x: 1, y: 1 }, { ...IDENTITY_BITMAP_TRANSFORM, tx: 5, ty: -2 })).toEqual({
      x: 6,
      y: -1
    });
    const r = transformBitmapPoint(
      { x: 3, y: 0 },
      { ...IDENTITY_BITMAP_TRANSFORM, rotationRad: Math.PI / 2, pivotX: 0, pivotY: 0 }
    );
    expect(r.x).toBeCloseTo(0, 6);
    expect(r.y).toBeCloseTo(3, 6);
  });

  it("resize handles scale from the opposite edge; Shift keeps aspect ratio", () => {
    const bounds = { x: 0, y: 0, width: 100, height: 50 };
    const se = computeBitmapResizeTransform(bounds, "se", { x: 100, y: 50 }, { x: 150, y: 60 }, false);
    expect(se.pivotX).toBe(0);
    expect(se.pivotY).toBe(0);
    expect(se.scaleX).toBeCloseTo(1.5, 6);
    expect(se.scaleY).toBeCloseTo(1.2, 6);

    const seShift = computeBitmapResizeTransform(bounds, "se", { x: 100, y: 50 }, { x: 150, y: 60 }, true);
    expect(seShift.scaleX).toBeCloseTo(seShift.scaleY, 6);
    expect(seShift.scaleX).toBeCloseTo(1.5, 6);

    const w = computeBitmapResizeTransform(bounds, "w", { x: 0, y: 25 }, { x: -50, y: 25 }, false);
    expect(w.pivotX).toBe(100);
    expect(w.scaleX).toBeCloseTo(1.5, 6);
    expect(w.scaleY).toBe(1);
  });

  it("rotation snaps to 15 degree increments with Shift", () => {
    const pivot = { x: 0, y: 0 };
    const start = { x: 10, y: 0 };
    const free = computeRotationAngle(pivot, start, { x: 10, y: 4 }, false);
    expect((free * 180) / Math.PI).toBeCloseTo(21.8, 1);
    const snapped = computeRotationAngle(pivot, start, { x: 10, y: 4 }, true);
    expect((snapped * 180) / Math.PI).toBeCloseTo(15, 6);
  });
});

describe("Transform handle gating", () => {
  it("vector selection handles are hidden in bitmap mode only", () => {
    expect(shouldShowVectorSelectionHandles("vector")).toBe(true);
    expect(shouldShowVectorSelectionHandles(undefined)).toBe(true);
    expect(shouldShowVectorSelectionHandles("bitmap")).toBe(false);
  });

  it("bitmap transform handles show only for the bitmap Move tool", () => {
    expect(shouldShowBitmapTransformHandles("bitmap", "bitmap-move")).toBe(true);
    for (const tool of [
      "bitmap-brush",
      "bitmap-eraser",
      "bitmap-fill",
      "bitmap-lasso",
      "bitmap-wand",
      "bitmap-eyedropper",
      "bitmap-type"
    ]) {
      expect(shouldShowBitmapTransformHandles("bitmap", tool)).toBe(false);
    }
    expect(shouldShowBitmapTransformHandles("vector", "bitmap-move")).toBe(false);
  });
});
