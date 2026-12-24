import type { VectorPath } from "../types/document";

export type SelectSimilarMode =
  | "fillAndStroke"
  | "fill"
  | "stroke"
  | "strokeWeight"
  | "fillStrokeWeight";

function normColor(c: string | null | undefined): string | null {
  if (!c) return null;
  const trimmed = c.trim().toLowerCase();
  if (!trimmed || trimmed === "none" || trimmed === "transparent") return null;
  return trimmed;
}

/**
 * Find all visible, unlocked paths in allPaths that match the currently selected reference path(s)
 * according to the chosen Select Similar mode.
 */
export function findSimilarPathIds(
  allPaths: VectorPath[],
  selectedIds: Set<string>,
  mode: SelectSimilarMode = "fillAndStroke"
): Set<string> {
  const refPaths = allPaths.filter((p) => selectedIds.has(p.id) && p.visible && !p.locked);
  if (refPaths.length === 0) return new Set(selectedIds);

  const ref = refPaths[0];
  const refFill = normColor(ref.style.fill);
  const refStroke = normColor(ref.style.stroke);
  const refWeight = Math.round((ref.style.strokeWidth ?? 0) * 100) / 100;

  const matched = new Set<string>();
  for (const p of allPaths) {
    if (!p.visible || p.locked) continue;
    const pFill = normColor(p.style.fill);
    const pStroke = normColor(p.style.stroke);
    const pWeight = Math.round((p.style.strokeWidth ?? 0) * 100) / 100;

    let ok = false;
    switch (mode) {
      case "fillAndStroke":
        ok = pFill === refFill && pStroke === refStroke;
        break;
      case "fill":
        ok = pFill === refFill;
        break;
      case "stroke":
        ok = pStroke === refStroke;
        break;
      case "strokeWeight":
        ok = Math.abs(pWeight - refWeight) < 0.05 && (refStroke === null ? pStroke === null : pStroke !== null);
        break;
      case "fillStrokeWeight":
        ok = pFill === refFill && pStroke === refStroke && Math.abs(pWeight - refWeight) < 0.05;
        break;
    }
    if (ok) matched.add(p.id);
  }
  return matched;
}
