import type { DraftlineDocument, LastTransform, VectorPath } from "../types/document";
import { getSelectionBounds, rotatePathAround, scalePathAround, translatePath } from "./math";
import { clonePathsPreservingGroups } from "./grouping";

export const DEFAULT_DUPLICATE_OFFSET_PX = 24; // 0.25 in @ 96 px/in

export interface TransformAgainResult {
  doc: DraftlineDocument;
  selectedPathIds: Set<string>;
}

/**
 * Apply Ctrl+D ("Transform Again"):
 * - If `last` was an Alt-drag duplicate, clone the current selection and shift by (dx, dy).
 * - If `last` was a move, scale, or rotate, repeat that exact transform on the current selection.
 * - If `last` is null, fall back to duplicating the selection by (24, 24) px (0.25 in).
 */
export function applyTransformAgain(
  doc: DraftlineDocument,
  selectedIds: Set<string>,
  last: LastTransform | null
): TransformAgainResult | null {
  if (selectedIds.size === 0) return null;

  const selectedUnlocked = doc.paths.filter((p) => selectedIds.has(p.id) && !p.locked);
  if (selectedUnlocked.length === 0) return null;

  if (!last) {
    const clones = clonePathsPreservingGroups(
      selectedUnlocked,
      DEFAULT_DUPLICATE_OFFSET_PX,
      DEFAULT_DUPLICATE_OFFSET_PX
    );
    return {
      doc: { ...doc, paths: [...doc.paths, ...clones] },
      selectedPathIds: new Set(clones.map((c) => c.id))
    };
  }

  if (last.kind === "move") {
    if (last.duplicate) {
      const clones = clonePathsPreservingGroups(selectedUnlocked, last.dx, last.dy);
      return {
        doc: { ...doc, paths: [...doc.paths, ...clones] },
        selectedPathIds: new Set(clones.map((c) => c.id))
      };
    }
    return {
      doc: {
        ...doc,
        paths: doc.paths.map((p) =>
          selectedIds.has(p.id) && !p.locked ? translatePath(p, last.dx, last.dy) : p
        )
      },
      selectedPathIds: new Set(selectedIds)
    };
  }

  const bounds = getSelectionBounds(selectedUnlocked);
  if (!bounds) return null;
  const center = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2
  };

  if (last.kind === "scale") {
    if (last.duplicate) {
      const clones: VectorPath[] = clonePathsPreservingGroups(selectedUnlocked, 0, 0).map((c) =>
        scalePathAround(c, center, last.sx, last.sy)
      );
      return {
        doc: { ...doc, paths: [...doc.paths, ...clones] },
        selectedPathIds: new Set(clones.map((c) => c.id))
      };
    }
    return {
      doc: {
        ...doc,
        paths: doc.paths.map((p) =>
          selectedIds.has(p.id) && !p.locked ? scalePathAround(p, center, last.sx, last.sy) : p
        )
      },
      selectedPathIds: new Set(selectedIds)
    };
  }

  // Rotate
  if (last.duplicate) {
    const clones: VectorPath[] = clonePathsPreservingGroups(selectedUnlocked, 0, 0).map((c) =>
      rotatePathAround(c, center, last.angle)
    );
    return {
      doc: { ...doc, paths: [...doc.paths, ...clones] },
      selectedPathIds: new Set(clones.map((c) => c.id))
    };
  }
  return {
    doc: {
      ...doc,
      paths: doc.paths.map((p) =>
        selectedIds.has(p.id) && !p.locked ? rotatePathAround(p, center, last.angle) : p
      )
    },
    selectedPathIds: new Set(selectedIds)
  };
}
