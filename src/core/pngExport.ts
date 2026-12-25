import type { Artboard, DraftlineDocument } from "../types/document";
import { PX_PER_INCH } from "./units";
import { renderDocumentArtwork } from "../render/canvasRenderer";

/** Safe browser canvas dimension & pixel-area caps so giant artboards never crash the tab. */
export const PNG_MAX_DIMENSION = 8192;
export const PNG_MAX_PIXELS = 48_000_000;

export interface PngExportSpec {
  widthPx: number;
  heightPx: number;
  scale: number;
  effectiveDpi: number;
  capped: boolean;
}

/**
 * Compute pixel dimensions and scale for a transparent PNG export at targetDpi (default 300 DPI),
 * safely capping huge artboards so offscreen canvas allocation never crashes the browser.
 */
export function computePngExportSpec(artboard: Artboard, targetDpi = 300): PngExportSpec {
  const baseScale = targetDpi / PX_PER_INCH;
  const rawW = Math.max(1, artboard.width * baseScale);
  const rawH = Math.max(1, artboard.height * baseScale);

  let factor = 1;
  if (rawW > PNG_MAX_DIMENSION) factor = Math.min(factor, PNG_MAX_DIMENSION / rawW);
  if (rawH > PNG_MAX_DIMENSION) factor = Math.min(factor, PNG_MAX_DIMENSION / rawH);
  const area = rawW * factor * (rawH * factor);
  if (area > PNG_MAX_PIXELS) {
    factor *= Math.sqrt(PNG_MAX_PIXELS / area);
  }

  const scale = baseScale * factor;
  const widthPx = Math.max(1, Math.round(artboard.width * scale));
  const heightPx = Math.max(1, Math.round(artboard.height * scale));
  const effectiveDpi = Math.max(1, Math.round(targetDpi * factor));

  return {
    widthPx,
    heightPx,
    scale,
    effectiveDpi,
    capped: factor < 0.999
  };
}

/**
 * Render the artboard's vector artwork onto a transparent offscreen HTML5 Canvas at 300 DPI
 * (no white artboard fill, no grid/guides/selection overlays) and return a PNG Blob.
 */
export async function exportDocumentToPngBlob(
  doc: DraftlineDocument,
  targetDpi = 300
): Promise<{ blob: Blob; spec: PngExportSpec }> {
  const spec = computePngExportSpec(doc.artboard, targetDpi);
  const canvas = document.createElement("canvas");
  canvas.width = spec.widthPx;
  canvas.height = spec.heightPx;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas context for PNG export");
  }

  ctx.clearRect(0, 0, spec.widthPx, spec.heightPx);
  ctx.save();
  ctx.scale(spec.scale, spec.scale);
  renderDocumentArtwork(ctx, doc);
  ctx.restore();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))),
      "image/png"
    );
  });

  return { blob, spec };
}

/**
 * Render ONLY the visible vector artwork (paths, text, clipping masks — no Bitmap Notebooks)
 * onto a transparent offscreen canvas at targetDpi, using the same sizing/caps as PNG export.
 */
export function renderVectorArtworkToCanvas(
  doc: DraftlineDocument,
  targetDpi = 100
): { canvas: HTMLCanvasElement; spec: PngExportSpec } {
  const spec = computePngExportSpec(doc.artboard, targetDpi);
  const canvas = document.createElement("canvas");
  canvas.width = spec.widthPx;
  canvas.height = spec.heightPx;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas context for flattening");
  }
  ctx.clearRect(0, 0, spec.widthPx, spec.heightPx);
  const vectorOnly: DraftlineDocument = {
    ...doc,
    paths: doc.paths.filter((p) => p.kind !== "bitmap-notebook")
  };
  ctx.save();
  ctx.scale(spec.scale, spec.scale);
  renderDocumentArtwork(ctx, vectorOnly);
  ctx.restore();
  return { canvas, spec };
}

export interface FlattenedJpeg {
  jpegBytes: Uint8Array;
  widthPx: number;
  heightPx: number;
  /** Effective DPI actually rendered (may be lower than requested if the canvas cap applied). */
  dpi: number;
}

/**
 * Flatten the whole document (vector artwork + Bitmap Notebooks) onto an opaque background
 * (the artboard background, or white) and encode it as JPEG for flattened EPS export.
 */
export async function flattenDocumentToJpeg(
  doc: DraftlineDocument,
  targetDpi = 150,
  quality = 0.92
): Promise<FlattenedJpeg> {
  const spec = computePngExportSpec(doc.artboard, targetDpi);
  const canvas = document.createElement("canvas");
  canvas.width = spec.widthPx;
  canvas.height = spec.heightPx;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas context for EPS flattening");
  }
  const bg = doc.artboard.background;
  ctx.save();
  ctx.fillStyle = bg && bg !== "transparent" && bg !== "none" ? bg : "#ffffff";
  ctx.fillRect(0, 0, spec.widthPx, spec.heightPx);
  ctx.restore();
  ctx.save();
  ctx.scale(spec.scale, spec.scale);
  renderDocumentArtwork(ctx, doc);
  ctx.restore();

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("JPEG encoding failed"))),
      "image/jpeg",
      quality
    );
  });
  const jpegBytes = new Uint8Array(await blob.arrayBuffer());
  return { jpegBytes, widthPx: spec.widthPx, heightPx: spec.heightPx, dpi: spec.effectiveDpi };
}
