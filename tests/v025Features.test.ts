import { describe, expect, it } from "vitest";
import {
  BITMAP_NOTEBOOK_MAX_DEFAULT_EDGE,
  BITMAP_NOTEBOOK_MAX_DEFAULT_PIXELS,
  computeDefaultNotebookPixelSize,
  createBitmapNotebook,
  createBitmapNotebookPath,
  DEFAULT_BITMAP_DPI
} from "../src/core/bitmapEngine";
import {
  checkLargeFormatDpiGuard,
  DEFAULT_CUSTOM_ARTBOARD_DPI,
  LARGE_FORMAT_INCH_THRESHOLD,
  LARGE_FORMAT_RECOMMENDED_MAX_DPI
} from "../src/core/customArtboardDpi";
import { FlatCanvasLayerStore } from "../src/core/bitmapStorage";
import { PX_PER_INCH } from "../src/core/units";
import {
  sampleGradientColorAtPoint,
  sampleUnifiedColorAtPoint,
  sampleVectorPathColorAtPoint
} from "../src/core/eyedropper";
import { createRectPath, createDefaultStyle } from "../src/core/shapes";
import { createEmptyDocument } from "../src/core/presets";
import {
  classifyMultiTouchTap,
  getPointerHitMultiplier,
  isPenEraserEvent,
  registerTouchDown,
  registerTouchMove
} from "../src/core/touchGestures";
import {
  clampWheelInnerSv,
  hitTestColorWheel,
  hueToWheelPoint,
  wheelAngleToHue,
  wheelInnerSquareRect
} from "../src/core/color";
import { resolvePanelDropPosition, shouldHandlePanelPointer } from "../src/core/panelDrag";
import {
  cloneBitmapLayerStyles,
  DEFAULT_BITMAP_LAYER_STYLES,
  hasActiveLayerStyles,
  hashLayerStyles
} from "../src/core/bitmapLayerStyles";
import { clearRecentFiles, loadRecentFiles, recordRecentFile } from "../src/core/recentFiles";
import { parseGitHubReleases } from "../src/core/updates";
import { PORTABLE_STORAGE_KEYS } from "../src/bridge/portableStorage";

describe("v0.2.5 Item #1 — 75 DPI default, 4800px / 24MP cap, large-format guard & BitmapLayerStore", () => {
  it("keeps PX_PER_INCH = 96 untouched and sets default bitmap/custom DPI to 75", () => {
    expect(PX_PER_INCH).toBe(96);
    expect(DEFAULT_BITMAP_DPI).toBe(75);
    expect(DEFAULT_CUSTOM_ARTBOARD_DPI).toBe(75);
    expect(BITMAP_NOTEBOOK_MAX_DEFAULT_EDGE).toBe(4800);
    expect(BITMAP_NOTEBOOK_MAX_DEFAULT_PIXELS).toBe(24_000_000);
  });

  it("sizes notebooks from artboard DPI and enforces 4800px + 24MP safety ceiling with effectiveDpi", () => {
    // 12 x 16 in @ 75 DPI -> 900 x 1200 px
    const shirt75 = computeDefaultNotebookPixelSize(12 * 96, 16 * 96, 75);
    expect(shirt75).toEqual({
      pixelWidth: 900,
      pixelHeight: 1200,
      requestedDpi: 75,
      effectiveDpi: 75,
      capped: false
    });

    // 100 x 60 in trailer wrap @ 150 DPI -> capped at 4800 x 2880 (effective 48 DPI)
    const wrap = computeDefaultNotebookPixelSize(100 * 96, 60 * 96, 150);
    expect(wrap.pixelWidth).toBe(4800);
    expect(wrap.pixelHeight).toBe(2880);
    expect(wrap.pixelWidth * wrap.pixelHeight).toBeLessThanOrEqual(24_000_000);
    expect(wrap.effectiveDpi).toBe(48);
    expect(wrap.capped).toBe(true);

    // Square artboard hitting 24MP ceiling when maxEdge is large
    const mpCapped = computeDefaultNotebookPixelSize(100 * 96, 100 * 96, 100, 10000, 24_000_000);
    expect(mpCapped.pixelWidth * mpCapped.pixelHeight).toBeLessThanOrEqual(24_050_000);
    expect(mpCapped.capped).toBe(true);
  });

  it("triggers soft large-format DPI guard when >36 in and >150 DPI", () => {
    expect(LARGE_FORMAT_INCH_THRESHOLD).toBe(36);
    expect(LARGE_FORMAT_RECOMMENDED_MAX_DPI).toBe(150);

    // 12 x 16 in @ 300 DPI -> NOT large format
    expect(checkLargeFormatDpiGuard(12 * 96, 16 * 96, 300).triggered).toBe(false);
    // 48 x 24 in @ 150 DPI -> at recommended max -> NOT triggered
    expect(checkLargeFormatDpiGuard(48 * 96, 24 * 96, 150).triggered).toBe(false);
    // 48 x 24 in @ 300 DPI -> triggered!
    const warn = checkLargeFormatDpiGuard(48 * 96, 24 * 96, 300);
    expect(warn.triggered).toBe(true);
    expect(warn.message).toContain("150 DPI");
  });

  it("instantiates FlatCanvasLayerStore cleanly", () => {
    const store = new FlatCanvasLayerStore(640, 480);
    expect(store.format).toBe("flat");
    expect(store.getPixelDimensions()).toEqual({ width: 640, height: 480 });
    store.dispose();
  });
});

describe("v0.2.5 Item #2 — Unified Eyedropper (vectors, gradients & bitmaps)", () => {
  it("interpolates linear and radial gradients accurately", () => {
    const linear = {
      type: "linear" as const,
      x1: 0,
      y1: 0.5,
      x2: 1,
      y2: 0.5,
      stops: [
        { id: "s1", offset: 0, color: "#000000", opacity: 1 },
        { id: "s2", offset: 1, color: "#ffffff", opacity: 1 }
      ]
    };
    const mid = sampleGradientColorAtPoint(linear, { x: 50, y: 50 }, { x: 0, y: 0, width: 100, height: 100 });
    expect(mid.hex).toBe("#808080");

    const radial = {
      type: "radial" as const,
      x1: 0.5,
      y1: 0.5,
      x2: 1,
      y2: 0.5,
      stops: [
        { id: "s1", offset: 0, color: "#ff0000", opacity: 1 },
        { id: "s2", offset: 1, color: "#0000ff", opacity: 1 }
      ]
    };
    const center = sampleGradientColorAtPoint(radial, { x: 50, y: 50 }, { x: 0, y: 0, width: 100, height: 100 });
    expect(center.hex).toBe("#ff0000");
  });

  it("falls through transparent bitmap pixels to sample vector artwork beneath", () => {
    const doc = createEmptyDocument();
    const vecRect = createRectPath(0, 0, 200, 200, { ...createDefaultStyle(), fill: "#16a34a" });
    const nb = createBitmapNotebook({ pixelWidth: 200, pixelHeight: 200, dpi: 75 });
    const nbPath = createBitmapNotebookPath(nb, { x: 0, y: 0, width: 200, height: 200 });
    doc.paths = [vecRect, nbPath];
    doc.bitmapNotebooks = { [nb.id]: nb };

    // Transparent pixel on top bitmap falls through to green vector beneath
    const fellThrough = sampleUnifiedColorAtPoint(doc, { x: 100, y: 100 }, {
      sampleNotebookPixel: () => ({ hex: "#000000", alpha: 0 })
    });
    expect(fellThrough?.hex).toBe("#16a34a");
    expect(fellThrough?.source).toBe("vector-fill");

    // Opaque pixel on top bitmap wins
    const opaqueHit = sampleUnifiedColorAtPoint(doc, { x: 100, y: 100 }, {
      sampleNotebookPixel: () => ({ hex: "#dc2626", alpha: 1 })
    });
    expect(opaqueHit?.hex).toBe("#dc2626");
    expect(opaqueHit?.source).toBe("bitmap");

    // Direct vector sampler works standalone
    const directVec = sampleVectorPathColorAtPoint(vecRect, { x: 50, y: 50 });
    expect(directVec?.hex).toBe("#16a34a");
  });
});

describe("v0.2.5 Items #5, #12, #15 — Touch Gestures, Pen Hit Multiplier & Pen Eraser End", () => {
  it("accepts clean 2-finger tap within 240ms and 120ms landing spread, rejects pans & slow taps", () => {
    const pts = new Map<number, { x: number; y: number }>();
    pts.set(1, { x: 100, y: 100 });
    let t = registerTouchDown(null, 1, { x: 100, y: 100 }, pts, 1000);
    pts.set(2, { x: 180, y: 100 });
    t = registerTouchDown(t, 2, { x: 180, y: 100 }, pts, 1040);
    expect(classifyMultiTouchTap(t, 1180, true)).toBe("undo");
    // Disabled via View toggle
    expect(classifyMultiTouchTap(t, 1180, false)).toBeNull();
    // Too slow (>240ms)
    expect(classifyMultiTouchTap(t, 1300, true)).toBeNull();

    // Panning midpoint by >6px cancels tap!
    pts.set(1, { x: 107, y: 100 });
    pts.set(2, { x: 187, y: 100 });
    registerTouchMove(t, 1, { x: 107, y: 100 }, pts);
    expect(t.moved).toBe(true);
    expect(classifyMultiTouchTap(t, 1150, true)).toBeNull();
  });

  it("rejects fingers landing >120ms apart", () => {
    const pts = new Map<number, { x: number; y: number }>();
    pts.set(1, { x: 100, y: 100 });
    let t = registerTouchDown(null, 1, { x: 100, y: 100 }, pts, 1000);
    pts.set(2, { x: 180, y: 100 });
    t = registerTouchDown(t, 2, { x: 180, y: 100 }, pts, 1150);
    expect(t.spreadExceeded).toBe(true);
    expect(classifyMultiTouchTap(t, 1200, true)).toBeNull();
  });

  it("detects Surface Pen inverted eraser end (button 5 or buttons bit 32)", () => {
    expect(isPenEraserEvent({ pointerType: "pen", button: 5, buttons: 32 })).toBe(true);
    expect(isPenEraserEvent({ pointerType: "pen", button: -1, buttons: 32 })).toBe(true);
    expect(isPenEraserEvent({ pointerType: "pen", button: 0, buttons: 1 })).toBe(false);
    expect(isPenEraserEvent({ pointerType: "pen", button: 2, buttons: 2 })).toBe(false);
    expect(isPenEraserEvent({ pointerType: "mouse", button: 5, buttons: 32 })).toBe(false);
  });

  it("widens vector anchor/handle grab radius by 1.5x for pen and touch", () => {
    expect(getPointerHitMultiplier("pen")).toBe(1.5);
    expect(getPointerHitMultiplier("touch")).toBe(1.5);
    expect(getPointerHitMultiplier("mouse")).toBe(1);
  });
});

describe("v0.2.5 Item #7 — Polar Color Wheel math", () => {
  it("maps top (12 o'clock) to 0 deg hue and clockwise quadrants accurately", () => {
    expect(Math.round(wheelAngleToHue(0, -50))).toBe(0);
    expect(Math.round(wheelAngleToHue(50, 0))).toBe(90);
    expect(Math.round(wheelAngleToHue(0, 50))).toBe(180);
    expect(Math.round(wheelAngleToHue(-50, 0))).toBe(270);

    const pt = hueToWheelPoint(90, 84, 84, 75);
    expect(Math.round(pt.x)).toBe(159);
    expect(Math.round(pt.y)).toBe(84);
  });

  it("hit-tests ring vs inner square and clamps S/V inside inner rect", () => {
    expect(hitTestColorWheel(84, 10, 84, 84, 66, 84)).toBe("ring");
    expect(hitTestColorWheel(84, 84, 84, 84, 66, 84)).toBe("inner");
    const rect = wheelInnerSquareRect(84, 84, 66, 5);
    expect(clampWheelInnerSv(rect.left - 10, rect.top - 10, rect)).toEqual({ s: 0, v: 1 });
    expect(clampWheelInnerSv(rect.left + rect.size + 10, rect.top + rect.size + 10, rect)).toEqual({ s: 1, v: 0 });
  });
});

describe("v0.2.5 Item #8 — Non-Destructive Bitmap Layer Styles (fx)", () => {
  it("detects active styles and changes hash whenever a style parameter changes", () => {
    expect(hasActiveLayerStyles(undefined)).toBe(false);
    expect(hasActiveLayerStyles(DEFAULT_BITMAP_LAYER_STYLES)).toBe(false);
    expect(hashLayerStyles(DEFAULT_BITMAP_LAYER_STYLES)).toBe("");

    const s1 = cloneBitmapLayerStyles();
    s1.stroke.enabled = true;
    s1.stroke.size = 6;
    expect(hasActiveLayerStyles(s1)).toBe(true);
    const h1 = hashLayerStyles(s1);
    expect(h1).toContain("st:");

    const s2 = cloneBitmapLayerStyles(s1);
    s2.stroke.size = 10;
    expect(hashLayerStyles(s2)).not.toBe(h1);
  });
});

describe("v0.2.5 Item #9 — Floating Panel pointerId filtering & (0,0) fallback", () => {
  it("filters out mismatched pointerIds (palm safety) and falls back from (0,0) release", () => {
    expect(shouldHandlePanelPointer(11, 11)).toBe(true);
    expect(shouldHandlePanelPointer(11, 12)).toBe(false);

    const resolved = resolvePanelDropPosition({
      eventClientX: 0,
      eventClientY: 0,
      lastClientX: 600,
      lastClientY: 300,
      offsetX: 50,
      offsetY: 20,
      viewportWidth: 1400,
      viewportHeight: 900,
      panelWidth: 270
    });
    expect(resolved.x).toBe(550);
    expect(resolved.y).toBe(280);
  });
});

describe("v0.2.5 Items #14 & #16 — Portable keys, Recent Files & Version History", () => {
  it("registers all new preference keys in PORTABLE_STORAGE_KEYS", () => {
    for (const k of [
      "lumina:colorPickerMode",
      "lumina:twoFingerTapUndo",
      "lumina:comfortableUi",
      "lumina:tabletQuickBar",
      "lumina:recentFiles"
    ]) {
      expect(PORTABLE_STORAGE_KEYS).toContain(k);
    }
  });

  it("records, deduplicates, and clears recent files", () => {
    const map = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k)
    } as unknown as Storage;

    recordRecentFile("C:\\Art\\logo.lumina.json", true, fakeStorage);
    recordRecentFile("C:\\Art\\shirt.pdf", true, fakeStorage);
    recordRecentFile("C:\\Art\\logo.lumina.json", true, fakeStorage);
    const list = loadRecentFiles(fakeStorage);
    expect(list).toHaveLength(2);
    expect(list[0].name).toBe("logo.lumina.json");
    expect(list[1].name).toBe("shirt.pdf");
    clearRecentFiles(fakeStorage);
    expect(loadRecentFiles(fakeStorage)).toHaveLength(0);
  });

  it("parseGitHubReleases filters drafts, deduplicates, and sorts newest-first by SemVer", () => {
    const raw = [
      { tag_name: "v0.2.2", draft: false, body: "Bitmap QoL", html_url: "https://example/022" },
      { tag_name: "v0.2.6-draft", draft: true, body: "Draft", html_url: "https://example/draft" },
      { tag_name: "v0.2.5", draft: false, body: "Surface Pro 4 upgrades", html_url: "https://example/025" },
      { tag_name: "v0.2.4", draft: false, body: "DPI & EPS", html_url: "https://example/024" },
      { tag_name: "v0.2.5", draft: false, body: "Duplicate", html_url: "https://example/dup" }
    ];
    const parsed = parseGitHubReleases(raw);
    expect(parsed.map((r) => r.version)).toEqual(["0.2.5", "0.2.4", "0.2.2"]);
    expect(parsed[0].notes).toBe("Surface Pro 4 upgrades");
  });
});
