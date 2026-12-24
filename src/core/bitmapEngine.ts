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

export const BITMAP_NOTEBOOK_MAX_DEFAULT_EDGE = 2048;

export const BITMAP_BLEND_MODE_LABELS: Record<BitmapBlendMode, string> = {
  "source-over": "Normal",
  multiply: "Multiply",
  screen: "Screen",
  overlay: "Overlay"
};

/**
 * Compute sensible default pixel dimensions for a new Bitmap Notebook matching the artboard aspect ratio.
 * Keeps standard logo/T-shirt artboards at exact px, and caps giant artboards (e.g. vehicle wraps)
 * at maxEdge on the long edge so Surface Pro 4 stays fast and responsive.
 */
export function computeDefaultNotebookPixelSize(
  artboardWidth: number,
  artboardHeight: number,
  maxEdge = BITMAP_NOTEBOOK_MAX_DEFAULT_EDGE
): { pixelWidth: number; pixelHeight: number } {
  const w = Math.max(1, Math.round(artboardWidth));
  const h = Math.max(1, Math.round(artboardHeight));
  const longEdge = Math.max(w, h);
  if (longEdge <= maxEdge) {
    return { pixelWidth: w, pixelHeight: h };
  }
  const scale = maxEdge / longEdge;
  return {
    pixelWidth: Math.max(1, Math.round(w * scale)),
    pixelHeight: Math.max(1, Math.round(h * scale))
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

export function createBitmapNotebook(opts: CreateBitmapNotebookOptions): BitmapNotebook {
  const page = createBlankBitmapPage("Page 1", opts.initialImageDataUrl ?? "");
  return {
    id: opts.id ?? uid("bnb"),
    name: opts.name?.trim() || "Bitmap Notebook",
    pixelWidth: Math.max(1, Math.round(opts.pixelWidth)),
    pixelHeight: Math.max(1, Math.round(opts.pixelHeight)),
    dpi: opts.dpi ?? 300,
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
  patch: Partial<Pick<BitmapLayer, "visible" | "locked" | "opacity" | "blendMode" | "imageDataUrl" | "name">>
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
  layers: { data: Uint8ClampedArray; visible: boolean; opacity: number; blendMode: BitmapBlendMode }[],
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

    for (let p = 0; p < pixelCount; p++) {
      const i = p * 4;
      const sa = (src[i + 3] / 255) * op;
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
  img: HTMLImageElement;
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
}

const imageCache = new Map<string, DecodedImageEntry>();
const compositeCache = new Map<string, CompositeCacheEntry>();
const readyListeners = new Set<() => void>();
let liveOverride: LiveLayerOverride | null = null;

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

function getOrLoadImage(dataUrl: string): HTMLImageElement | null {
  if (!dataUrl || typeof Image === "undefined") return null;
  const existing = imageCache.get(dataUrl);
  if (existing) {
    return existing.loaded ? existing.img : null;
  }
  const img = new Image();
  const entry: DecodedImageEntry = { img, loaded: false };
  imageCache.set(dataUrl, entry);
  img.onload = () => {
    entry.loaded = true;
    compositeCache.clear();
    notifyCacheReady();
  };
  img.onerror = () => {
    imageCache.delete(dataUrl);
  };
  img.src = dataUrl;
  return img.complete && img.naturalWidth > 0 ? ((entry.loaded = true), img) : null;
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
      l.imageDataUrl.slice(-24)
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
      ctx.save();
      ctx.globalAlpha = clamp(layer.opacity, 0, 1);
      ctx.globalCompositeOperation = layer.blendMode;
      if (
        liveOverride &&
        liveOverride.notebookId === notebook.id &&
        liveOverride.pageId === page.id &&
        liveOverride.layerId === layer.id
      ) {
        ctx.drawImage(liveOverride.canvas, 0, 0);
      } else if (layer.imageDataUrl) {
        const img = getOrLoadImage(layer.imageDataUrl);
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
