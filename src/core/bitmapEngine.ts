import type {
  BitmapBlendMode,
  BitmapBrushPresetId,
  BitmapLayer,
  BitmapNotebook,
  BitmapPage,
  BitmapPressureCurve,
  BitmapSelectionMask,
  BitmapSymmetryMode,
  BitmapSymmetrySettings,
  Rect,
  ShapeStyle,
  Vec2,
  VectorPath
} from "../types/document";
import { clamp, uid } from "./math";
import { PX_PER_INCH } from "./units";
import { hasActiveLayerStyles, hashLayerStyles, renderStyledBitmapLayer } from "./bitmapLayerStyles";

export const BITMAP_NOTEBOOK_MAX_DEFAULT_EDGE = 4800;
export const BITMAP_NOTEBOOK_MAX_DEFAULT_PIXELS = 24_000_000;

export const BITMAP_BLEND_MODE_LABELS: Record<BitmapBlendMode, string> = {
  "source-over": "Normal",
  multiply: "Multiply",
  screen: "Screen",
  overlay: "Overlay"
};

export interface NotebookPixelSizeResult {
  pixelWidth: number;
  pixelHeight: number;
  requestedDpi: number;
  effectiveDpi: number;
  capped: boolean;
}

/**
 * Compute pixel dimensions for a new Bitmap Notebook matching the artboard's physical inches
 * and target DPI (default 75 DPI), capped at maxEdge (4,800 px) and a 24 MP safety ceiling
 * so Surface Pro 4 stays fast and responsive even on large-format vehicle wraps.
 */
export function computeDefaultNotebookPixelSize(
  artboardWidth: number,
  artboardHeight: number,
  targetDpi = DEFAULT_BITMAP_DPI,
  maxEdge = BITMAP_NOTEBOOK_MAX_DEFAULT_EDGE,
  maxPixels = BITMAP_NOTEBOOK_MAX_DEFAULT_PIXELS
): NotebookPixelSizeResult {
  const dpi = Number.isFinite(targetDpi) && targetDpi > 0 ? targetDpi : DEFAULT_BITMAP_DPI;
  const rawW = Math.max(1, (Math.max(1, artboardWidth) / PX_PER_INCH) * dpi);
  const rawH = Math.max(1, (Math.max(1, artboardHeight) / PX_PER_INCH) * dpi);
  const longEdge = Math.max(rawW, rawH);
  const edgeScale = longEdge > maxEdge ? maxEdge / longEdge : 1;
  const pixelScale = rawW * rawH > maxPixels ? Math.sqrt(maxPixels / (rawW * rawH)) : 1;
  const scale = Math.min(1, edgeScale, pixelScale);
  const pixelWidth = Math.max(1, Math.round(rawW * scale));
  const pixelHeight = Math.max(1, Math.round(rawH * scale));
  const effectiveDpi = Math.max(1, Math.round(dpi * scale));
  return {
    pixelWidth,
    pixelHeight,
    requestedDpi: Math.round(dpi),
    effectiveDpi,
    capped: scale < 0.9999
  };
}

export function createBlankBitmapLayer(name = "Layer 1", imageDataUrl = ""): BitmapLayer {
  return {
    id: uid("bml"),
    name,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: "source-over",
    imageDataUrl
  };
}

export function createBlankBitmapPage(name = "Page 1", initialImageDataUrl = ""): BitmapPage {
  return {
    id: uid("bmp"),
    name,
    visible: true,
    layers: [createBlankBitmapLayer("Layer 1", initialImageDataUrl)]
  };
}

export interface CreateBitmapNotebookOptions {
  id?: string;
  name?: string;
  pixelWidth: number;
  pixelHeight: number;
  dpi?: number;
  initialImageDataUrl?: string;
}

/** Default resolution for new Bitmap Notebooks when no DPI is supplied. */
export const DEFAULT_BITMAP_DPI = 75;

export function createBitmapNotebook(opts: CreateBitmapNotebookOptions): BitmapNotebook {
  const page = createBlankBitmapPage("Page 1", opts.initialImageDataUrl ?? "");
  return {
    id: opts.id ?? uid("bnb"),
    name: opts.name?.trim() || "Bitmap Notebook",
    pixelWidth: Math.max(1, Math.round(opts.pixelWidth)),
    pixelHeight: Math.max(1, Math.round(opts.pixelHeight)),
    dpi: opts.dpi ?? DEFAULT_BITMAP_DPI,
    activePageId: page.id,
    activeLayerId: page.layers[0].id,
    pages: [page]
  };
}

/**
 * Create the peer VectorPath ("bitmap-notebook") representing a Bitmap Notebook on the shared artboard.
 * Uses 4 rectangular corner anchors (TL, TR, BR, BL) so Move, Shift/Alt Resize, Rotate, Mirror, Align,
 * Grouping, Lock, Hide, and Clipping Masks work identically to vector objects.
 */
export function createBitmapNotebookPath(
  notebook: BitmapNotebook,
  boundsRect: Rect,
  styleOverride?: Partial<ShapeStyle>
): VectorPath {
  const x = boundsRect.x;
  const y = boundsRect.y;
  const w = Math.max(1, boundsRect.width);
  const h = Math.max(1, boundsRect.height);

  return {
    id: uid("path"),
    name: notebook.name,
    kind: "bitmap-notebook",
    bitmapNotebookId: notebook.id,
    closed: true,
    visible: true,
    locked: false,
    style: {
      fill: null,
      stroke: null,
      strokeWidth: 0,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1,
      ...styleOverride
    },
    anchors: [
      { id: uid("a"), x, y, inHandle: null, outHandle: null, mode: "corner" },
      { id: uid("a"), x: x + w, y, inHandle: null, outHandle: null, mode: "corner" },
      { id: uid("a"), x: x + w, y: y + h, inHandle: null, outHandle: null, mode: "corner" },
      { id: uid("a"), x, y: y + h, inHandle: null, outHandle: null, mode: "corner" }
    ]
  };
}

export function getActivePage(notebook: BitmapNotebook): BitmapPage {
  return notebook.pages.find((p) => p.id === notebook.activePageId) ?? notebook.pages[0];
}

export function getActiveLayer(notebook: BitmapNotebook): BitmapLayer {
  const page = getActivePage(notebook);
  return page.layers.find((l) => l.id === notebook.activeLayerId) ?? page.layers[page.layers.length - 1];
}

// --- Page CRUD (pure / immutable for Undo/Redo) ---

export function addNotebookPage(notebook: BitmapNotebook, name?: string): BitmapNotebook {
  const nextIndex = notebook.pages.length + 1;
  const page = createBlankBitmapPage(name?.trim() || `Page ${nextIndex}`);
  return {
    ...notebook,
    activePageId: page.id,
    activeLayerId: page.layers[0].id,
    pages: [...notebook.pages, page]
  };
}

export function switchNotebookPage(notebook: BitmapNotebook, pageId: string): BitmapNotebook {
  const target = notebook.pages.find((p) => p.id === pageId);
  if (!target) return notebook;
  const keepLayer = target.layers.some((l) => l.id === notebook.activeLayerId)
    ? notebook.activeLayerId
    : target.layers[target.layers.length - 1]?.id ?? "";
  return {
    ...notebook,
    activePageId: target.id,
    activeLayerId: keepLayer
  };
}

export function renameNotebookPage(notebook: BitmapNotebook, pageId: string, name: string): BitmapNotebook {
  const trimmed = name.trim();
  if (!trimmed) return notebook;
  return {
    ...notebook,
    pages: notebook.pages.map((p) => (p.id === pageId ? { ...p, name: trimmed } : p))
  };
}

export function duplicateNotebookPage(notebook: BitmapNotebook, pageId: string): BitmapNotebook {
  const idx = notebook.pages.findIndex((p) => p.id === pageId);
  if (idx < 0) return notebook;
  const src = notebook.pages[idx];
  const clonedLayers: BitmapLayer[] = src.layers.map((l) => ({
    ...l,
    id: uid("bml")
  }));
  const copy: BitmapPage = {
    id: uid("bmp"),
    name: `${src.name} Copy`,
    visible: src.visible,
    layers: clonedLayers
  };
  const nextPages = [...notebook.pages.slice(0, idx + 1), copy, ...notebook.pages.slice(idx + 1)];
  return {
    ...notebook,
    activePageId: copy.id,
    activeLayerId: copy.layers[copy.layers.length - 1]?.id ?? "",
    pages: nextPages
  };
}

export function deleteNotebookPage(notebook: BitmapNotebook, pageId: string): BitmapNotebook {
  if (notebook.pages.length <= 1) return notebook;
  const idx = notebook.pages.findIndex((p) => p.id === pageId);
  if (idx < 0) return notebook;
  const nextPages = notebook.pages.filter((p) => p.id !== pageId);
  const nextActivePage =
    notebook.activePageId === pageId
      ? nextPages[Math.min(idx, nextPages.length - 1)]
      : nextPages.find((p) => p.id === notebook.activePageId) ?? nextPages[0];
  const nextActiveLayerId = nextActivePage.layers.some((l) => l.id === notebook.activeLayerId)
    ? notebook.activeLayerId
    : nextActivePage.layers[nextActivePage.layers.length - 1]?.id ?? "";
  return {
    ...notebook,
    activePageId: nextActivePage.id,
    activeLayerId: nextActiveLayerId,
    pages: nextPages
  };
}

// --- Layer CRUD (pure / immutable on the active page) ---

function mapActivePage(notebook: BitmapNotebook, fn: (page: BitmapPage) => BitmapPage): BitmapNotebook {
  const active = getActivePage(notebook);
  if (!active) return notebook;
  return {
    ...notebook,
    pages: notebook.pages.map((p) => (p.id === active.id ? fn(p) : p))
  };
}

export function addPageLayer(
  notebook: BitmapNotebook,
  name?: string,
  initialImageDataUrl = ""
): BitmapNotebook {
  const page = getActivePage(notebook);
  const nextLayer = createBlankBitmapLayer(name?.trim() || `Layer ${page.layers.length + 1}`, initialImageDataUrl);
  const nextNb = mapActivePage(notebook, (p) => ({
    ...p,
    layers: [...p.layers, nextLayer]
  }));
  return {
    ...nextNb,
    activeLayerId: nextLayer.id
  };
}

export function deletePageLayer(notebook: BitmapNotebook, layerId: string): BitmapNotebook {
  const page = getActivePage(notebook);
  if (page.layers.length <= 1) return notebook;
  const idx = page.layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return notebook;
  const remaining = page.layers.filter((l) => l.id !== layerId);
  const nextActiveId =
    notebook.activeLayerId === layerId
      ? remaining[Math.min(idx, remaining.length - 1)].id
      : notebook.activeLayerId;
  return {
    ...mapActivePage(notebook, (p) => ({ ...p, layers: remaining })),
    activeLayerId: nextActiveId
  };
}

export function reorderPageLayer(notebook: BitmapNotebook, layerId: string, toIndex: number): BitmapNotebook {
  return mapActivePage(notebook, (p) => {
    const from = p.layers.findIndex((l) => l.id === layerId);
    if (from < 0) return p;
    const clampedTo = clamp(Math.round(toIndex), 0, p.layers.length - 1);
    if (from === clampedTo) return p;
    const next = p.layers.slice();
    const [item] = next.splice(from, 1);
    next.splice(clampedTo, 0, item);
    return { ...p, layers: next };
  });
}

export function renamePageLayer(notebook: BitmapNotebook, layerId: string, name: string): BitmapNotebook {
  const trimmed = name.trim();
  if (!trimmed) return notebook;
  return updatePageLayer(notebook, layerId, { name: trimmed });
}

export function updatePageLayer(
  notebook: BitmapNotebook,
  layerId: string,
  patch: Partial<
    Pick<
      BitmapLayer,
      "visible" | "locked" | "opacity" | "blendMode" | "imageDataUrl" | "name" | "maskDataUrl" | "maskEnabled" | "layerStyles" | "storageFormat"
    >
  >
): BitmapNotebook {
  return mapActivePage(notebook, (p) => ({
    ...p,
    layers: p.layers.map((l) =>
      l.id === layerId
        ? {
            ...l,
            ...patch,
            opacity: patch.opacity !== undefined ? clamp(patch.opacity, 0, 1) : l.opacity
          }
        : l
    )
  }));
}

export function setActivePageLayer(notebook: BitmapNotebook, layerId: string): BitmapNotebook {
  const page = getActivePage(notebook);
  if (!page.layers.some((l) => l.id === layerId)) return notebook;
  return {
    ...notebook,
    activeLayerId: layerId
  };
}

// --- Geometric Affine Mapping (VectorPath 4 corners <-> Notebook Pixel Space) ---

export interface NotebookAffine {
  /** Top-left world corner (anchors[0]). */
  origin: Vec2;
  /** World vector from TL to TR (width axis). */
  u: Vec2;
  /** World vector from TL to BL (height axis). */
  v: Vec2;
}

export function getNotebookAffine(path: VectorPath): NotebookAffine {
  if (path.anchors.length >= 4) {
    const tl = path.anchors[0];
    const tr = path.anchors[1];
    const bl = path.anchors[3];
    return {
      origin: { x: tl.x, y: tl.y },
      u: { x: tr.x - tl.x, y: tr.y - tl.y },
      v: { x: bl.x - tl.x, y: bl.y - tl.y }
    };
  }
  const tl = path.anchors[0] ?? { x: 0, y: 0 };
  return { origin: { x: tl.x, y: tl.y }, u: { x: 100, y: 0 }, v: { x: 0, y: 100 } };
}

/** Map a world-space point into notebook pixel coordinates using the inverse of the 4-corner affine transform. */
export function worldToNotebookPixel(
  path: VectorPath,
  notebook: BitmapNotebook,
  worldPt: Vec2
): Vec2 {
  const { origin, u, v } = getNotebookAffine(path);
  const dx = worldPt.x - origin.x;
  const dy = worldPt.y - origin.y;
  const det = u.x * v.y - u.y * v.x;
  if (Math.abs(det) < 1e-9) return { x: 0, y: 0 };
  const nx = (dx * v.y - dy * v.x) / det;
  const ny = (u.x * dy - u.y * dx) / det;
  return {
    x: nx * notebook.pixelWidth,
    y: ny * notebook.pixelHeight
  };
}

/** Map a notebook pixel coordinate back to artboard world space. */
export function notebookPixelToWorld(
  path: VectorPath,
  notebook: BitmapNotebook,
  pixelPt: Vec2
): Vec2 {
  const { origin, u, v } = getNotebookAffine(path);
  const nx = pixelPt.x / Math.max(1, notebook.pixelWidth);
  const ny = pixelPt.y / Math.max(1, notebook.pixelHeight);
  return {
    x: origin.x + nx * u.x + ny * v.x,
    y: origin.y + nx * u.y + ny * v.y
  };
}

// --- Pure Raster Pixel Operations (Uint8ClampedArray, works in Browser + Vitest Node) ---

export function hexToRgbaBytes(hex: string, alpha = 1): [number, number, number, number] {
  const clean = String(hex || "#000000").trim().replace(/^#/, "");
  let r = 0;
  let g = 0;
  let b = 0;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16) || 0;
    g = parseInt(clean[1] + clean[1], 16) || 0;
    b = parseInt(clean[2] + clean[2], 16) || 0;
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16) || 0;
    g = parseInt(clean.slice(2, 4), 16) || 0;
    b = parseInt(clean.slice(4, 6), 16) || 0;
  }
  const a = Math.round(clamp(alpha, 0, 1) * 255);
  return [r, g, b, a];
}

export function rgbaBytesToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export interface BrushPresetDef {
  id: BitmapBrushPresetId;
  name: string;
  shortLabel: string;
  hardness: number;
  /** Width-to-height ratio (1 = circular, < 1 = flat chisel ellipse). */
  aspect: number;
  /** Default tip angle in degrees. */
  angle: number;
  /** True for crisp aliased pixel brush. */
  aliased: boolean;
  /** Deterministic grain strength (0..1) for charcoal texture. */
  grain: number;
  /** Subtle deterministic positional scatter ratio (0..0.3). */
  scatter: number;
  /** Dab spacing as fraction of radius. */
  spacing: number;
  defaultPressureSize: boolean;
  defaultPressureOpacity: boolean;
}

export const BITMAP_BRUSH_PRESETS: readonly BrushPresetDef[] = [
  {
    id: "hard-round",
    name: "Hard Round",
    shortLabel: "Round",
    hardness: 1.0,
    aspect: 1,
    angle: 0,
    aliased: false,
    grain: 0,
    scatter: 0,
    spacing: 0.2,
    defaultPressureSize: true,
    defaultPressureOpacity: false
  },
  {
    id: "soft-airbrush",
    name: "Soft Airbrush",
    shortLabel: "Airbrush",
    hardness: 0.15,
    aspect: 1,
    angle: 0,
    aliased: false,
    grain: 0,
    scatter: 0,
    spacing: 0.18,
    defaultPressureSize: false,
    defaultPressureOpacity: true
  },
  {
    id: "inking-pen",
    name: "Inking Pen",
    shortLabel: "Inking",
    hardness: 0.95,
    aspect: 1,
    angle: 0,
    aliased: false,
    grain: 0,
    scatter: 0,
    spacing: 0.14,
    defaultPressureSize: true,
    defaultPressureOpacity: false
  },
  {
    id: "flat-chisel",
    name: "Flat Chisel Marker",
    shortLabel: "Chisel",
    hardness: 0.92,
    aspect: 0.35,
    angle: -35,
    aliased: false,
    grain: 0,
    scatter: 0,
    spacing: 0.14,
    defaultPressureSize: false,
    defaultPressureOpacity: false
  },
  {
    id: "textured-charcoal",
    name: "Textured Charcoal",
    shortLabel: "Charcoal",
    hardness: 0.55,
    aspect: 0.85,
    angle: -15,
    aliased: false,
    grain: 0.48,
    scatter: 0.12,
    spacing: 0.22,
    defaultPressureSize: true,
    defaultPressureOpacity: true
  },
  {
    id: "pixel-sharp",
    name: "Pixel / Sharp",
    shortLabel: "Pixel",
    hardness: 1.0,
    aspect: 1,
    angle: 0,
    aliased: true,
    grain: 0,
    scatter: 0,
    spacing: 0.18,
    defaultPressureSize: false,
    defaultPressureOpacity: false
  }
];

export function getBrushPreset(presetId?: BitmapBrushPresetId): BrushPresetDef {
  return BITMAP_BRUSH_PRESETS.find((p) => p.id === presetId) ?? BITMAP_BRUSH_PRESETS[0];
}

/** Deterministic fast 2D hash in [0, 1) for charcoal grain & scatter (zero Math.random). */
function deterministicHash2D(x: number, y: number, seed: number): number {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  n = (n ^ (n >>> 16)) >>> 0;
  return n / 4294967296;
}

/**
 * Apply Surface Pro 4 stylus pressure response curve.
 */
export function applyPressureCurve(rawPressure: number, curve: BitmapPressureCurve): number {
  const p = clamp(rawPressure, 0, 1);
  if (curve === "soft") return Math.pow(p, 0.65);
  if (curve === "firm") return Math.pow(p, 1.5);
  return p;
}

export interface PressureStrokeInput {
  baseRadius: number;
  baseOpacity: number;
  rawPressure: number;
  isPen: boolean;
  pressureSize: boolean;
  pressureOpacity: boolean;
  pressureCurve: BitmapPressureCurve;
  minSizeRatio: number;
}

export function computePressureStrokeParams(input: PressureStrokeInput): { radius: number; opacity: number } {
  const baseR = Math.max(0.5, input.baseRadius);
  const baseOp = clamp(input.baseOpacity, 0, 1);
  if (!input.isPen) {
    return { radius: baseR, opacity: baseOp };
  }
  const curved = applyPressureCurve(input.rawPressure, input.pressureCurve);
  const minRatio = clamp(input.minSizeRatio, 0.05, 1);
  const radius = input.pressureSize
    ? Math.max(0.5, baseR * (minRatio + (1 - minRatio) * curved))
    : baseR;
  const opacity = input.pressureOpacity
    ? clamp(baseOp * (0.1 + 0.9 * curved), 0, 1)
    : baseOp;
  return { radius, opacity };
}

/**
 * Smooth adaptive brush/eraser size stepping for [ and ] hotkeys.
 */
export function stepBrushSize(currentSize: number, direction: 1 | -1, min = 1, max = 300): number {
  const cur = clamp(Math.round(currentSize), min, max);
  const stepFor = (s: number): number => {
    if (s < 10) return 1;
    if (s < 24) return 2;
    if (s < 60) return 5;
    if (s < 150) return 10;
    return 20;
  };
  const step = direction > 0 ? stepFor(cur) : stepFor(Math.max(min, cur - 1));
  return clamp(cur + direction * step, min, max);
}

/**
 * Step brush/eraser hardness by 10% increments for Shift+[ and Shift+].
 */
export function stepBrushHardness(currentHardness: number, direction: 1 | -1): number {
  const pct = Math.round(clamp(currentHardness, 0, 1) * 100);
  const nextPct = clamp(pct + direction * 10, 0, 100);
  return Math.round(nextPct) / 100;
}

/**
 * Parse single-digit (1..9 -> 10%..90%, 0 -> 100%) or rapid two-digit (e.g. 4 then 5 -> 45%)
 * opacity hotkeys within windowMs.
 */
export function parseOpacityDigitKey(
  digit: number,
  prevDigit: number | null,
  prevTimestamp: number,
  now: number,
  windowMs = 450
): { opacity: number; nextPrevDigit: number | null; nextTimestamp: number } {
  const d = clamp(Math.floor(digit), 0, 9);
  if (prevDigit !== null && now - prevTimestamp <= windowMs) {
    const combined = prevDigit * 10 + d;
    const pct = combined === 0 ? 100 : clamp(combined, 1, 100);
    return { opacity: pct / 100, nextPrevDigit: null, nextTimestamp: 0 };
  }
  const singlePct = d === 0 ? 100 : d * 10;
  return { opacity: singlePct / 100, nextPrevDigit: d, nextTimestamp: now };
}

export interface BrushDabOptions {
  presetId?: BitmapBrushPresetId;
  angleDeg?: number;
  selectionMask?: BitmapSelectionMask | null;
  seed?: number;
}

/**
 * Stamp a brush or eraser dab onto an RGBA pixel buffer.
 * Supports all 6 clean-room presets and optional selection mask clipping.
 */
export function stampBrushDab(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  rgba: [number, number, number, number],
  hardness: number,
  erase = false,
  dabOpts?: BrushDabOptions
): void {
  const preset = getBrushPreset(dabOpts?.presetId);
  const r = Math.max(0.5, radius);
  const hard = preset.aliased ? 1 : clamp(hardness, 0, 1);
  const angleRad = ((dabOpts?.angleDeg ?? preset.angle) * Math.PI) / 180;
  const cosA = Math.cos(-angleRad);
  const sinA = Math.sin(-angleRad);
  const invAspect = 1 / Math.max(0.15, preset.aspect);
  const mask = dabOpts?.selectionMask && dabOpts.selectionMask.width === width && dabOpts.selectionMask.height === height
    ? dabOpts.selectionMask.data
    : null;
  const seed = dabOpts?.seed ?? 0;

  const minX = Math.max(0, Math.floor(cx - r - 1));
  const maxX = Math.min(width - 1, Math.ceil(cx + r + 1));
  const minY = Math.max(0, Math.floor(cy - r - 1));
  const maxY = Math.min(height - 1, Math.ceil(cy + r + 1));

  const sr = rgba[0];
  const sg = rgba[1];
  const sb = rgba[2];
  const saBase = rgba[3] / 255;
  if (saBase <= 0) return;

  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - cy;
    const rowPix = y * width;
    const rowOff = rowPix * 4;
    for (let x = minX; x <= maxX; x++) {
      if (mask && mask[rowPix + x] === 0) continue;

      const dx = x + 0.5 - cx;
      let distNorm: number;
      if (preset.aliased) {
        // Crisp aliased pixel square for pixel-sharp
        distNorm = Math.max(Math.abs(dx), Math.abs(dy)) / r;
      } else if (preset.aspect < 0.999) {
        // Rotated elliptical chisel tip
        const rx = dx * cosA - dy * sinA;
        const ry = (dx * sinA + dy * cosA) * invAspect;
        distNorm = Math.hypot(rx, ry) / r;
      } else {
        distNorm = Math.hypot(dx, dy) / r;
      }
      if (distNorm >= 1) continue;

      let falloff = 1;
      if (!preset.aliased && hard < 0.999 && distNorm > hard) {
        const t = (distNorm - hard) / (1 - hard);
        falloff = 1 - t * t * (3 - 2 * t);
      }

      if (preset.grain > 0) {
        const noise = deterministicHash2D(x, y, seed);
        const grainFactor = 1 - preset.grain * (1 - noise);
        // Drop some edge specks for natural charcoal dry-brush tooth
        if (noise < preset.grain * 0.35 * distNorm) continue;
        falloff *= grainFactor;
      }

      const effAlpha = clamp(saBase * falloff, 0, 1);
      if (effAlpha <= 0) continue;

      const idx = rowOff + x * 4;
      if (erase) {
        const dstA = data[idx + 3] / 255;
        const nextA = dstA * (1 - effAlpha);
        data[idx + 3] = Math.round(nextA * 255);
        if (data[idx + 3] === 0) {
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
        }
      } else {
        const dstA = data[idx + 3] / 255;
        const outA = effAlpha + dstA * (1 - effAlpha);
        if (outA <= 0) continue;
        const invOutA = 1 / outA;
        data[idx] = Math.round((sr * effAlpha + data[idx] * dstA * (1 - effAlpha)) * invOutA);
        data[idx + 1] = Math.round((sg * effAlpha + data[idx + 1] * dstA * (1 - effAlpha)) * invOutA);
        data[idx + 2] = Math.round((sb * effAlpha + data[idx + 2] * dstA * (1 - effAlpha)) * invOutA);
        data[idx + 3] = Math.round(outA * 255);
      }
    }
  }
}

export interface PaintStrokeSegmentOptions {
  radius: number;
  rgba: [number, number, number, number];
  hardness: number;
  erase?: boolean;
  presetId?: BitmapBrushPresetId;
  angleDeg?: number;
  pressure0?: number;
  pressure1?: number;
  /** Legacy flag; treated as pressureSize when pressureSize is omitted. */
  pressureEnabled?: boolean;
  pressureSize?: boolean;
  pressureOpacity?: boolean;
  pressureCurve?: BitmapPressureCurve;
  minSizeRatio?: number;
  isPen?: boolean;
  selectionMask?: BitmapSelectionMask | null;
}

/**
 * Interpolate smooth dabs along a stroke segment with preset, pressure curve, and mask support.
 */
export function paintStrokeSegment(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  opts: PaintStrokeSegmentOptions
): void {
  const preset = getBrushPreset(opts.presetId);
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const baseRadius = Math.max(0.5, opts.radius);
  const spacing = Math.max(0.75, baseRadius * preset.spacing);
  const steps = Math.max(1, Math.ceil(dist / spacing));

  const usePressureSize = opts.pressureSize ?? Boolean(opts.pressureEnabled);
  const usePressureOpacity = opts.pressureOpacity ?? Boolean(opts.pressureEnabled);
  const isPen = opts.isPen ?? Boolean(opts.pressureEnabled || opts.pressureSize || opts.pressureOpacity);
  const curve: BitmapPressureCurve = opts.pressureCurve ?? "linear";
  const minSizeRatio = opts.minSizeRatio ?? 0.25;

  const p0 = isPen ? clamp(opts.pressure0 ?? 1, 0.05, 1) : 1;
  const p1 = isPen ? clamp(opts.pressure1 ?? 1, 0.05, 1) : 1;
  const baseOpacity = opts.rgba[3] / 255;

  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 1 : i / steps;
    let x = x0 + (x1 - x0) * t;
    let y = y0 + (y1 - y0) * t;
    const rawP = p0 + (p1 - p0) * t;

    const { radius: r, opacity } = computePressureStrokeParams({
      baseRadius,
      baseOpacity,
      rawPressure: rawP,
      isPen,
      pressureSize: usePressureSize,
      pressureOpacity: usePressureOpacity,
      pressureCurve: curve,
      minSizeRatio
    });

    if (preset.scatter > 0) {
      const sx = (deterministicHash2D(Math.round(x * 4), Math.round(y * 4), i + 17) - 0.5) * 2 * r * preset.scatter;
      const sy = (deterministicHash2D(Math.round(y * 4), Math.round(x * 4), i + 53) - 0.5) * 2 * r * preset.scatter;
      x += sx;
      y += sy;
    }

    const a = Math.round(opacity * 255);
    stampBrushDab(
      data,
      width,
      height,
      x,
      y,
      r,
      [opts.rgba[0], opts.rgba[1], opts.rgba[2], a],
      opts.hardness,
      Boolean(opts.erase),
      {
        presetId: opts.presetId,
        angleDeg: opts.angleDeg,
        selectionMask: opts.selectionMask,
        seed: i
      }
    );
  }
}

/**
 * Compute all mirrored/rotated point coordinates for the active symmetry mode.
 */
export function computeSymmetryTransforms(
  mode: BitmapSymmetryMode,
  radialSpokes: number,
  centerPx: Vec2,
  point: Vec2
): Vec2[] {
  if (mode === "off") return [{ x: point.x, y: point.y }];
  const cx = centerPx.x;
  const cy = centerPx.y;
  const dx = point.x - cx;
  const dy = point.y - cy;

  if (mode === "vertical") {
    return [
      { x: point.x, y: point.y },
      { x: cx - dx, y: point.y }
    ];
  }
  if (mode === "horizontal") {
    return [
      { x: point.x, y: point.y },
      { x: point.x, y: cy - dy }
    ];
  }
  if (mode === "quad") {
    return [
      { x: point.x, y: point.y },
      { x: cx - dx, y: point.y },
      { x: point.x, y: cy - dy },
      { x: cx - dx, y: cy - dy }
    ];
  }
  // Radial symmetry (3..12 spokes)
  const spokes = clamp(Math.round(radialSpokes), 3, 12);
  const out: Vec2[] = [];
  for (let i = 0; i < spokes; i++) {
    const theta = (i * 2 * Math.PI) / spokes;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    out.push({
      x: cx + dx * cosT - dy * sinT,
      y: cy + dx * sinT + dy * cosT
    });
  }
  return out;
}

/**
 * Paint a stroke segment across all active symmetry axes in one pass (single Undo step).
 */
export function paintStrokeSegmentWithSymmetry(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  opts: PaintStrokeSegmentOptions,
  symmetry?: BitmapSymmetrySettings | null
): void {
  if (!symmetry || symmetry.mode === "off") {
    paintStrokeSegment(data, width, height, x0, y0, x1, y1, opts);
    return;
  }
  const centerPx: Vec2 = {
    x: clamp(symmetry.centerX, 0, 1) * width,
    y: clamp(symmetry.centerY, 0, 1) * height
  };
  const starts = computeSymmetryTransforms(symmetry.mode, symmetry.radialSpokes, centerPx, { x: x0, y: y0 });
  const ends = computeSymmetryTransforms(symmetry.mode, symmetry.radialSpokes, centerPx, { x: x1, y: y1 });
  const count = Math.min(starts.length, ends.length);
  for (let i = 0; i < count; i++) {
    paintStrokeSegment(data, width, height, starts[i].x, starts[i].y, ends[i].x, ends[i].y, opts);
  }
}

/**
 * Compute tight bounding box of a selection mask, or null if no pixel is selected.
 */
export function computeMaskBounds(data: Uint8Array, width: number, height: number): Rect | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (data[row + x] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * Rasterize a freehand Lasso polygon into a BitmapSelectionMask using scanline even-odd fill.
 */
export function createLassoSelectionMask(
  width: number,
  height: number,
  polygonPoints: Vec2[]
): BitmapSelectionMask {
  const data = new Uint8Array(width * height);
  if (polygonPoints.length < 3 || width <= 0 || height <= 0) {
    return { width, height, data, bounds: null };
  }

  let polyMinY = height;
  let polyMaxY = -1;
  for (const pt of polygonPoints) {
    if (pt.y < polyMinY) polyMinY = pt.y;
    if (pt.y > polyMaxY) polyMaxY = pt.y;
  }
  const startY = Math.max(0, Math.floor(polyMinY));
  const endY = Math.min(height - 1, Math.ceil(polyMaxY));
  const n = polygonPoints.length;
  const intersections: number[] = [];

  for (let y = startY; y <= endY; y++) {
    const scanY = y + 0.5;
    intersections.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const pi = polygonPoints[i];
      const pj = polygonPoints[j];
      if ((pi.y > scanY) !== (pj.y > scanY)) {
        const xInt = pi.x + ((scanY - pi.y) * (pj.x - pi.x)) / (pj.y - pi.y);
        intersections.push(xInt);
      }
    }
    if (intersections.length < 2) continue;
    intersections.sort((a, b) => a - b);
    const row = y * width;
    for (let k = 0; k + 1 < intersections.length; k += 2) {
      const x0 = Math.max(0, Math.ceil(intersections[k] - 0.5));
      const x1 = Math.min(width - 1, Math.floor(intersections[k + 1] - 0.5));
      for (let x = x0; x <= x1; x++) {
        data[row + x] = 255;
      }
    }
  }

  return { width, height, data, bounds: computeMaskBounds(data, width, height) };
}

/**
 * Contiguous Magic Wand flood-select of similar RGBA pixels within tolerance (0..255).
 */
export function createMagicWandSelectionMask(
  rgbaData: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  tolerance = 32
): BitmapSelectionMask {
  const data = new Uint8Array(width * height);
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
    return { width, height, data, bounds: null };
  }

  const tol = clamp(Math.round(tolerance), 0, 255);
  const startIdx = (sy * width + sx) * 4;
  const tr = rgbaData[startIdx];
  const tg = rgbaData[startIdx + 1];
  const tb = rgbaData[startIdx + 2];
  const ta = rgbaData[startIdx + 3];

  const visited = new Uint8Array(width * height);
  const matches = (x: number, y: number): boolean => {
    const p = y * width + x;
    if (visited[p]) return false;
    const i = p * 4;
    return (
      Math.abs(rgbaData[i] - tr) <= tol &&
      Math.abs(rgbaData[i + 1] - tg) <= tol &&
      Math.abs(rgbaData[i + 2] - tb) <= tol &&
      Math.abs(rgbaData[i + 3] - ta) <= tol
    );
  };

  const stack: number[] = [sx, sy];
  while (stack.length > 0) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    if (y < 0 || y >= height) continue;
    while (x >= 0 && matches(x, y)) x--;
    x++;

    let spanAbove = false;
    let spanBelow = false;
    while (x < width && matches(x, y)) {
      const p = y * width + x;
      visited[p] = 1;
      data[p] = 255;
      if (y > 0) {
        const up = matches(x, y - 1);
        if (!spanAbove && up) {
          stack.push(x, y - 1);
          spanAbove = true;
        } else if (spanAbove && !up) {
          spanAbove = false;
        }
      }
      if (y < height - 1) {
        const down = matches(x, y + 1);
        if (!spanBelow && down) {
          stack.push(x, y + 1);
          spanBelow = true;
        } else if (spanBelow && !down) {
          spanBelow = false;
        }
      }
      x++;
    }
  }

  return { width, height, data, bounds: computeMaskBounds(data, width, height) };
}

export function combineSelectionMasks(
  base: BitmapSelectionMask | null,
  incoming: BitmapSelectionMask,
  mode: "replace" | "add" | "subtract"
): BitmapSelectionMask {
  if (mode === "replace" || !base || base.width !== incoming.width || base.height !== incoming.height) {
    if (mode === "subtract") {
      return { width: incoming.width, height: incoming.height, data: new Uint8Array(incoming.width * incoming.height), bounds: null };
    }
    const copy = new Uint8Array(incoming.data);
    return { width: incoming.width, height: incoming.height, data: copy, bounds: computeMaskBounds(copy, incoming.width, incoming.height) };
  }
  const len = incoming.width * incoming.height;
  const out = new Uint8Array(len);
  if (mode === "add") {
    for (let i = 0; i < len; i++) {
      out[i] = base.data[i] > 0 || incoming.data[i] > 0 ? 255 : 0;
    }
  } else {
    for (let i = 0; i < len; i++) {
      out[i] = base.data[i] > 0 && incoming.data[i] === 0 ? 255 : 0;
    }
  }
  return {
    width: incoming.width,
    height: incoming.height,
    data: out,
    bounds: computeMaskBounds(out, incoming.width, incoming.height)
  };
}

export function invertSelectionMask(mask: BitmapSelectionMask): BitmapSelectionMask {
  const len = mask.width * mask.height;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = mask.data[i] > 0 ? 0 : 255;
  }
  return {
    width: mask.width,
    height: mask.height,
    data: out,
    bounds: computeMaskBounds(out, mask.width, mask.height)
  };
}

export function translateSelectionMask(
  mask: BitmapSelectionMask,
  dx: number,
  dy: number
): BitmapSelectionMask {
  const sx = Math.round(dx);
  const sy = Math.round(dy);
  const out = new Uint8Array(mask.width * mask.height);
  if (Math.abs(sx) < mask.width && Math.abs(sy) < mask.height) {
    const startX = Math.max(0, -sx);
    const endX = Math.min(mask.width, mask.width - sx);
    const startY = Math.max(0, -sy);
    const endY = Math.min(mask.height, mask.height - sy);
    for (let y = startY; y < endY; y++) {
      const srcRow = y * mask.width;
      const dstRow = (y + sy) * mask.width;
      for (let x = startX; x < endX; x++) {
        out[dstRow + x + sx] = mask.data[srcRow + x];
      }
    }
  }
  return {
    width: mask.width,
    height: mask.height,
    data: out,
    bounds: computeMaskBounds(out, mask.width, mask.height)
  };
}

/**
 * Clear (make transparent) all pixels selected by mask. Returns true if any pixel changed.
 */
export function clearSelectedPixels(
  rgbaData: Uint8ClampedArray,
  width: number,
  height: number,
  mask: BitmapSelectionMask
): boolean {
  if (mask.width !== width || mask.height !== height || !mask.bounds) return false;
  let changed = false;
  const { x: bx, y: by, width: bw, height: bh } = mask.bounds;
  const endY = Math.min(height, by + bh);
  const endX = Math.min(width, bx + bw);
  for (let y = Math.max(0, by); y < endY; y++) {
    const row = y * width;
    for (let x = Math.max(0, bx); x < endX; x++) {
      if (mask.data[row + x] === 0) continue;
      const i = (row + x) * 4;
      if (rgbaData[i + 3] !== 0 || rgbaData[i] !== 0 || rgbaData[i + 1] !== 0 || rgbaData[i + 2] !== 0) {
        rgbaData[i] = 0;
        rgbaData[i + 1] = 0;
        rgbaData[i + 2] = 0;
        rgbaData[i + 3] = 0;
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Lift selected pixels into a floating buffer and clear them from the remaining layer buffer.
 */
export function extractSelectedPixels(
  rgbaData: Uint8ClampedArray,
  width: number,
  height: number,
  mask: BitmapSelectionMask
): { floating: Uint8ClampedArray; remaining: Uint8ClampedArray; hasPixels: boolean } {
  const floating = new Uint8ClampedArray(width * height * 4);
  const remaining = new Uint8ClampedArray(rgbaData);
  if (mask.width !== width || mask.height !== height || !mask.bounds) {
    return { floating, remaining, hasPixels: false };
  }
  let hasPixels = false;
  const { x: bx, y: by, width: bw, height: bh } = mask.bounds;
  const endY = Math.min(height, by + bh);
  const endX = Math.min(width, bx + bw);
  for (let y = Math.max(0, by); y < endY; y++) {
    const row = y * width;
    for (let x = Math.max(0, bx); x < endX; x++) {
      if (mask.data[row + x] === 0) continue;
      const i = (row + x) * 4;
      if (remaining[i + 3] > 0) {
        floating[i] = remaining[i];
        floating[i + 1] = remaining[i + 1];
        floating[i + 2] = remaining[i + 2];
        floating[i + 3] = remaining[i + 3];
        remaining[i] = 0;
        remaining[i + 1] = 0;
        remaining[i + 2] = 0;
        remaining[i + 3] = 0;
        hasPixels = true;
      }
    }
  }
  return { floating, remaining, hasPixels };
}

/**
 * Composite a shifted floating pixel buffer over a remaining layer buffer (source-over).
 */
export function compositeFloatingPixels(
  baseData: Uint8ClampedArray,
  floatingData: Uint8ClampedArray,
  width: number,
  height: number,
  dx: number,
  dy: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(baseData);
  const shiftX = Math.round(dx);
  const shiftY = Math.round(dy);
  if (Math.abs(shiftX) >= width || Math.abs(shiftY) >= height) return out;

  const startX = Math.max(0, -shiftX);
  const endX = Math.min(width, width - shiftX);
  const startY = Math.max(0, -shiftY);
  const endY = Math.min(height, height - shiftY);

  for (let sy = startY; sy < endY; sy++) {
    const ty = sy + shiftY;
    for (let sx = startX; sx < endX; sx++) {
      const si = (sy * width + sx) * 4;
      const sa = floatingData[si + 3] / 255;
      if (sa <= 0) continue;
      const ti = (ty * width + (sx + shiftX)) * 4;
      const da = out[ti + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      const inv = 1 / outA;
      out[ti] = Math.round((floatingData[si] * sa + out[ti] * da * (1 - sa)) * inv);
      out[ti + 1] = Math.round((floatingData[si + 1] * sa + out[ti + 1] * da * (1 - sa)) * inv);
      out[ti + 2] = Math.round((floatingData[si + 2] * sa + out[ti + 2] * da * (1 - sa)) * inv);
      out[ti + 3] = Math.round(outA * 255);
    }
  }
  return out;
}

/**
 * Extract boundary pixel edge segments [x0, y0, x1, y1] for marching-ants rendering.
 * Coalesces horizontal/vertical runs for lightweight Surface Pro 4 rendering.
 */
export function extractSelectionContourSegments(mask: BitmapSelectionMask): number[] {
  const segs: number[] = [];
  if (!mask.bounds) return segs;
  const { width, height, data } = mask;
  const { x: bx, y: by, width: bw, height: bh } = mask.bounds;
  const x0 = Math.max(0, bx);
  const y0 = Math.max(0, by);
  const x1 = Math.min(width - 1, bx + bw - 1);
  const y1 = Math.min(height - 1, by + bh - 1);

  const isSel = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] > 0;

  // Horizontal edges (top and bottom of selected pixels)
  for (let y = y0; y <= y1; y++) {
    let topRunStart = -1;
    let botRunStart = -1;
    for (let x = x0; x <= x1 + 1; x++) {
      const cur = x <= x1 && isSel(x, y);
      const topEdge = cur && !isSel(x, y - 1);
      const botEdge = cur && !isSel(x, y + 1);
      if (topEdge) {
        if (topRunStart < 0) topRunStart = x;
      } else if (topRunStart >= 0) {
        segs.push(topRunStart, y, x, y);
        topRunStart = -1;
      }
      if (botEdge) {
        if (botRunStart < 0) botRunStart = x;
      } else if (botRunStart >= 0) {
        segs.push(botRunStart, y + 1, x, y + 1);
        botRunStart = -1;
      }
    }
  }
  // Vertical edges (left and right of selected pixels)
  for (let x = x0; x <= x1; x++) {
    let leftRunStart = -1;
    let rightRunStart = -1;
    for (let y = y0; y <= y1 + 1; y++) {
      const cur = y <= y1 && isSel(x, y);
      const leftEdge = cur && !isSel(x - 1, y);
      const rightEdge = cur && !isSel(x + 1, y);
      if (leftEdge) {
        if (leftRunStart < 0) leftRunStart = y;
      } else if (leftRunStart >= 0) {
        segs.push(x, leftRunStart, x, y);
        leftRunStart = -1;
      }
      if (rightEdge) {
        if (rightRunStart < 0) rightRunStart = y;
      } else if (rightRunStart >= 0) {
        segs.push(x + 1, rightRunStart, x + 1, y);
        rightRunStart = -1;
      }
    }
  }
  return segs;
}

/**
 * Iterative scanline contiguous flood fill (no recursion stack overflow).
 * Respects optional selectionMask when present. Returns true if any pixel changed.
 */
export function floodFillRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  fillRgba: [number, number, number, number],
  tolerance = 24,
  selectionMask?: BitmapSelectionMask | null
): boolean {
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return false;

  const mask =
    selectionMask && selectionMask.bounds && selectionMask.width === width && selectionMask.height === height
      ? selectionMask.data
      : null;
  if (mask && mask[sy * width + sx] === 0) return false;

  const tol = clamp(Math.round(tolerance), 0, 255);
  const startIdx = (sy * width + sx) * 4;
  const tr = data[startIdx];
  const tg = data[startIdx + 1];
  const tb = data[startIdx + 2];
  const ta = data[startIdx + 3];

  const [fr, fg, fb, fa] = fillRgba;
  if (tr === fr && tg === fg && tb === fb && ta === fa) return false;

  const visited = new Uint8Array(width * height);
  const matches = (x: number, y: number): boolean => {
    const p = y * width + x;
    if (visited[p]) return false;
    if (mask && mask[p] === 0) return false;
    const i = p * 4;
    return (
      Math.abs(data[i] - tr) <= tol &&
      Math.abs(data[i + 1] - tg) <= tol &&
      Math.abs(data[i + 2] - tb) <= tol &&
      Math.abs(data[i + 3] - ta) <= tol
    );
  };

  const stack: number[] = [sx, sy];
  let changed = false;

  while (stack.length > 0) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    if (y < 0 || y >= height) continue;

    while (x >= 0 && matches(x, y)) x--;
    x++;

    let spanAbove = false;
    let spanBelow = false;
    while (x < width && matches(x, y)) {
      const p = y * width + x;
      visited[p] = 1;
      const i = p * 4;
      data[i] = fr;
      data[i + 1] = fg;
      data[i + 2] = fb;
      data[i + 3] = fa;
      changed = true;

      if (y > 0) {
        const upMatch = matches(x, y - 1);
        if (!spanAbove && upMatch) {
          stack.push(x, y - 1);
          spanAbove = true;
        } else if (spanAbove && !upMatch) {
          spanAbove = false;
        }
      }
      if (y < height - 1) {
        const downMatch = matches(x, y + 1);
        if (!spanBelow && downMatch) {
          stack.push(x, y + 1);
          spanBelow = true;
        } else if (spanBelow && !downMatch) {
          spanBelow = false;
        }
      }
      x++;
    }
  }

  return changed;
}

/**
 * Translate a layer's RGBA pixels by integer (dx, dy) into a fresh transparent buffer of the same size.
 */
export function translateLayerRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  dx: number,
  dy: number
): Uint8ClampedArray {
  const shiftX = Math.round(dx);
  const shiftY = Math.round(dy);
  const out = new Uint8ClampedArray(width * height * 4);
  if (Math.abs(shiftX) >= width || Math.abs(shiftY) >= height) return out;

  const srcStartX = Math.max(0, -shiftX);
  const srcEndX = Math.min(width, width - shiftX);
  const srcStartY = Math.max(0, -shiftY);
  const srcEndY = Math.min(height, height - shiftY);

  for (let sy = srcStartY; sy < srcEndY; sy++) {
    const ty = sy + shiftY;
    const srcOff = (sy * width + srcStartX) * 4;
    const dstOff = (ty * width + (srcStartX + shiftX)) * 4;
    const rowBytes = (srcEndX - srcStartX) * 4;
    out.set(data.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
  return out;
}

export function samplePixelRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number
): { hex: string; alpha: number; r: number; g: number; b: number } {
  const px = clamp(Math.floor(x), 0, Math.max(0, width - 1));
  const py = clamp(Math.floor(y), 0, Math.max(0, height - 1));
  const idx = (py * width + px) * 4;
  const r = data[idx] ?? 0;
  const g = data[idx + 1] ?? 0;
  const b = data[idx + 2] ?? 0;
  const a = (data[idx + 3] ?? 0) / 255;
  return { hex: rgbaBytesToHex(r, g, b), alpha: a, r, g, b };
}

function blendChannel(src: number, dst: number, mode: BitmapBlendMode): number {
  switch (mode) {
    case "multiply":
      return src * dst;
    case "screen":
      return 1 - (1 - src) * (1 - dst);
    case "overlay":
      return dst < 0.5 ? 2 * src * dst : 1 - 2 * (1 - src) * (1 - dst);
    case "source-over":
    default:
      return src;
  }
}

/**
 * Software-composite a stack of raster layers (bottom-to-top) with visibility, opacity,
 * and blend modes (Normal, Multiply, Screen, Overlay).
 */
export function compositePageLayers(
  layers: {
    data: Uint8ClampedArray;
    visible: boolean;
    opacity: number;
    blendMode: BitmapBlendMode;
    maskData?: Uint8ClampedArray;
    maskEnabled?: boolean;
  }[],
  width: number,
  height: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const pixelCount = width * height;

  for (const layer of layers) {
    if (!layer.visible || layer.opacity <= 0) continue;
    const op = clamp(layer.opacity, 0, 1);
    const src = layer.data;
    const mode = layer.blendMode;
    const useMask = Boolean(layer.maskData && layer.maskEnabled !== false && layer.maskData.length >= pixelCount * 4);
    const mask = useMask ? layer.maskData! : null;

    for (let p = 0; p < pixelCount; p++) {
      const i = p * 4;
      let maskAlpha = 1;
      if (mask) {
        // Grayscale luminance (white=1 reveal, black=0 hide)
        maskAlpha = (0.299 * mask[i] + 0.587 * mask[i + 1] + 0.114 * mask[i + 2]) / 255;
        if (maskAlpha <= 0) continue;
      }
      const sa = (src[i + 3] / 255) * op * maskAlpha;
      if (sa <= 0) continue;

      const sr = src[i] / 255;
      const sg = src[i + 1] / 255;
      const sb = src[i + 2] / 255;

      const da = out[i + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;

      if (da <= 0) {
        out[i] = Math.round(sr * 255);
        out[i + 1] = Math.round(sg * 255);
        out[i + 2] = Math.round(sb * 255);
        out[i + 3] = Math.round(outA * 255);
      } else {
        const dr = out[i] / 255;
        const dg = out[i + 1] / 255;
        const db = out[i + 2] / 255;
        const br = blendChannel(sr, dr, mode);
        const bg = blendChannel(sg, dg, mode);
        const bb = blendChannel(sb, db, mode);

        // W3C Compositing & Blending formula:
        // Cr = (1 - da)*sa*Cs + (1 - sa)*da*Cd + sa*da*B(Cs, Cd)
        const invOutA = 1 / outA;
        const rr = ((1 - da) * sa * sr + (1 - sa) * da * dr + sa * da * br) * invOutA;
        const rg = ((1 - da) * sa * sg + (1 - sa) * da * dg + sa * da * bg) * invOutA;
        const rb = ((1 - da) * sa * sb + (1 - sa) * da * db + sa * da * bb) * invOutA;

        out[i] = Math.round(clamp(rr, 0, 1) * 255);
        out[i + 1] = Math.round(clamp(rg, 0, 1) * 255);
        out[i + 2] = Math.round(clamp(rb, 0, 1) * 255);
        out[i + 3] = Math.round(clamp(outA, 0, 1) * 255);
      }
    }
  }

  return out;
}

// --- Fast Browser Offscreen Canvas Cache (Surface Pro 4 optimized) ---

interface DecodedImageEntry {
  img: HTMLImageElement | HTMLCanvasElement;
  loaded: boolean;
}

interface CompositeCacheEntry {
  signature: string;
  canvas: HTMLCanvasElement;
}

interface LiveLayerOverride {
  notebookId: string;
  pageId: string;
  layerId: string;
  canvas: HTMLCanvasElement;
  /** When true, this live canvas overrides the layer's mask instead of its color pixels. */
  isMask?: boolean;
}

const imageCache = new Map<string, DecodedImageEntry>();
/** Retains the last decoded frame per layerId so Undo/Redo async decode never flashes blank. */
const lastDecodedLayerFrame = new Map<string, HTMLImageElement | HTMLCanvasElement>();
const compositeCache = new Map<string, CompositeCacheEntry>();
const readyListeners = new Set<() => void>();
let liveOverride: LiveLayerOverride | null = null;

/**
 * Synchronously prime the decoded image cache from an already-rendered offscreen canvas
 * BEFORE clearing liveOverride on pen-up / tool commit — eliminates the async img.onload flicker.
 */
export function primeBitmapLayerCache(
  dataUrl: string,
  sourceCanvas: HTMLCanvasElement,
  layerId?: string
): void {
  if (!dataUrl || !sourceCanvas || typeof document === "undefined") return;
  const snap = document.createElement("canvas");
  snap.width = Math.max(1, sourceCanvas.width);
  snap.height = Math.max(1, sourceCanvas.height);
  const sctx = snap.getContext("2d");
  if (!sctx) return;
  sctx.drawImage(sourceCanvas, 0, 0);
  imageCache.set(dataUrl, { img: snap, loaded: true });
  if (layerId) {
    lastDecodedLayerFrame.set(layerId, snap);
  }
}

export function subscribeBitmapCacheReady(listener: () => void): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

function notifyCacheReady(): void {
  for (const fn of readyListeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function setLiveBitmapLayerOverride(override: LiveLayerOverride | null): void {
  liveOverride = override;
  if (override) {
    compositeCache.delete(override.notebookId);
  }
}

export function invalidateNotebookComposite(notebookId?: string): void {
  if (notebookId) {
    compositeCache.delete(notebookId);
  } else {
    compositeCache.clear();
  }
}

function getOrLoadImage(
  dataUrl: string,
  fallbackLayerKey?: string
): HTMLImageElement | HTMLCanvasElement | null {
  if (!dataUrl || typeof Image === "undefined") return null;
  const existing = imageCache.get(dataUrl);
  if (existing) {
    if (existing.loaded) {
      if (fallbackLayerKey) lastDecodedLayerFrame.set(fallbackLayerKey, existing.img);
      return existing.img;
    }
    return fallbackLayerKey ? lastDecodedLayerFrame.get(fallbackLayerKey) ?? null : null;
  }
  const img = new Image();
  const entry: DecodedImageEntry = { img, loaded: false };
  imageCache.set(dataUrl, entry);
  img.onload = () => {
    entry.loaded = true;
    if (fallbackLayerKey) lastDecodedLayerFrame.set(fallbackLayerKey, img);
    compositeCache.clear();
    notifyCacheReady();
  };
  img.onerror = () => {
    imageCache.delete(dataUrl);
  };
  img.src = dataUrl;
  if (img.complete && img.naturalWidth > 0) {
    entry.loaded = true;
    if (fallbackLayerKey) lastDecodedLayerFrame.set(fallbackLayerKey, img);
    return img;
  }
  return fallbackLayerKey ? lastDecodedLayerFrame.get(fallbackLayerKey) ?? null : null;
}

function computePageSignature(nb: BitmapNotebook, page: BitmapPage): string {
  const parts: string[] = [nb.id, page.id, String(nb.pixelWidth), String(nb.pixelHeight), page.visible ? "1" : "0"];
  for (const l of page.layers) {
    parts.push(
      l.id,
      l.visible ? "1" : "0",
      l.opacity.toFixed(3),
      l.blendMode,
      String(l.imageDataUrl.length),
      l.imageDataUrl.slice(-24),
      l.maskEnabled === false ? "M0" : "M1",
      String(l.maskDataUrl?.length ?? 0),
      (l.maskDataUrl ?? "").slice(-16),
      hashLayerStyles(l.layerStyles)
    );
  }
  if (liveOverride && liveOverride.notebookId === nb.id && liveOverride.pageId === page.id) {
    parts.push("LIVE:" + liveOverride.layerId + ":" + String(Math.random()));
  }
  return parts.join("|");
}

/**
 * Return a cached offscreen HTMLCanvasElement containing the flattened active page of a notebook.
 * Re-composites only when layers change (or during an active live brush stroke).
 */
export function getNotebookCompositeCanvas(notebook: BitmapNotebook): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const page = getActivePage(notebook);
  if (!page) return null;

  const isLive = Boolean(liveOverride && liveOverride.notebookId === notebook.id && liveOverride.pageId === page.id);
  const sig = isLive ? "" : computePageSignature(notebook, page);
  const cached = compositeCache.get(notebook.id);
  if (!isLive && cached && cached.signature === sig) {
    return cached.canvas;
  }

  const canvas = cached?.canvas ?? document.createElement("canvas");
  if (canvas.width !== notebook.pixelWidth || canvas.height !== notebook.pixelHeight) {
    canvas.width = Math.max(1, notebook.pixelWidth);
    canvas.height = Math.max(1, notebook.pixelHeight);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (page.visible) {
    for (const layer of page.layers) {
      if (!layer.visible || layer.opacity <= 0) continue;
      const isLiveColor = Boolean(
        liveOverride &&
        !liveOverride.isMask &&
        liveOverride.notebookId === notebook.id &&
        liveOverride.pageId === page.id &&
        liveOverride.layerId === layer.id
      );
      const isLiveMask = Boolean(
        liveOverride &&
        liveOverride.isMask &&
        liveOverride.notebookId === notebook.id &&
        liveOverride.pageId === page.id &&
        liveOverride.layerId === layer.id
      );
      const hasActiveMask = Boolean((layer.maskDataUrl || isLiveMask) && layer.maskEnabled !== false);
      const hasStyles = hasActiveLayerStyles(layer.layerStyles);

      ctx.save();
      ctx.globalAlpha = clamp(layer.opacity, 0, 1);
      ctx.globalCompositeOperation = layer.blendMode;

      if (hasActiveMask || hasStyles) {
        // Composite layer (and optional mask) into a temporary canvas, then apply non-destructive layer styles
        const tmp = document.createElement("canvas");
        tmp.width = canvas.width;
        tmp.height = canvas.height;
        const tctx = tmp.getContext("2d");
        if (tctx) {
          if (isLiveColor) {
            tctx.drawImage(liveOverride!.canvas, 0, 0);
          } else if (layer.imageDataUrl) {
            const img = getOrLoadImage(layer.imageDataUrl, layer.id);
            if (img) tctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          }
          if (hasActiveMask) {
            const maskCanvas = document.createElement("canvas");
            maskCanvas.width = canvas.width;
            maskCanvas.height = canvas.height;
            const mctx = maskCanvas.getContext("2d");
            if (mctx) {
              if (isLiveMask) {
                mctx.drawImage(liveOverride!.canvas, 0, 0, canvas.width, canvas.height);
              } else if (layer.maskDataUrl) {
                const mImg = getOrLoadImage(layer.maskDataUrl, layer.id + ":mask");
                if (mImg) mctx.drawImage(mImg, 0, 0, canvas.width, canvas.height);
                else {
                  mctx.fillStyle = "#ffffff";
                  mctx.fillRect(0, 0, canvas.width, canvas.height);
                }
              }
              const lData = tctx.getImageData(0, 0, canvas.width, canvas.height);
              const mData = mctx.getImageData(0, 0, canvas.width, canvas.height).data;
              const ld = lData.data;
              for (let i = 0; i < ld.length; i += 4) {
                if (ld[i + 3] === 0) continue;
                const lum = (0.299 * mData[i] + 0.587 * mData[i + 1] + 0.114 * mData[i + 2]) / 255;
                ld[i + 3] = Math.round(ld[i + 3] * lum);
              }
              tctx.putImageData(lData, 0, 0);
            }
          }
          const finalLayerCanvas = hasStyles
            ? renderStyledBitmapLayer(
                tmp,
                layer.layerStyles,
                isLiveColor || isLiveMask
                  ? undefined
                  : {
                      layerId: layer.id,
                      srcRevision: `${layer.imageDataUrl.length}:${layer.imageDataUrl.slice(-24)}:${layer.maskEnabled === false ? "0" : "1"}:${(layer.maskDataUrl ?? "").slice(-16)}`
                    }
              )
            : tmp;
          ctx.drawImage(finalLayerCanvas, 0, 0);
        }
      } else if (isLiveColor) {
        ctx.drawImage(liveOverride!.canvas, 0, 0);
      } else if (layer.imageDataUrl) {
        const img = getOrLoadImage(layer.imageDataUrl, layer.id);
        if (img) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        }
      }
      ctx.restore();
    }
  }

  if (!isLive) {
    compositeCache.set(notebook.id, { signature: sig, canvas });
  }
  return canvas;
}

/**
 * Load a specific BitmapLayer's PNG data URL into a fresh editable HTMLCanvasElement.
 */
export async function loadLayerToCanvas(
  notebook: BitmapNotebook,
  layer: BitmapLayer
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, notebook.pixelWidth);
  canvas.height = Math.max(1, notebook.pixelHeight);
  const ctx = canvas.getContext("2d");
  if (!ctx || !layer.imageDataUrl) return canvas;

  const existing = imageCache.get(layer.imageDataUrl);
  if (existing && existing.loaded) {
    ctx.drawImage(existing.img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  await new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => {
      imageCache.set(layer.imageDataUrl, { img, loaded: true });
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve();
    };
    img.onerror = () => resolve();
    img.src = layer.imageDataUrl;
  });
  return canvas;
}

/**
 * Produce a PNG data URL representing the notebook's active page composite.
 * In browser environments, uses the offscreen composite canvas; in Node/test environments,
 * falls back cleanly to the topmost visible layer's PNG data URL.
 */
export function getNotebookCompositeDataUrl(notebook: BitmapNotebook): string {
  const canvas = getNotebookCompositeCanvas(notebook);
  if (canvas) {
    try {
      return canvas.toDataURL("image/png");
    } catch {
      // fall through
    }
  }
  const page = getActivePage(notebook);
  if (!page || !page.visible) return "";
  for (let i = page.layers.length - 1; i >= 0; i--) {
    const l = page.layers[i];
    if (l.visible && l.opacity > 0 && l.imageDataUrl) {
      return l.imageDataUrl;
    }
  }
  return "";
}

// ===========================================================================
// Bitmap Type tool: rasterize text into a new layer
// ===========================================================================

export interface BitmapTextStyle {
  fontFamilyCss: string;
  /** Font size in notebook pixels. */
  fontSizePx: number;
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
  align: "left" | "center" | "right";
  color: string;
  lineHeight?: number;
}

/** Layer name for committed bitmap text: "Text: <first 20 chars>". */
export function bitmapTextLayerName(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const snippet = Array.from(flat).slice(0, 20).join("");
  return `Text: ${snippet || "Text"}`;
}

/**
 * Convert a point size to notebook pixels.
 * 1 pt = 96/72 document px; scaled by the notebook's pixel density relative to its
 * on-artboard width (notebookPixelWidth / notebookWorldWidth).
 */
export function bitmapTextPixelSize(
  fontSizePt: number,
  notebookPixelWidth: number,
  notebookWorldWidth: number
): number {
  const docPx = Math.max(1, fontSizePt) * (96 / 72);
  const ratio =
    notebookWorldWidth > 0 && notebookPixelWidth > 0 ? notebookPixelWidth / notebookWorldWidth : 1;
  return Math.max(1, docPx * ratio);
}

/** World-space width of a notebook's placed frame (length of its top edge). */
export function notebookWorldWidth(path: VectorPath): number {
  const { u } = getNotebookAffine(path);
  return Math.hypot(u.x, u.y);
}

/**
 * Draw multi-line text onto a fresh transparent layer canvas at notebook pixel resolution.
 * (x, y) is the anchor: left edge for left align, center for center, right edge for right align;
 * y is the top of the first line.
 */
export function renderBitmapTextToLayer(
  width: number,
  height: number,
  text: string,
  x: number,
  y: number,
  style: BitmapTextStyle
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  rasterizeTextOnCanvas(ctx, text, x, y, style);
  return canvas;
}

export function rasterizeTextOnCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  style: BitmapTextStyle
): void {
  const size = Math.max(1, style.fontSizePx);
  const lineHeight = size * (style.lineHeight ?? 1.2);
  ctx.save();
  ctx.font = `${style.fontStyle === "italic" ? "italic " : ""}${style.fontWeight === "bold" ? "bold " : ""}${size}px ${style.fontFamilyCss}`;
  ctx.fillStyle = style.color;
  ctx.textAlign = style.align;
  ctx.textBaseline = "top";
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((line, i) => {
    if (line.length > 0) ctx.fillText(line, x, y + i * lineHeight);
  });
  ctx.restore();
}

// ===========================================================================
// Bitmap Move / Manipulate: pixel-space affine transforms
// ===========================================================================

export interface BitmapAffineTransform {
  tx: number;
  ty: number;
  scaleX: number;
  scaleY: number;
  rotationRad: number;
  pivotX: number;
  pivotY: number;
}

export const IDENTITY_BITMAP_TRANSFORM: BitmapAffineTransform = {
  tx: 0,
  ty: 0,
  scaleX: 1,
  scaleY: 1,
  rotationRad: 0,
  pivotX: 0,
  pivotY: 0
};

/**
 * Apply the transform to a point: translate by (tx, ty) after scaling and rotating
 * around the pivot.
 *   p' = pivot + R * S * (p - pivot) + (tx, ty)
 */
export function transformBitmapPoint(p: Vec2, t: BitmapAffineTransform): Vec2 {
  const sx = (p.x - t.pivotX) * t.scaleX;
  const sy = (p.y - t.pivotY) * t.scaleY;
  const c = Math.cos(t.rotationRad);
  const sn = Math.sin(t.rotationRad);
  return {
    x: t.pivotX + sx * c - sy * sn + t.tx,
    y: t.pivotY + sx * sn + sy * c + t.ty
  };
}

/** Inverse mapping: destination point -> source point. */
export function inverseTransformBitmapPoint(p: Vec2, t: BitmapAffineTransform): Vec2 {
  const dx = p.x - t.tx - t.pivotX;
  const dy = p.y - t.ty - t.pivotY;
  const c = Math.cos(t.rotationRad);
  const sn = Math.sin(t.rotationRad);
  const rx = dx * c + dy * sn;
  const ry = -dx * sn + dy * c;
  const sx = Math.abs(t.scaleX) < 1e-9 ? 1e-9 : t.scaleX;
  const sy = Math.abs(t.scaleY) < 1e-9 ? 1e-9 : t.scaleY;
  return { x: t.pivotX + rx / sx, y: t.pivotY + ry / sy };
}

export function isIdentityBitmapTransform(t: BitmapAffineTransform): boolean {
  return (
    Math.abs(t.tx) < 1e-6 &&
    Math.abs(t.ty) < 1e-6 &&
    Math.abs(t.scaleX - 1) < 1e-6 &&
    Math.abs(t.scaleY - 1) < 1e-6 &&
    Math.abs(t.rotationRad) < 1e-9
  );
}

/** Tight bounds of non-transparent pixels (alpha > 0), or null if the canvas is empty. */
export function computeLayerNonTransparentBounds(
  canvas: HTMLCanvasElement
): Rect | null {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const { width, height } = canvas;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/** Tight bounds of selected pixels in a selection mask, or null if empty. */
export function computeSelectionMaskBounds(
  mask: Uint8Array | BitmapSelectionMask,
  width: number,
  height: number
): Rect | null {
  const data = mask instanceof Uint8Array ? mask : mask.data;
  return computeMaskBounds(data, width, height);
}

/**
 * Draw `srcCanvas` transformed by the affine transform onto a fresh transparent canvas
 * of targetWidth x targetHeight.
 */
export function applyAffineTransformToBitmap(
  srcCanvas: HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number,
  transform: BitmapAffineTransform
): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(targetWidth));
  out.height = Math.max(1, Math.round(targetHeight));
  const ctx = out.getContext("2d");
  if (!ctx) return out;
  const t = transform;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(t.tx, t.ty);
  ctx.translate(t.pivotX, t.pivotY);
  ctx.rotate(t.rotationRad);
  ctx.scale(t.scaleX, t.scaleY);
  ctx.translate(-t.pivotX, -t.pivotY);
  ctx.drawImage(srcCanvas, 0, 0);
  ctx.restore();
  return out;
}

/**
 * Transform a selection mask by the same affine transform (inverse mapping with
 * nearest-neighbour sampling so the mask stays binary).
 */
export function transformSelectionMask(
  mask: BitmapSelectionMask,
  width: number,
  height: number,
  transform: BitmapAffineTransform
): BitmapSelectionMask {
  const out = new Uint8Array(width * height);
  if (!isIdentityBitmapTransform(transform)) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const src = inverseTransformBitmapPoint({ x: x + 0.5, y: y + 0.5 }, transform);
        const sx = Math.floor(src.x);
        const sy = Math.floor(src.y);
        if (sx < 0 || sy < 0 || sx >= mask.width || sy >= mask.height) continue;
        out[y * width + x] = mask.data[sy * mask.width + sx] > 0 ? 255 : 0;
      }
    }
  } else {
    const w = Math.min(width, mask.width);
    const h = Math.min(height, mask.height);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) out[y * width + x] = mask.data[y * mask.width + x];
    }
  }
  return { width, height, data: out, bounds: computeMaskBounds(out, width, height) };
}

export type BitmapManipulateHandle =
  | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w"
  | "rotate"
  | "inside";

/**
 * Compute the new transform for a resize-handle drag.
 * `bounds` is the untransformed box; `start` and `current` are pointer positions in
 * notebook pixels. Edge handles scale one axis; corner handles scale both.
 * Shift keeps aspect ratio. Scaling is anchored at the opposite corner/edge.
 */
export function computeBitmapResizeTransform(
  bounds: Rect,
  handle: BitmapManipulateHandle,
  start: Vec2,
  current: Vec2,
  keepAspect: boolean
): BitmapAffineTransform {
  const left = bounds.x;
  const top = bounds.y;
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const isResize = handle !== "rotate" && handle !== "inside";
  const hasW = isResize && handle.includes("w");
  const hasE = isResize && handle.includes("e");
  const hasN = isResize && handle.includes("n");
  const hasS = isResize && handle.includes("s");
  const dx = current.x - start.x;
  const dy = current.y - start.y;

  let pivotX = cx;
  let pivotY = cy;
  if (hasW) pivotX = right;
  if (hasE) pivotX = left;
  if (hasN) pivotY = bottom;
  if (hasS) pivotY = top;

  let scaleX = 1;
  let scaleY = 1;
  const minScale = 0.01;
  if ((hasW || hasE) && bounds.width > 0) {
    const anchorToHandle = hasE ? bounds.width : -bounds.width;
    scaleX = (anchorToHandle + dx) / anchorToHandle;
  }
  if ((hasN || hasS) && bounds.height > 0) {
    const anchorToHandle = hasS ? bounds.height : -bounds.height;
    scaleY = (anchorToHandle + dy) / anchorToHandle;
  }
  if (keepAspect) {
    if ((hasW || hasE) && (hasN || hasS)) {
      const s = Math.abs(scaleX - 1) >= Math.abs(scaleY - 1) ? scaleX : scaleY;
      scaleX = s;
      scaleY = s;
    } else if (hasW || hasE) {
      scaleY = scaleX;
      pivotY = cy;
    } else if (hasN || hasS) {
      scaleX = scaleY;
      pivotX = cx;
    }
  }
  if (Math.abs(scaleX) < minScale) scaleX = scaleX < 0 ? -minScale : minScale;
  if (Math.abs(scaleY) < minScale) scaleY = scaleY < 0 ? -minScale : minScale;
  return { tx: 0, ty: 0, scaleX, scaleY, rotationRad: 0, pivotX, pivotY };
}

/** Rotation angle from pivot to pointer, optionally snapped to 15° increments. */
export function computeRotationAngle(
  pivot: Vec2,
  start: Vec2,
  current: Vec2,
  snap15: boolean
): number {
  const a0 = Math.atan2(start.y - pivot.y, start.x - pivot.x);
  const a1 = Math.atan2(current.y - pivot.y, current.x - pivot.x);
  let delta = a1 - a0;
  if (snap15) {
    const step = Math.PI / 12;
    delta = Math.round(delta / step) * step;
  }
  return delta;
}

/** Whether bitmap transform handles should be drawn for the current studio/tool state. */
export function shouldShowBitmapTransformHandles(
  studioMode: string | undefined,
  bitmapTool: string | undefined
): boolean {
  return studioMode === "bitmap" && bitmapTool === "bitmap-move";
}

/** Whether the vector Select bounding box / handles may be drawn. */
export function shouldShowVectorSelectionHandles(studioMode: string | undefined): boolean {
  return studioMode !== "bitmap";
}


// ===========================================================================
// Proposal 7: Marquee + Feather, Retouch Tools, Layer Ops & Masks, Crop, Align
// ===========================================================================

/** Load a layer's mask PNG into an editable canvas (defaults to solid white = fully revealed). */
export async function loadLayerMaskToCanvas(
  notebook: BitmapNotebook,
  layer: BitmapLayer
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, notebook.pixelWidth);
  canvas.height = Math.max(1, notebook.pixelHeight);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!layer.maskDataUrl) return canvas;

  const existing = imageCache.get(layer.maskDataUrl);
  if (existing && existing.loaded) {
    ctx.drawImage(existing.img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  await new Promise<void>((resolve) => {
    const img = new Image();
    img.onload = () => {
      imageCache.set(layer.maskDataUrl!, { img, loaded: true });
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve();
    };
    img.onerror = () => resolve();
    img.src = layer.maskDataUrl!;
  });
  return canvas;
}

/** Create a rectangular pixel selection mask (0 or 255). */
export function createRectSelectionMask(width: number, height: number, rect: Rect): BitmapSelectionMask {
  const data = new Uint8Array(width * height);
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(height, Math.ceil(rect.y + rect.height));
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    for (let x = x0; x < x1; x++) {
      data[row + x] = 255;
    }
  }
  return { width, height, data, bounds: computeMaskBounds(data, width, height) };
}

/** Create an elliptical pixel selection mask (0 or 255). */
export function createEllipseSelectionMask(width: number, height: number, rect: Rect): BitmapSelectionMask {
  const data = new Uint8Array(width * height);
  if (rect.width <= 0 || rect.height <= 0) {
    return { width, height, data, bounds: null };
  }
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const rx = rect.width / 2;
  const ry = rect.height / 2;
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(height, Math.ceil(rect.y + rect.height));
  for (let y = y0; y < y1; y++) {
    const dy = (y + 0.5 - cy) / ry;
    const dy2 = dy * dy;
    const row = y * width;
    for (let x = x0; x < x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      if (dx * dx + dy2 <= 1) {
        data[row + x] = 255;
      }
    }
  }
  return { width, height, data, bounds: computeMaskBounds(data, width, height) };
}

/**
 * Feather a selection mask with a fast separable box blur (3 passes approximates Gaussian).
 * radiusPx is clamped to 0..40. Returns a new BitmapSelectionMask.
 */
export function featherSelectionMask(mask: BitmapSelectionMask, radiusPx: number): BitmapSelectionMask {
  const r = Math.round(clamp(radiusPx, 0, 40));
  if (r <= 0 || !mask.bounds) {
    return {
      width: mask.width,
      height: mask.height,
      data: new Uint8Array(mask.data),
      bounds: mask.bounds ? { ...mask.bounds } : null
    };
  }
  const { width, height } = mask;
  let cur = new Float32Array(mask.data.length);
  for (let i = 0; i < mask.data.length; i++) cur[i] = mask.data[i];
  const tmp = new Float32Array(mask.data.length);
  const boxR = Math.max(1, Math.round(r * 0.6));
  const win = boxR * 2 + 1;

  for (let pass = 0; pass < 3; pass++) {
    // Horizontal pass
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sum = 0;
      for (let k = -boxR; k <= boxR; k++) {
        sum += cur[row + clamp(k, 0, width - 1)];
      }
      for (let x = 0; x < width; x++) {
        tmp[row + x] = sum / win;
        const addX = clamp(x + boxR + 1, 0, width - 1);
        const subX = clamp(x - boxR, 0, width - 1);
        sum += cur[row + addX] - cur[row + subX];
      }
    }
    // Vertical pass
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let k = -boxR; k <= boxR; k++) {
        sum += tmp[clamp(k, 0, height - 1) * width + x];
      }
      for (let y = 0; y < height; y++) {
        cur[y * width + x] = sum / win;
        const addY = clamp(y + boxR + 1, 0, height - 1);
        const subY = clamp(y - boxR, 0, height - 1);
        sum += tmp[addY * width + x] - tmp[subY * width + x];
      }
    }
  }

  const out = new Uint8Array(mask.data.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = clamp(Math.round(cur[i]), 0, 255);
  }
  return { width, height, data: out, bounds: computeMaskBounds(out, width, height) };
}

/** Soft circular brush falloff weight 0..1 at distance d from center. */
function brushFalloff(d: number, radius: number, hardness: number): number {
  if (d > radius) return 0;
  const h = clamp(hardness, 0.05, 1);
  const inner = radius * h;
  if (d <= inner || radius <= inner) return 1;
  const t = (d - inner) / (radius - inner);
  return 1 - t * t * (3 - 2 * t);
}

/** Clone Stamp dab: copy pixels from src around (srcX, srcY) into dst around (dstX, dstY). */
export function stampCloneDab(
  dst: Uint8ClampedArray,
  src: Uint8ClampedArray,
  width: number,
  height: number,
  dstX: number,
  dstY: number,
  srcX: number,
  srcY: number,
  opts: { radius: number; hardness: number; opacity: number; selectionMask?: BitmapSelectionMask | null }
): void {
  const rad = Math.max(1, opts.radius);
  const rInt = Math.ceil(rad);
  const x0 = Math.max(0, Math.floor(dstX - rInt));
  const y0 = Math.max(0, Math.floor(dstY - rInt));
  const x1 = Math.min(width - 1, Math.ceil(dstX + rInt));
  const y1 = Math.min(height - 1, Math.ceil(dstY + rInt));
  const mask =
    opts.selectionMask && opts.selectionMask.bounds && opts.selectionMask.width === width && opts.selectionMask.height === height
      ? opts.selectionMask.data
      : null;

  for (let y = y0; y <= y1; y++) {
    const dy = y - dstY;
    const sy = Math.round(srcY + dy);
    if (sy < 0 || sy >= height) continue;
    for (let x = x0; x <= x1; x++) {
      const dx = x - dstX;
      const sx = Math.round(srcX + dx);
      if (sx < 0 || sx >= width) continue;
      const w = brushFalloff(Math.hypot(dx, dy), rad, opts.hardness) * clamp(opts.opacity, 0, 1);
      if (w <= 0) continue;
      const pIdx = y * width + x;
      const mw = mask ? mask[pIdx] / 255 : 1;
      const alpha = w * mw;
      if (alpha <= 0) continue;

      const di = pIdx * 4;
      const si = (sy * width + sx) * 4;
      const sa = (src[si + 3] / 255) * alpha;
      if (sa <= 0) continue;
      const da = dst[di + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      dst[di] = Math.round((src[si] * sa + dst[di] * da * (1 - sa)) / outA);
      dst[di + 1] = Math.round((src[si + 1] * sa + dst[di + 1] * da * (1 - sa)) / outA);
      dst[di + 2] = Math.round((src[si + 2] * sa + dst[di + 2] * da * (1 - sa)) / outA);
      dst[di + 3] = Math.round(outA * 255);
    }
  }
}

/**
 * Healing Brush dab: transfers high-frequency texture from src around (srcX, srcY)
 * while matching the local average color/luminance tone of dst around (dstX, dstY).
 */
export function stampHealDab(
  dst: Uint8ClampedArray,
  src: Uint8ClampedArray,
  width: number,
  height: number,
  dstX: number,
  dstY: number,
  srcX: number,
  srcY: number,
  opts: { radius: number; hardness: number; opacity: number; selectionMask?: BitmapSelectionMask | null }
): void {
  const rad = Math.max(1, opts.radius);
  const rInt = Math.ceil(rad);
  const x0 = Math.max(0, Math.floor(dstX - rInt));
  const y0 = Math.max(0, Math.floor(dstY - rInt));
  const x1 = Math.min(width - 1, Math.ceil(dstX + rInt));
  const y1 = Math.min(height - 1, Math.ceil(dstY + rInt));
  const mask =
    opts.selectionMask && opts.selectionMask.bounds && opts.selectionMask.width === width && opts.selectionMask.height === height
      ? opts.selectionMask.data
      : null;

  // Compute local mean RGB of source patch and destination patch
  let srSum = 0, sgSum = 0, sbSum = 0, sCnt = 0;
  let drSum = 0, dgSum = 0, dbSum = 0, dCnt = 0;
  for (let y = y0; y <= y1; y++) {
    const sy = Math.round(srcY + (y - dstY));
    for (let x = x0; x <= x1; x++) {
      if (Math.hypot(x - dstX, y - dstY) > rad) continue;
      const di = (y * width + x) * 4;
      if (dst[di + 3] > 0) {
        drSum += dst[di]; dgSum += dst[di + 1]; dbSum += dst[di + 2]; dCnt++;
      }
      if (sy >= 0 && sy < height) {
        const sx = Math.round(srcX + (x - dstX));
        if (sx >= 0 && sx < width) {
          const si = (sy * width + sx) * 4;
          if (src[si + 3] > 0) {
            srSum += src[si]; sgSum += src[si + 1]; sbSum += src[si + 2]; sCnt++;
          }
        }
      }
    }
  }
  if (sCnt === 0) return;
  const sMeanR = srSum / sCnt, sMeanG = sgSum / sCnt, sMeanB = sbSum / sCnt;
  const dMeanR = dCnt > 0 ? drSum / dCnt : sMeanR;
  const dMeanG = dCnt > 0 ? dgSum / dCnt : sMeanG;
  const dMeanB = dCnt > 0 ? dbSum / dCnt : sMeanB;
  const toneShiftR = dMeanR - sMeanR;
  const toneShiftG = dMeanG - sMeanG;
  const toneShiftB = dMeanB - sMeanB;

  for (let y = y0; y <= y1; y++) {
    const dy = y - dstY;
    const sy = Math.round(srcY + dy);
    if (sy < 0 || sy >= height) continue;
    for (let x = x0; x <= x1; x++) {
      const dx = x - dstX;
      const sx = Math.round(srcX + dx);
      if (sx < 0 || sx >= width) continue;
      const w = brushFalloff(Math.hypot(dx, dy), rad, opts.hardness) * clamp(opts.opacity, 0, 1);
      if (w <= 0) continue;
      const pIdx = y * width + x;
      const mw = mask ? mask[pIdx] / 255 : 1;
      const alpha = w * mw;
      if (alpha <= 0) continue;

      const di = pIdx * 4;
      const si = (sy * width + sx) * 4;
      if (src[si + 3] === 0) continue;
      const hr = clamp(Math.round(src[si] + toneShiftR), 0, 255);
      const hg = clamp(Math.round(src[si + 1] + toneShiftG), 0, 255);
      const hb = clamp(Math.round(src[si + 2] + toneShiftB), 0, 255);
      const sa = (src[si + 3] / 255) * alpha;
      const da = dst[di + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      dst[di] = Math.round((hr * sa + dst[di] * da * (1 - sa)) / outA);
      dst[di + 1] = Math.round((hg * sa + dst[di + 1] * da * (1 - sa)) / outA);
      dst[di + 2] = Math.round((hb * sa + dst[di + 2] * da * (1 - sa)) / outA);
      dst[di + 3] = Math.round(outA * 255);
    }
  }
}

/** Retouch dab: Smudge, Blur, Sharpen, Dodge (lighten), or Burn (darken). */
export function applyRetouchDab(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  prevX: number,
  prevY: number,
  mode: "smudge" | "blur" | "sharpen" | "dodge" | "burn",
  opts: { radius: number; hardness: number; strength: number; selectionMask?: BitmapSelectionMask | null }
): void {
  const rad = Math.max(1, opts.radius);
  const rInt = Math.ceil(rad);
  const x0 = Math.max(0, Math.floor(x - rInt));
  const y0 = Math.max(0, Math.floor(y - rInt));
  const x1 = Math.min(width - 1, Math.ceil(x + rInt));
  const y1 = Math.min(height - 1, Math.ceil(y + rInt));
  const strength = clamp(opts.strength, 0.05, 1);
  const mask =
    opts.selectionMask && opts.selectionMask.bounds && opts.selectionMask.width === width && opts.selectionMask.height === height
      ? opts.selectionMask.data
      : null;

  // Snapshot the affected neighborhood so filters don't feed back into themselves mid-dab
  const snapW = x1 - x0 + 3;
  const snapH = y1 - y0 + 3;
  const snap = new Uint8ClampedArray(snapW * snapH * 4);
  for (let sy = 0; sy < snapH; sy++) {
    const py = clamp(y0 - 1 + sy, 0, height - 1);
    for (let sx = 0; sx < snapW; sx++) {
      const px = clamp(x0 - 1 + sx, 0, width - 1);
      const si = (py * width + px) * 4;
      const ti = (sy * snapW + sx) * 4;
      snap[ti] = data[si];
      snap[ti + 1] = data[si + 1];
      snap[ti + 2] = data[si + 2];
      snap[ti + 3] = data[si + 3];
    }
  }

  const moveDx = prevX - x;
  const moveDy = prevY - y;

  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const w = brushFalloff(Math.hypot(px - x, py - y), rad, opts.hardness) * strength;
      if (w <= 0) continue;
      const pIdx = py * width + px;
      const mw = mask ? mask[pIdx] / 255 : 1;
      const eff = w * mw;
      if (eff <= 0) continue;
      const di = pIdx * 4;

      if (mode === "smudge") {
        const sx = clamp(Math.round(px + moveDx), 0, width - 1);
        const sy = clamp(Math.round(py + moveDy), 0, height - 1);
        const si = (sy * width + sx) * 4;
        if (data[si + 3] === 0 && data[di + 3] === 0) continue;
        data[di] = Math.round(data[di] + (data[si] - data[di]) * eff);
        data[di + 1] = Math.round(data[di + 1] + (data[si + 1] - data[di + 1]) * eff);
        data[di + 2] = Math.round(data[di + 2] + (data[si + 2] - data[di + 2]) * eff);
        data[di + 3] = Math.round(data[di + 3] + (data[si + 3] - data[di + 3]) * eff);
      } else if (mode === "blur" || mode === "sharpen") {
        if (data[di + 3] === 0) continue;
        const lx = px - (x0 - 1);
        const ly = py - (y0 - 1);
        let rSum = 0, gSum = 0, bSum = 0;
        for (let ky = -1; ky <= 1; ky++) {
          for (let kx = -1; kx <= 1; kx++) {
            const ti = ((ly + ky) * snapW + (lx + kx)) * 4;
            rSum += snap[ti];
            gSum += snap[ti + 1];
            bSum += snap[ti + 2];
          }
        }
        const avgR = rSum / 9, avgG = gSum / 9, avgB = bSum / 9;
        const ci = (ly * snapW + lx) * 4;
        if (mode === "blur") {
          data[di] = Math.round(snap[ci] + (avgR - snap[ci]) * eff);
          data[di + 1] = Math.round(snap[ci + 1] + (avgG - snap[ci + 1]) * eff);
          data[di + 2] = Math.round(snap[ci + 2] + (avgB - snap[ci + 2]) * eff);
        } else {
          // Unsharp mask: center + amount * (center - blur)
          data[di] = clamp(Math.round(snap[ci] + (snap[ci] - avgR) * eff * 1.5), 0, 255);
          data[di + 1] = clamp(Math.round(snap[ci + 1] + (snap[ci + 1] - avgG) * eff * 1.5), 0, 255);
          data[di + 2] = clamp(Math.round(snap[ci + 2] + (snap[ci + 2] - avgB) * eff * 1.5), 0, 255);
        }
      } else if (mode === "dodge") {
        if (data[di + 3] === 0) continue;
        const boost = 1 + eff * 0.35;
        data[di] = clamp(Math.round(data[di] * boost + eff * 10), 0, 255);
        data[di + 1] = clamp(Math.round(data[di + 1] * boost + eff * 10), 0, 255);
        data[di + 2] = clamp(Math.round(data[di + 2] * boost + eff * 10), 0, 255);
      } else if (mode === "burn") {
        if (data[di + 3] === 0) continue;
        const dim = Math.max(0.1, 1 - eff * 0.35);
        data[di] = clamp(Math.round(data[di] * dim), 0, 255);
        data[di + 1] = clamp(Math.round(data[di + 1] * dim), 0, 255);
        data[di + 2] = clamp(Math.round(data[di + 2] * dim), 0, 255);
      }
    }
  }
}

/** Duplicate a layer in the active page right above the original and select it. */
export function duplicatePageLayer(notebook: BitmapNotebook, layerId: string): BitmapNotebook {
  const page = getActivePage(notebook);
  const idx = page.layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return notebook;
  const src = page.layers[idx];
  const copy: BitmapLayer = {
    ...src,
    id: uid("bml"),
    name: `${src.name} Copy`
  };
  const layers = [...page.layers];
  layers.splice(idx + 1, 0, copy);
  const nextNb = mapActivePage(notebook, (p) => ({ ...p, layers }));
  return { ...nextNb, activeLayerId: copy.id };
}

/** Merge layerId down into the layer immediately below it using the pre-composited mergedDataUrl. */
export function mergePageLayerDown(
  notebook: BitmapNotebook,
  layerId: string,
  mergedDataUrl: string
): BitmapNotebook {
  const page = getActivePage(notebook);
  const idx = page.layers.findIndex((l) => l.id === layerId);
  if (idx <= 0) return notebook;
  const lower = page.layers[idx - 1];
  const mergedLayer: BitmapLayer = {
    ...lower,
    opacity: 1,
    blendMode: "source-over",
    imageDataUrl: mergedDataUrl,
    maskDataUrl: undefined,
    maskEnabled: undefined,
    layerStyles: undefined
  };
  const layers = page.layers
    .filter((_, i) => i !== idx)
    .map((l) => (l.id === lower.id ? mergedLayer : l));
  const nextNb = mapActivePage(notebook, (p) => ({ ...p, layers }));
  return { ...nextNb, activeLayerId: lower.id };
}

/** Flatten all visible layers of the active page into a single layer (hidden layers are removed). */
export function flattenPageLayers(notebook: BitmapNotebook, flattenedDataUrl: string): BitmapNotebook {
  const flatLayer = createBlankBitmapLayer("Flattened Layer", flattenedDataUrl);
  const nextNb = mapActivePage(notebook, (p) => ({ ...p, layers: [flatLayer] }));
  return { ...nextNb, activeLayerId: flatLayer.id };
}

/** Add a non-destructive grayscale mask to a layer (defaults to white = fully revealed). */
export function addLayerMask(notebook: BitmapNotebook, layerId: string, maskDataUrl = ""): BitmapNotebook {
  return updatePageLayer(notebook, layerId, { maskDataUrl, maskEnabled: true });
}

/** Toggle a layer's mask on/off without deleting the mask pixels. */
export function toggleLayerMask(notebook: BitmapNotebook, layerId: string): BitmapNotebook {
  const page = getActivePage(notebook);
  const layer = page.layers.find((l) => l.id === layerId);
  if (!layer || layer.maskDataUrl === undefined) return notebook;
  return updatePageLayer(notebook, layerId, { maskEnabled: layer.maskEnabled === false });
}

/** Permanently remove a layer's mask. */
export function deleteLayerMask(notebook: BitmapNotebook, layerId: string): BitmapNotebook {
  return mapActivePage(notebook, (p) => ({
    ...p,
    layers: p.layers.map((l) =>
      l.id === layerId ? { ...l, maskDataUrl: undefined, maskEnabled: undefined } : l
    )
  }));
}

/** Flip an RGBA pixel buffer horizontally or vertically (returns new buffer). */
export function flipLayerRgba(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  axis: "horizontal" | "vertical"
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < height; y++) {
    const dy = axis === "vertical" ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const dx = axis === "horizontal" ? width - 1 - x : x;
      const si = (y * width + x) * 4;
      const di = (dy * width + dx) * 4;
      out[di] = src[si];
      out[di + 1] = src[si + 1];
      out[di + 2] = src[si + 2];
      out[di + 3] = src[si + 3];
    }
  }
  return out;
}

/** Compute pixel translation (dx, dy) to align contentBounds inside a notebook of (notebookWidth x notebookHeight). */
export function computeBitmapAlignDelta(
  contentBounds: Rect,
  notebookWidth: number,
  notebookHeight: number,
  op: "left" | "centerH" | "right" | "top" | "centerV" | "bottom"
): { dx: number; dy: number } {
  switch (op) {
    case "left":
      return { dx: Math.round(-contentBounds.x), dy: 0 };
    case "centerH":
      return { dx: Math.round((notebookWidth - contentBounds.width) / 2 - contentBounds.x), dy: 0 };
    case "right":
      return { dx: Math.round(notebookWidth - contentBounds.width - contentBounds.x), dy: 0 };
    case "top":
      return { dx: 0, dy: Math.round(-contentBounds.y) };
    case "centerV":
      return { dx: 0, dy: Math.round((notebookHeight - contentBounds.height) / 2 - contentBounds.y) };
    case "bottom":
      return { dx: 0, dy: Math.round(notebookHeight - contentBounds.height - contentBounds.y) };
  }
}

/** Compute the new 4-corner world bounds of a Bitmap Notebook path after cropping to cropRect (in pixel coords). */
export function computeCroppedNotebookPath(
  path: VectorPath,
  notebook: BitmapNotebook,
  cropRect: Rect
): VectorPath {
  const tl = notebookPixelToWorld(path, notebook, { x: cropRect.x, y: cropRect.y });
  const tr = notebookPixelToWorld(path, notebook, { x: cropRect.x + cropRect.width, y: cropRect.y });
  const br = notebookPixelToWorld(path, notebook, { x: cropRect.x + cropRect.width, y: cropRect.y + cropRect.height });
  const bl = notebookPixelToWorld(path, notebook, { x: cropRect.x, y: cropRect.y + cropRect.height });
  const pts = [tl, tr, br, bl];
  return {
    ...path,
    anchors: path.anchors.slice(0, 4).map((a, i) => ({
      ...a,
      x: pts[i].x,
      y: pts[i].y,
      inHandle: null,
      outHandle: null
    }))
  };
}
