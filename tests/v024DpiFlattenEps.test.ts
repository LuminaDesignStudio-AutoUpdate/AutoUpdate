import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/presets";
import { createDefaultStyle, createRectPath } from "../src/core/shapes";
import {
  createBitmapNotebook,
  createBitmapNotebookPath,
  DEFAULT_BITMAP_DPI
} from "../src/core/bitmapEngine";
import {
  clampCustomArtboardDpi,
  CUSTOM_ARTBOARD_DPI_KEY,
  DEFAULT_CUSTOM_ARTBOARD_DPI,
  loadCustomArtboardDpi,
  saveCustomArtboardDpi
} from "../src/core/customArtboardDpi";
import { applyFlattenVectorsToBitmap, countFlattenableVectors } from "../src/core/flattenVectors";
import { computePngExportSpec } from "../src/core/pngExport";
import { analyzeEpsExport, encodeAscii85, exportDocumentToEps, exportFlattenedEps } from "../src/core/eps";
import { createHistory, pushHistory, undoHistory } from "../src/core/history";
import type { DraftlineDocument } from "../src/types/document";

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v))
  };
}

const g = globalThis as Record<string, unknown>;
let prevStorage: unknown;
beforeEach(() => {
  prevStorage = g.localStorage;
  g.localStorage = memoryStorage();
});
afterEach(() => {
  if (prevStorage === undefined) delete g.localStorage;
  else g.localStorage = prevStorage;
});

function rect(x: number, y: number, name = "Rect") {
  const p = createRectPath(x, y, 40, 30, { ...createDefaultStyle(), fill: "#336699" });
  return { ...p, name, style: { ...p.style, fill: p.style.fill ?? "#336699" } };
}

describe("Proposal 2 — bitmap default DPI 100 + custom artboard DPI", () => {
  it("DEFAULT_BITMAP_DPI is 100 and createBitmapNotebook defaults to 100", () => {
    expect(DEFAULT_BITMAP_DPI).toBe(100);
    const nb = createBitmapNotebook({ pixelWidth: 100, pixelHeight: 50 });
    expect(nb.dpi).toBe(100);
    const explicit = createBitmapNotebook({ pixelWidth: 100, pixelHeight: 50, dpi: 300 });
    expect(explicit.dpi).toBe(300);
  });

  it("custom artboard DPI defaults to 100 and persists the last-used value", () => {
    expect(DEFAULT_CUSTOM_ARTBOARD_DPI).toBe(100);
    expect(loadCustomArtboardDpi()).toBe(100);
    expect(saveCustomArtboardDpi(150)).toBe(150);
    expect(localStorage.getItem(CUSTOM_ARTBOARD_DPI_KEY)).toBe("150");
    expect(loadCustomArtboardDpi()).toBe(150);
  });

  it("clamps custom DPI to 36..600 and falls back to 100 for invalid values", () => {
    expect(clampCustomArtboardDpi(10)).toBe(36);
    expect(clampCustomArtboardDpi(1200)).toBe(600);
    expect(clampCustomArtboardDpi(149.6)).toBe(150);
    expect(clampCustomArtboardDpi("abc")).toBe(100);
    expect(clampCustomArtboardDpi(0)).toBe(100);
    localStorage.setItem(CUSTOM_ARTBOARD_DPI_KEY, "not-a-number");
    expect(loadCustomArtboardDpi()).toBe(100);
    localStorage.setItem(CUSTOM_ARTBOARD_DPI_KEY, "5000");
    expect(loadCustomArtboardDpi()).toBe(600);
  });
});

describe("Proposal 3 — Flatten Vectors to Bitmap", () => {
  function vectorDoc(): DraftlineDocument {
    const doc = createEmptyDocument("logo-square");
    doc.paths = [rect(10, 10, "A"), rect(80, 40, "B")];
    return doc;
  }
  const raster = { imageDataUrl: "data:image/png;base64,AAAA", pixelWidth: 600, pixelHeight: 600 };

  it("creates a notebook sized to the artboard and hides originals when keeping them", () => {
    const doc = vectorDoc();
    const res = applyFlattenVectorsToBitmap(doc, { dpi: 100, keepOriginals: true }, raster);
    expect(res.flattenedCount).toBe(2);
    const nb = res.doc.bitmapNotebooks![res.notebookId!];
    expect(nb.dpi).toBe(100);
    expect(nb.pixelWidth).toBe(600);
    expect(nb.pages[0].layers[0].imageDataUrl).toBe(raster.imageDataUrl);
    const nbPath = res.doc.paths.find((p) => p.kind === "bitmap-notebook")!;
    expect(nbPath.anchors[0]).toMatchObject({ x: 0, y: 0 });
    expect(nbPath.anchors[2]).toMatchObject({ x: doc.artboard.width, y: doc.artboard.height });
    const originals = res.doc.paths.filter((p) => p.kind !== "bitmap-notebook");
    expect(originals).toHaveLength(2);
    expect(originals.every((p) => !p.visible)).toBe(true);
  });

  it("removes originals when keepOriginals is false", () => {
    const res = applyFlattenVectorsToBitmap(vectorDoc(), { dpi: 150, keepOriginals: false }, raster);
    expect(res.doc.paths).toHaveLength(1);
    expect(res.doc.paths[0].kind).toBe("bitmap-notebook");
    expect(res.doc.bitmapNotebooks![res.notebookId!].dpi).toBe(150);
  });

  it("is a single undoable history step", () => {
    const doc = vectorDoc();
    let h = createHistory(doc);
    const res = applyFlattenVectorsToBitmap(doc, { dpi: 100, keepOriginals: false }, raster);
    h = pushHistory(h, res.doc);
    expect(h.present.paths).toHaveLength(1);
    h = undoHistory(h);
    expect(h.present).toBe(doc);
    expect(h.present.paths).toHaveLength(2);
  });

  it("leaves existing bitmap notebooks and hidden vectors untouched in a mixed document", () => {
    const doc = vectorDoc();
    const existing = createBitmapNotebook({ pixelWidth: 50, pixelHeight: 50, dpi: 300 });
    const existingPath = createBitmapNotebookPath(existing, { x: 5, y: 5, width: 20, height: 20 });
    const hidden = { ...rect(200, 200, "Hidden"), visible: false };
    doc.paths = [existingPath, ...doc.paths, hidden];
    doc.bitmapNotebooks = { [existing.id]: existing };

    const res = applyFlattenVectorsToBitmap(doc, { dpi: 72, keepOriginals: false }, raster);
    expect(res.doc.bitmapNotebooks![existing.id]).toBe(existing);
    expect(res.doc.paths.find((p) => p.id === existingPath.id)).toBe(existingPath);
    expect(res.doc.paths.find((p) => p.id === hidden.id)).toBe(hidden);
    expect(res.flattenedCount).toBe(2);
    // Existing notebook stays above the flattened raster (which takes the lowest flattened slot).
    // Stacking relative to the untouched notebook is preserved (notebook was below the vectors).
    const ids = res.doc.paths.map((p) => p.id);
    const flatId = res.doc.paths.find((p) => p.bitmapNotebookId === res.notebookId)!.id;
    expect(ids.indexOf(existingPath.id)).toBeLessThan(ids.indexOf(flatId));
    expect(res.doc.paths.indexOf(existingPath)).toBe(0);
  });

  it("does nothing when there are no visible vectors, and sizes pixels by DPI", () => {
    const doc = createEmptyDocument("logo-square");
    doc.paths = [];
    expect(countFlattenableVectors(doc)).toBe(0);
    const res = applyFlattenVectorsToBitmap(doc, { dpi: 100, keepOriginals: true }, raster);
    expect(res.doc).toBe(doc);

    const ab = { ...doc.artboard, width: 960, height: 480 }; // 10 x 5 in at 96 px/in
    expect(computePngExportSpec(ab, 100)).toMatchObject({ widthPx: 1000, heightPx: 500 });
    expect(computePngExportSpec(ab, 300)).toMatchObject({ widthPx: 3000, heightPx: 1500 });
  });
});

describe("Proposal 4 — flattened EPS export", () => {
  it("does not prompt for a single-layer vector-only document", () => {
    const doc = createEmptyDocument("logo-square");
    doc.paths = [rect(10, 10)];
    const a = analyzeEpsExport(doc);
    expect(a.shouldPromptFlatten).toBe(false);
    expect(a.layerCount).toBe(1);
    expect(a.hasBitmapNotebooks).toBe(false);
  });

  it("prompts for multiple visible layers and for bitmap notebooks", () => {
    const doc = createEmptyDocument("logo-square");
    doc.paths = [rect(10, 10), rect(80, 10)];
    const multi = analyzeEpsExport(doc);
    expect(multi.shouldPromptFlatten).toBe(true);
    expect(multi.layerCount).toBe(2);

    const single = createEmptyDocument("logo-square");
    const nb = createBitmapNotebook({ pixelWidth: 10, pixelHeight: 10 });
    single.paths = [createBitmapNotebookPath(nb, { x: 0, y: 0, width: 10, height: 10 })];
    single.bitmapNotebooks = { [nb.id]: nb };
    const bmp = analyzeEpsExport(single);
    expect(bmp.hasBitmapNotebooks).toBe(true);
    expect(bmp.shouldPromptFlatten).toBe(true);
    expect(bmp.reasons.join(" ")).toMatch(/Bitmap Notebook/);
  });

  it("encodes ASCII85 per the PostScript spec", () => {
    const enc = (s: string) => encodeAscii85(new TextEncoder().encode(s));
    expect(enc("Man ")).toBe("9jqo^~>".replace("~>", "") + "~>");
    expect(enc("Man ")).toBe("9jqo^~>");
    expect(enc("")).toBe("~>");
    expect(enc("\0\0\0\0")).toBe("z~>");
    // Partial final group: n+1 characters.
    const partial = encodeAscii85(new Uint8Array([0x4d]));
    expect(partial.endsWith("~>")).toBe(true);
    expect(partial.length).toBe(2 + 2);
  });

  it("wraps ASCII85 output at about 76 characters", () => {
    const bytes = new Uint8Array(400).map((_, i) => (i * 37) % 251);
    const lines = encodeAscii85(bytes).split("\n");
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(76);
  });

  it("writes a valid flattened Level 2 EPS with JPEG ASCII85 payload", () => {
    const doc = createEmptyDocument("logo-square");
    doc.artboard.width = 960;
    doc.artboard.height = 480;
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
    const eps = exportFlattenedEps(doc, { jpegBytes, widthPx: 1000, heightPx: 500, dpi: 100 });
    expect(eps.startsWith("%!PS-Adobe-3.0 EPSF-3.0")).toBe(true);
    expect(eps).toContain("%%LanguageLevel: 2");
    expect(eps).toContain("%%BoundingBox: 0 0 720 360");
    expect(eps).toContain("/DeviceRGB setcolorspace");
    expect(eps).toContain("720 360 scale");
    expect(eps).toContain("/Width 1000 def");
    expect(eps).toContain("/Height 500 def");
    expect(eps).toContain("/ImageMatrix [1000 0 0 -500 0 500] def");
    expect(eps).toContain("currentfile /ASCII85Decode filter /DCTDecode filter");
    expect(eps).toContain(encodeAscii85(jpegBytes));
    expect(eps.trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("keeps vector-only exportDocumentToEps unchanged (no raster operators)", () => {
    const doc = createEmptyDocument("logo-square");
    doc.paths = [rect(10, 10)];
    const eps = exportDocumentToEps(doc);
    expect(eps.startsWith("%!PS-Adobe-3.0 EPSF-3.0")).toBe(true);
    expect(eps).not.toContain("DCTDecode");
    expect(eps).not.toContain("ASCII85Decode");
    expect(eps).toContain("%%EOF");
  });
});
