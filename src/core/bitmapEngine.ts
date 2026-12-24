import type {
  BitmapBlendMode,
  BitmapLayer,
  BitmapNotebook,
  BitmapPage,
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

/**
 * Stamp a circular soft/hard brush or eraser dab onto an RGBA pixel buffer.
 * hardness: 0 (fully soft radial falloff) .. 1 (crisp hard edge).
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
  erase = false
): void {
  const r = Math.max(0.5, radius);
  const hard = clamp(hardness, 0, 1);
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
    const rowOff = y * width * 4;
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - cx;
      const distNorm = Math.hypot(dx, dy) / r;
      if (distNorm >= 1) continue;

      let falloff = 1;
      if (hard < 0.999 && distNorm > hard) {
        const t = (distNorm - hard) / (1 - hard);
        // Smoothstep falloff
        falloff = 1 - t * t * (3 - 2 * t);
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
  pressure0?: number;
  pressure1?: number;
  pressureEnabled?: boolean;
}

/**
 * Interpolate smooth dabs along a stroke segment with optional stylus pressure scaling.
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
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const baseRadius = Math.max(0.5, opts.radius);
  const spacing = Math.max(0.75, baseRadius * 0.25);
  const steps = Math.max(1, Math.ceil(dist / spacing));
  const p0 = opts.pressureEnabled ? clamp(opts.pressure0 ?? 1, 0.1, 1) : 1;
  const p1 = opts.pressureEnabled ? clamp(opts.pressure1 ?? 1, 0.1, 1) : 1;

  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 1 : i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    const pressure = p0 + (p1 - p0) * t;
    const r = Math.max(0.5, baseRadius * (opts.pressureEnabled ? 0.25 + 0.75 * pressure : 1));
    const a = opts.pressureEnabled
      ? Math.round(opts.rgba[3] * (0.35 + 0.65 * pressure))
      : opts.rgba[3];
    stampBrushDab(
      data,
      width,
      height,
      x,
      y,
      r,
      [opts.rgba[0], opts.rgba[1], opts.rgba[2], a],
      opts.hardness,
      Boolean(opts.erase)
    );
  }
}

/**
 * Iterative scanline contiguous flood fill (no recursion stack overflow).
 * Returns true if any pixel changed.
 */
export function floodFillRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  fillRgba: [number, number, number, number],
  tolerance = 24
): boolean {
  const sx = Math.floor(startX);
  const sy = Math.floor(startY);
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return false;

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
