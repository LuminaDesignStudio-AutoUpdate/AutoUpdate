import type { DraftlineDocument, FillGradient, ShapeStyle, VectorPath } from "../types/document";
import { uid } from "./math";

/** Deep-clone a FillGradient with fresh stop IDs so target objects never alias the source. */
export function cloneFillGradient(grad: FillGradient | null | undefined): FillGradient | null {
  if (!grad) return null;
  return {
    type: grad.type,
    x1: grad.x1,
    y1: grad.y1,
    x2: grad.x2,
    y2: grad.y2,
    stops: grad.stops.map((s) => ({
      id: uid("stop"),
      offset: s.offset,
      color: s.color,
      opacity: s.opacity
    }))
  };
}

/** Extract a clean cloned ShapeStyle from a path. */
export function cloneShapeStyle(style: ShapeStyle): ShapeStyle {
  return {
    fill: style.fill,
    stroke: style.stroke,
    strokeWidth: style.strokeWidth,
    strokeCap: style.strokeCap,
    strokeJoin: style.strokeJoin,
    opacity: style.opacity
  };
}

/**
 * Copy complete appearance (fill, gradient fill, stroke, strokeWidth, strokeCap,
 * strokeJoin, opacity) from source path onto target path without mutating either.
 */
export function copyPathAppearance(source: VectorPath, target: VectorPath): VectorPath {
  const nextStyle = cloneShapeStyle(source.style);
  const nextGradient =
    target.kind === "text" ? undefined : cloneFillGradient(source.fillGradient);
  return {
    ...target,
    style: nextStyle,
    fillGradient: nextGradient
  };
}

/**
 * Apply source path's complete appearance onto all unlocked selected paths in the document.
 * Returns a new DraftlineDocument suitable for a single undoable history commit.
 */
export function applyAppearanceToDocument(
  doc: DraftlineDocument,
  selectedPathIds: Set<string>,
  source: VectorPath
): DraftlineDocument {
  if (selectedPathIds.size === 0) return doc;
  let changed = false;
  const nextPaths = doc.paths.map((p) => {
    if (!selectedPathIds.has(p.id) || p.locked) return p;
    changed = true;
    return copyPathAppearance(source, p);
  });
  return changed ? { ...doc, paths: nextPaths } : doc;
}

import { hexToRgb, normalizeHex, rgbToHex } from "./color";
import { getPathBounds } from "./math";
import { hitTestPath, isPointInClosedPath } from "./hitTest";
import { samplePixelRgba, worldToNotebookPixel, getNotebookCompositeCanvas } from "./bitmapEngine";
import type { BitmapNotebook, GradientMesh, Vec2 } from "../types/document";

export interface UnifiedSampleResult {
  hex: string;
  alpha: number;
  source: "bitmap" | "vector-gradient" | "vector-mesh" | "vector-fill" | "vector-stroke" | "artboard";
  sourcePathId?: string;
}

/**
 * Interpolate a FillGradient at a normalized object-bounding-box point (nx, ny in 0..1).
 * Supports both linear and radial gradients with multi-stop alpha/color interpolation.
 */
export function sampleGradientColorAtPoint(
  gradient: FillGradient,
  worldPoint: Vec2,
  bounds: { x: number; y: number; width: number; height: number }
): { hex: string; alpha: number } {
  const w = Math.max(1e-6, bounds.width);
  const h = Math.max(1e-6, bounds.height);
  const nx = (worldPoint.x - bounds.x) / w;
  const ny = (worldPoint.y - bounds.y) / h;

  let t = 0;
  if (gradient.type === "radial") {
    const cx = gradient.x1;
    const cy = gradient.y1;
    const rx = gradient.x2 - cx;
    const ry = gradient.y2 - cy;
    const rad = Math.max(1e-6, Math.hypot(rx, ry));
    t = Math.hypot(nx - cx, ny - cy) / rad;
  } else {
    const dx = gradient.x2 - gradient.x1;
    const dy = gradient.y2 - gradient.y1;
    const lenSq = dx * dx + dy * dy;
    t = lenSq <= 1e-9 ? 0 : ((nx - gradient.x1) * dx + (ny - gradient.y1) * dy) / lenSq;
  }
  t = Math.max(0, Math.min(1, t));

  const stops = [...gradient.stops].sort((a, b) => a.offset - b.offset);
  if (stops.length === 0) return { hex: "#000000", alpha: 1 };
  if (t <= stops[0].offset || stops.length === 1) {
    return { hex: normalizeHex(stops[0].color) ?? "#000000", alpha: stops[0].opacity ?? 1 };
  }
  const last = stops[stops.length - 1];
  if (t >= last.offset) {
    return { hex: normalizeHex(last.color) ?? "#000000", alpha: last.opacity ?? 1 };
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (t >= a.offset && t <= b.offset) {
      const span = Math.max(1e-6, b.offset - a.offset);
      const u = (t - a.offset) / span;
      const ca = hexToRgb(a.color);
      const cb = hexToRgb(b.color);
      const r = ca.r + (cb.r - ca.r) * u;
      const g = ca.g + (cb.g - ca.g) * u;
      const bl = ca.b + (cb.b - ca.b) * u;
      const alpha = (a.opacity ?? 1) + ((b.opacity ?? 1) - (a.opacity ?? 1)) * u;
      return { hex: rgbToHex(r, g, bl), alpha };
    }
  }
  return { hex: normalizeHex(last.color) ?? "#000000", alpha: last.opacity ?? 1 };
}

/** Inverse-distance weighted color sample across a GradientMesh's nodes. */
export function sampleMeshColorAtPoint(mesh: GradientMesh, worldPoint: Vec2): string {
  if (!mesh.nodes || mesh.nodes.length === 0) return "#000000";
  let wSum = 0;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  for (const node of mesh.nodes) {
    const d = Math.hypot(worldPoint.x - node.x, worldPoint.y - node.y);
    if (d < 1e-3) return normalizeHex(node.color) ?? "#000000";
    const weight = 1 / (d * d);
    const rgb = hexToRgb(node.color);
    rSum += rgb.r * weight;
    gSum += rgb.g * weight;
    bSum += rgb.b * weight;
    wSum += weight;
  }
  if (wSum <= 0) return "#000000";
  return rgbToHex(rSum / wSum, gSum / wSum, bSum / wSum);
}

/**
 * Sample a single VectorPath at worldPoint (interior fill/gradient/mesh or stroke).
 * Returns null if worldPoint does not hit the path or the path has no visible paint at that point.
 */
export function sampleVectorPathColorAtPoint(
  path: VectorPath,
  worldPoint: Vec2,
  strokeTolerance = 4
): UnifiedSampleResult | null {
  if (!path.visible || path.kind === "bitmap-notebook" || path.style.opacity <= 0) return null;
  const bounds = getPathBounds(path);
  const pad = Math.max(strokeTolerance, (path.style.strokeWidth || 0) * 0.5 + 2);
  if (
    worldPoint.x < bounds.x - pad ||
    worldPoint.x > bounds.x + bounds.width + pad ||
    worldPoint.y < bounds.y - pad ||
    worldPoint.y > bounds.y + bounds.height + pad
  ) {
    return null;
  }

  if (path.kind === "text") {
    if (path.style.fill) {
      const hex = normalizeHex(path.style.fill);
      if (hex) return { hex, alpha: path.style.opacity, source: "vector-fill", sourcePathId: path.id };
    }
    if (path.style.stroke && path.style.strokeWidth > 0) {
      const hex = normalizeHex(path.style.stroke);
      if (hex) return { hex, alpha: path.style.opacity, source: "vector-stroke", sourcePathId: path.id };
    }
    return null;
  }

  // Check interior fill first (mesh, gradient, or solid)
  if (path.closed && isPointInClosedPath(worldPoint, path)) {
    if (path.mesh && path.mesh.nodes.length > 0) {
      const hex = sampleMeshColorAtPoint(path.mesh, worldPoint);
      return { hex, alpha: path.style.opacity, source: "vector-mesh", sourcePathId: path.id };
    }
    if (path.fillGradient && path.fillGradient.stops.length > 0) {
      const sampled = sampleGradientColorAtPoint(path.fillGradient, worldPoint, bounds);
      const alpha = sampled.alpha * path.style.opacity;
      if (alpha > 0.01) {
        return { hex: sampled.hex, alpha, source: "vector-gradient", sourcePathId: path.id };
      }
    }
    if (path.style.fill) {
      const hex = normalizeHex(path.style.fill);
      if (hex) {
        return { hex, alpha: path.style.opacity, source: "vector-fill", sourcePathId: path.id };
      }
    }
  }

  // Check stroke hit
  if (path.style.stroke && path.style.strokeWidth > 0 && hitTestPath(worldPoint, path, strokeTolerance, true)) {
    const hex = normalizeHex(path.style.stroke);
    if (hex) {
      return { hex, alpha: path.style.opacity, source: "vector-stroke", sourcePathId: path.id };
    }
  }

  return null;
}

export interface UnifiedSampleOptions {
  /** When true, only sample from activeNotebookId (skip vectors and other notebooks). */
  activeNotebookOnly?: boolean;
  activeNotebookId?: string | null;
  /** Optional custom bitmap pixel sampler (used by unit tests without DOM Canvas). */
  sampleNotebookPixel?: (
    notebook: BitmapNotebook,
    path: VectorPath,
    worldPoint: Vec2
  ) => { hex: string; alpha: number } | null;
  strokeTolerance?: number;
}

function defaultSampleNotebookPixel(
  notebook: BitmapNotebook,
  path: VectorPath,
  worldPoint: Vec2
): { hex: string; alpha: number } | null {
  const comp = getNotebookCompositeCanvas(notebook);
  if (!comp) return null;
  const ctx = comp.getContext("2d");
  if (!ctx) return null;
  const pxPt = worldToNotebookPixel(path, notebook, worldPoint);
  if (pxPt.x < 0 || pxPt.y < 0 || pxPt.x >= comp.width || pxPt.y >= comp.height) return null;
  const sx = Math.max(0, Math.min(comp.width - 1, Math.floor(pxPt.x)));
  const sy = Math.max(0, Math.min(comp.height - 1, Math.floor(pxPt.y)));
  const data = ctx.getImageData(sx, sy, 1, 1).data;
  const sampled = samplePixelRgba(data, 1, 1, 0, 0);
  return { hex: sampled.hex, alpha: sampled.alpha };
}

/**
 * Unified top-to-bottom Eyedropper sampler across both Vector paths (solid, gradient, mesh, stroke)
 * and Bitmap Notebooks anywhere on the artboard. Falls through transparent bitmap pixels to layers beneath.
 */
export function sampleUnifiedColorAtPoint(
  doc: DraftlineDocument,
  worldPoint: Vec2,
  options: UnifiedSampleOptions = {}
): UnifiedSampleResult | null {
  const sampleNb = options.sampleNotebookPixel ?? defaultSampleNotebookPixel;
  const strokeTol = options.strokeTolerance ?? 4;

  for (let i = doc.paths.length - 1; i >= 0; i--) {
    const path = doc.paths[i];
    if (!path.visible || path.style.opacity <= 0) continue;

    if (path.kind === "bitmap-notebook" && path.bitmapNotebookId) {
      if (options.activeNotebookOnly && path.bitmapNotebookId !== options.activeNotebookId) {
        continue;
      }
      const nb = doc.bitmapNotebooks?.[path.bitmapNotebookId];
      if (!nb) continue;
      const sampled = sampleNb(nb, path, worldPoint);
      if (sampled && sampled.alpha > 0) {
        return {
          hex: normalizeHex(sampled.hex) ?? sampled.hex,
          alpha: sampled.alpha * path.style.opacity,
          source: "bitmap",
          sourcePathId: path.id
        };
      }
      continue;
    }

    if (options.activeNotebookOnly) continue;

    const vecHit = sampleVectorPathColorAtPoint(path, worldPoint, strokeTol);
    if (vecHit && vecHit.alpha > 0) {
      return vecHit;
    }
  }

  if (
    !options.activeNotebookOnly &&
    worldPoint.x >= 0 &&
    worldPoint.y >= 0 &&
    worldPoint.x <= doc.artboard.width &&
    worldPoint.y <= doc.artboard.height
  ) {
    const bgHex = normalizeHex(doc.artboard.background);
    if (bgHex) {
      return { hex: bgHex, alpha: 1, source: "artboard" };
    }
  }

  return null;
}
