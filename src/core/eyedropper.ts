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
