import type { DraftlineDocument } from "../types/document";
import { createBitmapNotebook, createBitmapNotebookPath } from "./bitmapEngine";

export interface FlattenVectorsOptions {
  dpi: number;
  /** true = hide the flattened vector objects (kept in the document); false = delete them. */
  keepOriginals: boolean;
}

export interface FlattenVectorsRaster {
  /** PNG data URL of the rendered vector artwork (transparent background). */
  imageDataUrl: string;
  pixelWidth: number;
  pixelHeight: number;
}

/** Visible vector objects (everything except Bitmap Notebooks) that a flatten would capture. */
export function countFlattenableVectors(doc: DraftlineDocument): number {
  return doc.paths.filter((p) => p.visible && p.kind !== "bitmap-notebook").length;
}

/**
 * Pure document transform: insert a new Bitmap Notebook holding the rendered vector artwork,
 * sized to the full artboard, and hide or remove the flattened (visible, non-notebook) vectors.
 * Existing Bitmap Notebooks and hidden vector objects are left untouched.
 * Returns the same document reference when there is nothing to flatten.
 */
export function applyFlattenVectorsToBitmap(
  doc: DraftlineDocument,
  options: FlattenVectorsOptions,
  raster: FlattenVectorsRaster
): { doc: DraftlineDocument; notebookId: string | null; flattenedCount: number } {
  const isTarget = (p: DraftlineDocument["paths"][number]) =>
    p.visible && p.kind !== "bitmap-notebook";
  const flattenedCount = doc.paths.filter(isTarget).length;
  if (flattenedCount === 0) return { doc, notebookId: null, flattenedCount: 0 };

  const dpi = Number.isFinite(options.dpi) && options.dpi > 0 ? Math.round(options.dpi) : 100;
  const nb = createBitmapNotebook({
    name: "Flattened Vectors",
    pixelWidth: raster.pixelWidth,
    pixelHeight: raster.pixelHeight,
    dpi,
    initialImageDataUrl: raster.imageDataUrl
  });
  const nbPath = createBitmapNotebookPath(nb, {
    x: 0,
    y: 0,
    width: doc.artboard.width,
    height: doc.artboard.height
  });

  // Place the flattened raster where the lowest flattened vector sat, so stacking
  // relative to existing Bitmap Notebooks is preserved.
  const firstIdx = doc.paths.findIndex(isTarget);
  const paths: DraftlineDocument["paths"] = [];
  doc.paths.forEach((p, idx) => {
    if (idx === firstIdx) paths.push(nbPath);
    if (isTarget(p)) {
      if (options.keepOriginals) paths.push({ ...p, visible: false });
      return;
    }
    paths.push(p);
  });

  return {
    doc: {
      ...doc,
      paths,
      bitmapNotebooks: { ...(doc.bitmapNotebooks ?? {}), [nb.id]: nb }
    },
    notebookId: nb.id,
    flattenedCount
  };
}
