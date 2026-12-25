import { describe, expect, it } from "vitest";
import {
  applyBitmapAdjustmentsToRgba,
  applyBrightnessContrast,
  applyExposure,
  applyHsl,
  applyLevels,
  DEFAULT_BITMAP_ADJUSTMENTS,
  isNeutralAdjustments
} from "../src/core/bitmapAdjustments";
import {
  addLayerMask,
  applyRetouchDab,
  compositePageLayers,
  computeBitmapAlignDelta,
  computeCroppedNotebookPath,
  createBitmapNotebook,
  createEllipseSelectionMask,
  createRectSelectionMask,
  deleteLayerMask,
  duplicatePageLayer,
  featherSelectionMask,
  flattenPageLayers,
  flipLayerRgba,
  mergePageLayerDown,
  stampCloneDab,
  stampHealDab,
  toggleLayerMask
} from "../src/core/bitmapEngine";
import {
  createHistory,
  getHistoryEntries,
  jumpToHistoryIndex,
  pushHistory,
  redoHistory,
  undoHistory
} from "../src/core/history";
import { createRectPath } from "../src/core/shapes";

function makeSolidRgba(w: number, h: number, r: number, g: number, b: number, a = 255): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  }
  return buf;
}

describe("Proposal 7: Bitmap Color & Tone Adjustments", () => {
  it("treats default parameters as neutral and returns an exact identity copy", () => {
    expect(isNeutralAdjustments(DEFAULT_BITMAP_ADJUSTMENTS)).toBe(true);
    const src = makeSolidRgba(4, 4, 120, 80, 200, 180);
    const out = applyBitmapAdjustmentsToRgba(src, 4, 4, DEFAULT_BITMAP_ADJUSTMENTS);
    expect(Array.from(out)).toEqual(Array.from(src));
  });

  it("shifts brightness and contrast predictably and preserves alpha", () => {
    const src = makeSolidRgba(2, 2, 100, 100, 100, 210);
    const brighter = applyBrightnessContrast(src, 50, 0);
    expect(brighter[0]).toBeGreaterThan(150);
    expect(brighter[3]).toBe(210);

    const darker = applyBrightnessContrast(src, -50, 0);
    expect(darker[0]).toBeLessThan(50);

    const highContrast = applyBrightnessContrast(makeSolidRgba(1, 1, 200, 50, 128, 255), 0, 60);
    expect(highContrast[0]).toBeGreaterThan(200);
    expect(highContrast[1]).toBeLessThan(50);
  });

  it("applies exposure in EV stops (+1 doubles, -1 halves)", () => {
    const src = makeSolidRgba(1, 1, 80, 60, 40, 255);
    const plus1 = applyExposure(src, 1);
    expect(plus1[0]).toBe(160);
    expect(plus1[1]).toBe(120);
    expect(plus1[2]).toBe(80);

    const minus1 = applyExposure(src, -1);
    expect(minus1[0]).toBe(40);
    expect(minus1[1]).toBe(30);
    expect(minus1[2]).toBe(20);
  });

  it("applies Hue, Saturation, and Lightness accurately", () => {
    // Pure red shifted +120 deg -> pure green
    const red = makeSolidRgba(1, 1, 255, 0, 0, 255);
    const shifted = applyHsl(red, 120, 0, 0);
    expect(shifted[0]).toBeLessThanOrEqual(2);
    expect(shifted[1]).toBeGreaterThanOrEqual(253);
    expect(shifted[2]).toBeLessThanOrEqual(2);

    // Saturation -100 desaturates to neutral gray
    const desat = applyHsl(red, 0, -100, 0);
    expect(desat[0]).toBe(desat[1]);
    expect(desat[1]).toBe(desat[2]);

    // Lightness +50 brightens mid-gray
    const light = applyHsl(makeSolidRgba(1, 1, 100, 100, 100, 255), 0, 0, 50);
    expect(light[0]).toBeGreaterThan(150);
  });

  it("applies Levels black/white clip points and gamma", () => {
    const buf = new Uint8ClampedArray([
      20, 20, 20, 255,
      128, 128, 128, 255,
      230, 230, 230, 255
    ]);
    const out = applyLevels(buf, 30, 1.0, 220);
    expect(out[0]).toBe(0); // <= black point clips to 0
    expect(out[8]).toBe(255); // >= white point clips to 255

    const brightGamma = applyLevels(makeSolidRgba(1, 1, 128, 128, 128, 255), 0, 2.0, 255);
    expect(brightGamma[0]).toBeGreaterThan(160);
  });

  it("respects active pixel selection mask when applying adjustments", () => {
    const src = makeSolidRgba(4, 4, 100, 100, 100, 255);
    const mask = createRectSelectionMask(4, 4, { x: 0, y: 0, width: 2, height: 2 });
    const out = applyBitmapAdjustmentsToRgba(
      src,
      4,
      4,
      { ...DEFAULT_BITMAP_ADJUSTMENTS, exposure: 1 },
      mask
    );
    // Inside (0,0) -> doubled to 200
    expect(out[0]).toBe(200);
    // Outside (3,3) -> untouched at 100
    const idxOut = (3 * 4 + 3) * 4;
    expect(out[idxOut]).toBe(100);
  });
});

describe("Proposal 7: Marquee Selection & Feathering", () => {
  it("creates rectangular selection masks with exact bounds", () => {
    const mask = createRectSelectionMask(20, 20, { x: 4, y: 5, width: 8, height: 6 });
    expect(mask.bounds).toEqual({ x: 4, y: 5, width: 8, height: 6 });
    expect(mask.data[5 * 20 + 4]).toBe(255);
    expect(mask.data[4 * 20 + 4]).toBe(0);
    expect(mask.data[10 * 20 + 11]).toBe(255);
    expect(mask.data[11 * 20 + 11]).toBe(0);
  });

  it("creates elliptical selection masks (center inside, corners outside)", () => {
    const mask = createEllipseSelectionMask(20, 20, { x: 2, y: 2, width: 16, height: 16 });
    expect(mask.bounds).not.toBeNull();
    expect(mask.data[10 * 20 + 10]).toBe(255); // center
    expect(mask.data[2 * 20 + 2]).toBe(0); // bounding-box corner
  });

  it("feathers hard selection edges into smooth intermediate alpha values", () => {
    const hard = createRectSelectionMask(40, 40, { x: 10, y: 10, width: 20, height: 20 });
    const soft = featherSelectionMask(hard, 3);
    expect(soft.bounds).not.toBeNull();
    // Edge pixel just outside original rect (9, 20) should now have partial alpha (0 < a < 255)
    const edgeAlpha = soft.data[20 * 40 + 9];
    expect(edgeAlpha).toBeGreaterThan(0);
    expect(edgeAlpha).toBeLessThan(255);
    // Deep interior center remains opaque
    expect(soft.data[20 * 40 + 20]).toBe(255);
  });
});

describe("Proposal 7: Retouch & Clone/Heal Pixel Operations", () => {
  it("clones source pixels to destination with stampCloneDab", () => {
    const dst = makeSolidRgba(16, 16, 0, 0, 0, 255);
    const src = makeSolidRgba(16, 16, 200, 100, 50, 255);
    stampCloneDab(dst, src, 16, 16, 8, 8, 4, 4, { radius: 3, hardness: 1, opacity: 1 });
    const center = (8 * 16 + 8) * 4;
    expect(dst[center]).toBe(200);
    expect(dst[center + 1]).toBe(100);
    expect(dst[center + 2]).toBe(50);
  });

  it("heals destination while adapting to destination tone with stampHealDab", () => {
    const dst = makeSolidRgba(16, 16, 60, 60, 60, 255);
    const src = makeSolidRgba(16, 16, 180, 180, 180, 255);
    // Add a texture spike at source center
    const srcCenter = (4 * 16 + 4) * 4;
    src[srcCenter] = 220;
    src[srcCenter + 1] = 220;
    src[srcCenter + 2] = 220;
    stampHealDab(dst, src, 16, 16, 8, 8, 4, 4, { radius: 3, hardness: 1, opacity: 1 });
    const dstCenter = (8 * 16 + 8) * 4;
    // Should preserve destination tone (~60) + source high-frequency detail (~+40), not raw 220
    expect(dst[dstCenter]).toBeGreaterThan(75);
    expect(dst[dstCenter]).toBeLessThan(140);
  });

  it("lightens on dodge and darkens on burn via applyRetouchDab", () => {
    const bufDodge = makeSolidRgba(12, 12, 100, 100, 100, 255);
    applyRetouchDab(bufDodge, 12, 12, 6, 6, 6, 6, "dodge", { radius: 3, hardness: 1, strength: 0.8 });
    expect(bufDodge[(6 * 12 + 6) * 4]).toBeGreaterThan(100);

    const bufBurn = makeSolidRgba(12, 12, 100, 100, 100, 255);
    applyRetouchDab(bufBurn, 12, 12, 6, 6, 6, 6, "burn", { radius: 3, hardness: 1, strength: 0.8 });
    expect(bufBurn[(6 * 12 + 6) * 4]).toBeLessThan(100);
  });
});

describe("Proposal 7: Layer Operations, Layer Masks & Flip", () => {
  it("duplicates, merges down, and flattens notebook layers cleanly", () => {
    const nb = createBitmapNotebook({ name: "Sketch", pixelWidth: 64, pixelHeight: 64 });
    const baseLayer = nb.pages[0].layers[0];
    const duped = duplicatePageLayer(nb, baseLayer.id);
    expect(duped.pages[0].layers).toHaveLength(2);
    expect(duped.pages[0].layers[1].name).toContain("Copy");

    const topId = duped.pages[0].layers[1].id;
    const merged = mergePageLayerDown(duped, topId, "data:image/png;base64,MERGED");
    expect(merged.pages[0].layers).toHaveLength(1);
    expect(merged.pages[0].layers[0].imageDataUrl).toBe("data:image/png;base64,MERGED");

    const duped2 = duplicatePageLayer(merged, merged.pages[0].layers[0].id);
    expect(duped2.pages[0].layers).toHaveLength(2);
    const flattened = flattenPageLayers(duped2, "data:image/png;base64,FLAT");
    expect(flattened.pages[0].layers).toHaveLength(1);
    expect(flattened.pages[0].layers[0].name).toBe("Flattened Layer");
    expect(flattened.pages[0].layers[0].imageDataUrl).toBe("data:image/png;base64,FLAT");
  });

  it("adds, toggles, and deletes non-destructive layer masks and composites mask luminance", () => {
    const nb = createBitmapNotebook({ name: "Masked", pixelWidth: 4, pixelHeight: 4 });
    const layerId = nb.pages[0].layers[0].id;
    const withMask = addLayerMask(nb, layerId);
    expect(withMask.pages[0].layers[0].maskDataUrl).toBe("");
    expect(withMask.pages[0].layers[0].maskEnabled).toBe(true);

    const toggledOff = toggleLayerMask(withMask, layerId);
    expect(toggledOff.pages[0].layers[0].maskEnabled).toBe(false);

    const deleted = deleteLayerMask(toggledOff, layerId);
    expect(deleted.pages[0].layers[0].maskDataUrl).toBeUndefined();
    expect(deleted.pages[0].layers[0].maskEnabled).toBeUndefined();

    // Composite with a 50% gray mask vs disabled mask
    const layerPixels = makeSolidRgba(2, 2, 200, 0, 0, 255);
    const halfMask = makeSolidRgba(2, 2, 128, 128, 128, 255);
    const maskedOut = compositePageLayers(
      [{ data: layerPixels, visible: true, opacity: 1, blendMode: "source-over", maskData: halfMask, maskEnabled: true }],
      2,
      2
    );
    expect(maskedOut[3]).toBeGreaterThanOrEqual(126);
    expect(maskedOut[3]).toBeLessThanOrEqual(130);

    const unmaskedOut = compositePageLayers(
      [{ data: layerPixels, visible: true, opacity: 1, blendMode: "source-over", maskData: halfMask, maskEnabled: false }],
      2,
      2
    );
    expect(unmaskedOut[3]).toBe(255);
  });

  it("flips RGBA pixel buffers horizontally and vertically", () => {
    const buf = new Uint8ClampedArray([
      10, 0, 0, 255, 20, 0, 0, 255,
      30, 0, 0, 255, 40, 0, 0, 255
    ]);
    const fh = flipLayerRgba(buf, 2, 2, "horizontal");
    expect([fh[0], fh[4], fh[8], fh[12]]).toEqual([20, 10, 40, 30]);
    const fv = flipLayerRgba(buf, 2, 2, "vertical");
    expect([fv[0], fv[4], fv[8], fv[12]]).toEqual([30, 40, 10, 20]);
  });
});

describe("Proposal 7: Bitmap Align & Crop Math", () => {
  it("computes exact pixel deltas for all 6 align operations", () => {
    const b = { x: 20, y: 30, width: 40, height: 20 };
    expect(computeBitmapAlignDelta(b, 100, 100, "left")).toEqual({ dx: -20, dy: 0 });
    expect(computeBitmapAlignDelta(b, 100, 100, "centerH")).toEqual({ dx: 10, dy: 0 });
    expect(computeBitmapAlignDelta(b, 100, 100, "right")).toEqual({ dx: 40, dy: 0 });
    expect(computeBitmapAlignDelta(b, 100, 100, "top")).toEqual({ dx: 0, dy: -30 });
    expect(computeBitmapAlignDelta(b, 100, 100, "centerV")).toEqual({ dx: 0, dy: 10 });
    expect(computeBitmapAlignDelta(b, 100, 100, "bottom")).toEqual({ dx: 0, dy: 50 });
  });

  it("crops notebook world bounds proportionally to the pixel crop rect", () => {
    const nb = createBitmapNotebook({ name: "CropNB", pixelWidth: 200, pixelHeight: 200 });
    const nbPath = createRectPath(100, 50, 200, 200, { fill: null, stroke: null, strokeWidth: 0, strokeCap: "round", strokeJoin: "round", opacity: 1 });
    const cropped = computeCroppedNotebookPath(nbPath, nb, { x: 50, y: 25, width: 100, height: 100 });
    const xs = cropped.anchors.map((a) => a.x);
    const ys = cropped.anchors.map((a) => a.y);
    expect(Math.min(...xs)).toBeCloseTo(150, 3);
    expect(Math.max(...xs)).toBeCloseTo(250, 3);
    expect(Math.min(...ys)).toBeCloseTo(75, 3);
    expect(Math.max(...ys)).toBeCloseTo(175, 3);
  });
});

describe("Proposal 7: History Stack Labels & Direct Stepping", () => {
  it("tracks labels across push/undo/redo and jumps cleanly to any index", () => {
    let h = createHistory("doc0", 100, "Initial");
    h = pushHistory(h, "doc1", "Painted stroke");
    h = pushHistory(h, "doc2", "Applied Exposure");
    h = pushHistory(h, "doc3", "Cropped notebook");

    const entries = getHistoryEntries(h);
    expect(entries.map((e) => e.label)).toEqual([
      "Initial",
      "Painted stroke",
      "Applied Exposure",
      "Cropped notebook"
    ]);
    expect(entries[3].isCurrent).toBe(true);

    // Jump back to index 1 ("Painted stroke")
    h = jumpToHistoryIndex(h, 1);
    expect(h.present).toBe("doc1");
    expect(
      getHistoryEntries(h).map((e) => (e.isCurrent ? "current" : e.isFuture ? "future" : "past"))
    ).toEqual(["past", "current", "future", "future"]);

    // Jump forward to index 2 ("Applied Exposure")
    h = jumpToHistoryIndex(h, 2);
    expect(h.present).toBe("doc2");

    // Standard undo/redo still keep labels in sync
    h = undoHistory(h);
    expect(h.present).toBe("doc1");
    h = redoHistory(h);
    expect(h.present).toBe("doc2");
  });
});
