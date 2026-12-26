import { describe, expect, it } from "vitest";
import {
  addNotebookPage,
  addPageLayer,
  compositePageLayers,
  computeDefaultNotebookPixelSize,
  createBitmapNotebook,
  createBitmapNotebookPath,
  deleteNotebookPage,
  deletePageLayer,
  duplicateNotebookPage,
  floodFillRgba,
  getActiveLayer,
  getActivePage,
  hexToRgbaBytes,
  notebookPixelToWorld,
  paintStrokeSegment,
  renameNotebookPage,
  renamePageLayer,
  reorderPageLayer,
  samplePixelRgba,
  setActivePageLayer,
  stampBrushDab,
  switchNotebookPage,
  translateLayerRgba,
  updatePageLayer,
  worldToNotebookPixel
} from "../src/core/bitmapEngine";
import { createStarterDocument } from "../src/core/presets";
import { getPathBounds, rotatePathAround, scalePathAround, translatePath } from "../src/core/math";
import { hitTestMarquee, hitTestPath } from "../src/core/hitTest";
import { makeClippingMask } from "../src/core/clipping";
import { createRectPath, createDefaultStyle } from "../src/core/shapes";
import { deserializeProjectJson, exportDocumentToSvg, serializeProjectJson } from "../src/core/serializer";
import { exportDocumentToPdf, importPdfBytes } from "../src/core/pdf";
import { createHistory, pushHistory, redoHistory, undoHistory } from "../src/core/history";

// Valid 1x1 red PNG data URL for serialization & SVG export tests
const RED_1X1_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
const BLUE_1X1_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==";

describe("Phase 2 Bitmap Notebook: CRUD (notebooks, pages, layers)", () => {
  it("computes default notebook pixel size from artboard DPI and caps huge ones", () => {
    // 10x10 in (960x960 artboard px) at 75 DPI => 750x750 px
    expect(computeDefaultNotebookPixelSize(960, 960, 75)).toMatchObject({
      pixelWidth: 750,
      pixelHeight: 750,
      effectiveDpi: 75,
      capped: false
    });
    // 12x16 in (1152x1536 artboard px) at 300 DPI => 3600x4800 px (exact at 4800 cap)
    expect(computeDefaultNotebookPixelSize(1152, 1536, 300)).toMatchObject({
      pixelWidth: 3600,
      pixelHeight: 4800,
      effectiveDpi: 300,
      capped: false
    });
    // Huge artboard capped at explicit maxEdge=2048
    expect(computeDefaultNotebookPixelSize(8000, 4000, 96, 2048)).toMatchObject({
      pixelWidth: 2048,
      pixelHeight: 1024,
      capped: true
    });
  });

  it("supports page add, switch, rename, duplicate, and delete (preserving at least 1 page)", () => {
    let nb = createBitmapNotebook({ name: "Sketchbook", pixelWidth: 512, pixelHeight: 512, dpi: 300 });
    expect(nb.pages).toHaveLength(1);
    const p1Id = nb.pages[0].id;

    // Cannot delete the sole remaining page
    nb = deleteNotebookPage(nb, p1Id);
    expect(nb.pages).toHaveLength(1);

    // Add page 2 and rename it
    nb = addNotebookPage(nb);
    expect(nb.pages).toHaveLength(2);
    const p2Id = nb.activePageId;
    nb = renameNotebookPage(nb, p2Id, "Inks");
    expect(getActivePage(nb).name).toBe("Inks");

    // Duplicate page 2
    nb = duplicateNotebookPage(nb, p2Id);
    expect(nb.pages).toHaveLength(3);
    expect(getActivePage(nb).name).toBe("Inks Copy");
    expect(getActivePage(nb).layers[0].id).not.toBe(nb.pages[1].layers[0].id);

    // Switch back to Page 1 and delete Page 2
    nb = switchNotebookPage(nb, p1Id);
    expect(nb.activePageId).toBe(p1Id);
    nb = deleteNotebookPage(nb, p2Id);
    expect(nb.pages).toHaveLength(2);
    expect(nb.pages.some((p) => p.id === p2Id)).toBe(false);
  });

  it("supports raster layer add, reorder, rename, opacity/blend-mode update, and delete", () => {
    let nb = createBitmapNotebook({ name: "Tee Art", pixelWidth: 256, pixelHeight: 256 });
    const l1Id = getActiveLayer(nb).id;

    // Cannot delete the last remaining layer
    nb = deletePageLayer(nb, l1Id);
    expect(getActivePage(nb).layers).toHaveLength(1);

    nb = addPageLayer(nb, "Linework", RED_1X1_PNG);
    const l2Id = getActiveLayer(nb).id;
    nb = addPageLayer(nb, "Shading", BLUE_1X1_PNG);
    const l3Id = getActiveLayer(nb).id;

    expect(getActivePage(nb).layers.map((l) => l.name)).toEqual(["Layer 1", "Linework", "Shading"]);

    // Reorder Shading down to index 0
    nb = reorderPageLayer(nb, l3Id, 0);
    expect(getActivePage(nb).layers.map((l) => l.id)).toEqual([l3Id, l1Id, l2Id]);

    // Update rename, visibility, lock, opacity (clamped), blendMode
    nb = renamePageLayer(nb, l2Id, "Highlights");
    nb = updatePageLayer(nb, l2Id, { opacity: 1.4, blendMode: "screen", locked: true, visible: false });
    const updated = getActivePage(nb).layers.find((l) => l.id === l2Id)!;
    expect(updated.name).toBe("Highlights");
    expect(updated.opacity).toBe(1);
    expect(updated.blendMode).toBe("screen");
    expect(updated.locked).toBe(true);
    expect(updated.visible).toBe(false);

    // Select active layer & delete
    nb = setActivePageLayer(nb, l1Id);
    expect(nb.activeLayerId).toBe(l1Id);
    nb = deletePageLayer(nb, l2Id);
    expect(getActivePage(nb).layers).toHaveLength(2);
  });
});

describe("Phase 2 Bitmap Engine: pure raster pixel algorithms", () => {
  it("stamps brush dabs, interpolates strokes with pressure, and erases cleanly", () => {
    const w = 40;
    const h = 40;
    const buf = new Uint8ClampedArray(w * h * 4);
    const red = hexToRgbaBytes("#ff0000", 1);

    stampBrushDab(buf, w, h, 10, 10, 4, red, 1, false);
    const center = samplePixelRgba(buf, w, h, 10, 10);
    expect(center.hex).toBe("#ff0000");
    expect(center.alpha).toBeCloseTo(1, 2);

    // Interpolate a stroke across to (30, 10) with pressure
    paintStrokeSegment(buf, w, h, 10, 10, 30, 10, {
      radius: 4,
      rgba: red,
      hardness: 0.8,
      pressure0: 0.5,
      pressure1: 1.0,
      pressureEnabled: true
    });
    expect(samplePixelRgba(buf, w, h, 20, 10).alpha).toBeGreaterThan(0.5);
    expect(samplePixelRgba(buf, w, h, 30, 10).alpha).toBeGreaterThan(0.9);

    // Erase at (20, 10)
    stampBrushDab(buf, w, h, 20, 10, 5, [0, 0, 0, 255], 1, true);
    expect(samplePixelRgba(buf, w, h, 20, 10).alpha).toBe(0);
  });

  it("performs contiguous scanline flood fill respecting boundaries and tolerance", () => {
    const w = 20;
    const h = 20;
    const buf = new Uint8ClampedArray(w * h * 4);
    const black = hexToRgbaBytes("#000000", 1);
    const green = hexToRgbaBytes("#00ff00", 1);

    // Draw a vertical wall at x = 10
    for (let y = 0; y < h; y++) {
      const i = (y * w + 10) * 4;
      buf[i] = black[0];
      buf[i + 1] = black[1];
      buf[i + 2] = black[2];
      buf[i + 3] = 255;
    }

    const changed = floodFillRgba(buf, w, h, 2, 2, green, 10);
    expect(changed).toBe(true);
    // Left of wall is filled green
    expect(samplePixelRgba(buf, w, h, 5, 10).hex).toBe("#00ff00");
    // Wall is untouched
    expect(samplePixelRgba(buf, w, h, 10, 10).hex).toBe("#000000");
    // Right of wall remains transparent
    expect(samplePixelRgba(buf, w, h, 15, 10).alpha).toBe(0);
  });

  it("translates layer pixels cleanly and vacates shifted edges", () => {
    const w = 10;
    const h = 10;
    const buf = new Uint8ClampedArray(w * h * 4);
    const idx = (2 * w + 3) * 4;
    buf[idx] = 255;
    buf[idx + 1] = 128;
    buf[idx + 2] = 64;
    buf[idx + 3] = 255;

    const shifted = translateLayerRgba(buf, w, h, 4, 3);
    expect(samplePixelRgba(shifted, w, h, 3, 2).alpha).toBe(0);
    const moved = samplePixelRgba(shifted, w, h, 7, 5);
    expect(moved.r).toBe(255);
    expect(moved.g).toBe(128);
    expect(moved.b).toBe(64);
    expect(moved.alpha).toBe(1);
  });

  it("composites layers with Normal, Multiply, Screen, Overlay, opacity, and visibility", () => {
    const w = 2;
    const h = 2;
    const makeSolid = (r: number, g: number, b: number, a = 255) => {
      const d = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < d.length; i += 4) {
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
        d[i + 3] = a;
      }
      return d;
    };

    const base = makeSolid(200, 100, 50, 255);
    const top = makeSolid(128, 128, 128, 255);

    // Multiply: 200 * (128/255) ≈ 100
    const mul = compositePageLayers(
      [
        { data: base, visible: true, opacity: 1, blendMode: "source-over" },
        { data: top, visible: true, opacity: 1, blendMode: "multiply" }
      ],
      w,
      h
    );
    expect(mul[0]).toBeGreaterThanOrEqual(98);
    expect(mul[0]).toBeLessThanOrEqual(102);

    // Screen brightens
    const scr = compositePageLayers(
      [
        { data: base, visible: true, opacity: 1, blendMode: "source-over" },
        { data: top, visible: true, opacity: 1, blendMode: "screen" }
      ],
      w,
      h
    );
    expect(scr[0]).toBeGreaterThan(200);

    // Overlay contrasts
    const ovl = compositePageLayers(
      [
        { data: base, visible: true, opacity: 1, blendMode: "source-over" },
        { data: top, visible: true, opacity: 1, blendMode: "overlay" }
      ],
      w,
      h
    );
    expect(ovl[3]).toBe(255);

    // Hidden layer is ignored
    const hidden = compositePageLayers(
      [
        { data: base, visible: true, opacity: 1, blendMode: "source-over" },
        { data: top, visible: false, opacity: 1, blendMode: "source-over" }
      ],
      w,
      h
    );
    expect(hidden[0]).toBe(200);
  });
});

describe("Phase 2 Bitmap Notebook: Vector integration, Serialization, Export, and Undo/Redo", () => {
  it("supports Vector bounds, hit-test, marquee, move, scale, rotate, affine mapping, and clipping masks", () => {
    const nb = createBitmapNotebook({ name: "Logo Paint", pixelWidth: 400, pixelHeight: 200 });
    let nbPath = createBitmapNotebookPath(nb, { x: 100, y: 50, width: 200, height: 100 });

    expect(nbPath.kind).toBe("bitmap-notebook");
    expect(nbPath.bitmapNotebookId).toBe(nb.id);
    expect(getPathBounds(nbPath)).toEqual({ x: 100, y: 50, width: 200, height: 100 });

    // Interior hit-test & marquee selection work even with fill === null
    expect(hitTestPath({ x: 200, y: 100 }, nbPath, 5)).toBe(true);
    expect(hitTestPath({ x: 10, y: 10 }, nbPath, 5)).toBe(false);
    expect(hitTestMarquee({ x: 150, y: 75, width: 20, height: 20 }, [nbPath])).toEqual([nbPath.id]);

    // Move, scale, and rotate preserve exact inverse pixel mapping
    nbPath = translatePath(nbPath, 50, 25);
    nbPath = scalePathAround(nbPath, { x: 150, y: 75 }, 2, 2);
    nbPath = rotatePathAround(nbPath, { x: 250, y: 125 }, Math.PI / 4);

    const worldPt = notebookPixelToWorld(nbPath, nb, { x: 123, y: 77 });
    const roundTrip = worldToNotebookPixel(nbPath, nb, worldPt);
    expect(roundTrip.x).toBeCloseTo(123, 4);
    expect(roundTrip.y).toBeCloseTo(77, 4);

    // Clipping mask compatibility with a vector mask shape on top
    const mask = createRectPath(120, 60, 100, 100, createDefaultStyle());
    const clipDoc = { ...createStarterDocument("logo-square"), paths: [nbPath, mask], bitmapNotebooks: { [nb.id]: nb } };
    const clipped = makeClippingMask(clipDoc, new Set([nbPath.id, mask.id]));
    expect(clipped.clipGroupId).not.toBeNull();
    const clippedNb = clipped.doc.paths.find((p) => p.id === nbPath.id)!;
    const clippedMask = clipped.doc.paths.find((p) => p.id === mask.id)!;
    expect(clippedNb.clipGroupId).toBeDefined();
    expect(clippedNb.clipGroupId).toBe(clippedMask.clipGroupId);
    expect(clippedMask.isClipMask).toBe(true);
  });

  it("round-trips multi-page, multi-layer notebooks losslessly through .lumina.json and .pdf", async () => {
    const base = createStarterDocument("logo-square");
    let nb = createBitmapNotebook({
      name: "Shirt Layers",
      pixelWidth: 320,
      pixelHeight: 240,
      initialImageDataUrl: RED_1X1_PNG
    });
    nb = addPageLayer(nb, "Details", BLUE_1X1_PNG);
    nb = addNotebookPage(nb, "Page 2");
    const nbPath = createBitmapNotebookPath(nb, { x: 20, y: 30, width: 320, height: 240 });

    const doc = {
      ...base,
      paths: [...base.paths, nbPath],
      bitmapNotebooks: { [nb.id]: nb }
    };

    // .lumina.json round-trip
    const json = serializeProjectJson(doc);
    const loadedJson = deserializeProjectJson(json);
    expect(loadedJson.bitmapNotebooks?.[nb.id]?.pages).toHaveLength(2);
    expect(loadedJson.bitmapNotebooks?.[nb.id]?.pages[0].layers).toHaveLength(2);
    expect(loadedJson.bitmapNotebooks?.[nb.id]?.pages[0].layers[1].imageDataUrl).toBe(BLUE_1X1_PNG);

    // .pdf embedded LUMINA project round-trip
    const pdfBytes = exportDocumentToPdf(doc, { embedProject: true });
    const imported = await importPdfBytes(pdfBytes, "shirt-layers.pdf");
    expect(imported.isLuminaRoundTrip).toBe(true);
    expect(imported.doc.bitmapNotebooks?.[nb.id]?.name).toBe("Shirt Layers");
    expect(imported.doc.bitmapNotebooks?.[nb.id]?.pages).toHaveLength(2);
    expect(imported.doc.bitmapNotebooks?.[nb.id]?.pages[0].layers[0].imageDataUrl).toBe(RED_1X1_PNG);
  });

  it("exports visible Bitmap Notebooks as SVG <image> elements and skips hidden ones", () => {
    const base = createStarterDocument("logo-square");
    const nb = createBitmapNotebook({
      name: "Raster Badge",
      pixelWidth: 200,
      pixelHeight: 150,
      initialImageDataUrl: RED_1X1_PNG
    });
    const visiblePath = createBitmapNotebookPath(nb, { x: 40, y: 60, width: 200, height: 150 });
    const hiddenPath = {
      ...createBitmapNotebookPath(nb, { x: 0, y: 0, width: 100, height: 100 }),
      visible: false
    };

    const svg = exportDocumentToSvg({
      ...base,
      paths: [visiblePath, hiddenPath],
      bitmapNotebooks: { [nb.id]: nb }
    });

    expect(svg).toContain(`<image id="${visiblePath.id}"`);
    expect(svg).toContain(`href="${RED_1X1_PNG}"`);
    expect(svg).toContain(`x="40" y="60" width="200" height="150"`);
    expect(svg).not.toContain(`id="${hiddenPath.id}"`);
  });

  it("supports Undo / Redo across notebook page and layer edits", () => {
    const base = createStarterDocument("logo-square");
    const nb1 = createBitmapNotebook({ name: "Paint", pixelWidth: 128, pixelHeight: 128 });
    const nbPath = createBitmapNotebookPath(nb1, { x: 0, y: 0, width: 128, height: 128 });
    const doc1 = { ...base, paths: [...base.paths, nbPath], bitmapNotebooks: { [nb1.id]: nb1 } };

    let hist = createHistory(doc1);
    const nb2 = updatePageLayer(nb1, getActiveLayer(nb1).id, { imageDataUrl: RED_1X1_PNG });
    hist = pushHistory(hist, { ...doc1, bitmapNotebooks: { [nb1.id]: nb2 } });
    const nb3 = addNotebookPage(nb2, "Page 2");
    hist = pushHistory(hist, { ...doc1, bitmapNotebooks: { [nb1.id]: nb3 } });

    expect(hist.present.bitmapNotebooks?.[nb1.id].pages).toHaveLength(2);
    hist = undoHistory(hist);
    expect(hist.present.bitmapNotebooks?.[nb1.id].pages).toHaveLength(1);
    expect(getActiveLayer(hist.present.bitmapNotebooks![nb1.id]).imageDataUrl).toBe(RED_1X1_PNG);

    hist = undoHistory(hist);
    expect(getActiveLayer(hist.present.bitmapNotebooks![nb1.id]).imageDataUrl).toBe("");

    hist = redoHistory(hist);
    expect(getActiveLayer(hist.present.bitmapNotebooks![nb1.id]).imageDataUrl).toBe(RED_1X1_PNG);
  });
});
