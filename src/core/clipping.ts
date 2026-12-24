import type { AnchorPoint, DraftlineDocument, VectorPath } from "../types/document";
import { uid } from "./math";

function cloneAnchors(anchors: AnchorPoint[]): AnchorPoint[] {
  return anchors.map((a) => ({
    ...a,
    id: uid("a"),
    inHandle: a.inHandle ? { ...a.inHandle } : null,
    outHandle: a.outHandle ? { ...a.outHandle } : null
  }));
}

function contourArea(anchors: AnchorPoint[]): number {
  if (anchors.length < 2) return 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const a of anchors) {
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.x > maxX) maxX = a.x;
    if (a.y > maxY) maxY = a.y;
  }
  return Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
}

/** Check whether selection can form a Clipping Mask (2+ unlocked objects, topmost eligible as vector mask). */
export function canMakeClippingMask(paths: VectorPath[], selectedIds: Set<string>): boolean {
  const sel = paths.filter((p) => selectedIds.has(p.id) && !p.locked);
  if (sel.length < 2) return false;
  // Topmost selected item must be a vector path (non-text) with at least 2 anchors
  const top = sel[sel.length - 1];
  return top.kind !== "text" && top.anchors.length >= 2;
}

/** Check whether any selected unlocked path belongs to a Clipping Mask group. */
export function canReleaseClippingMask(paths: VectorPath[], selectedIds: Set<string>): boolean {
  return paths.some((p) => selectedIds.has(p.id) && !p.locked && Boolean(p.clipGroupId));
}

/**
 * Make a non-destructive Clipping Mask (Ctrl+7):
 * - Topmost selected vector path becomes the mask (isClipMask: true, fill/stroke cleared).
 * - All selected objects receive a shared clipGroupId and outer groupId so Select (V)
 *   moves/transforms the clipped group together while Direct Select (A) edits mask or children.
 */
export function makeClippingMask(
  doc: DraftlineDocument,
  selectedIds: Set<string>
): { doc: DraftlineDocument; clipGroupId: string | null; memberIds: Set<string> } {
  if (!canMakeClippingMask(doc.paths, selectedIds)) {
    return { doc, clipGroupId: null, memberIds: new Set(selectedIds) };
  }

  const clipGroupId = uid("clip");
  const selectedIndices: number[] = [];
  for (let i = 0; i < doc.paths.length; i++) {
    const p = doc.paths[i];
    if (selectedIds.has(p.id) && !p.locked) {
      selectedIndices.push(i);
    }
  }
  const maskIndex = selectedIndices[selectedIndices.length - 1];
  const maskId = doc.paths[maskIndex].id;
  const memberSet = new Set(selectedIndices.map((idx) => doc.paths[idx].id));

  // Keep relative paint order and group all clipped members contiguously at mask's z-position
  const nonMembersBefore: VectorPath[] = [];
  const nonMembersAfter: VectorPath[] = [];
  const members: VectorPath[] = [];

  for (let i = 0; i < doc.paths.length; i++) {
    const p = doc.paths[i];
    if (memberSet.has(p.id)) {
      const isMask = p.id === maskId;
      const nextGroupIds = [...(p.groupIds ?? []), clipGroupId];
      if (isMask) {
        members.push({
          ...p,
          clipGroupId,
          isClipMask: true,
          groupIds: nextGroupIds,
          style: {
            ...p.style,
            fill: null,
            stroke: null
          },
          fillGradient: null,
          mesh: undefined
        });
      } else {
        members.push({
          ...p,
          clipGroupId,
          isClipMask: false,
          groupIds: nextGroupIds
        });
      }
    } else if (i < maskIndex) {
      nonMembersBefore.push(p);
    } else {
      nonMembersAfter.push(p);
    }
  }

  const nextPaths = [...nonMembersBefore, ...members, ...nonMembersAfter];
  return {
    doc: { ...doc, paths: nextPaths },
    clipGroupId,
    memberIds: memberSet
  };
}

/**
 * Release all Clipping Mask groups touched by selectedIds (Ctrl+Alt+7).
 * Restores masked children and gives a colorless mask a clean outline stroke so it remains visible.
 */
export function releaseClippingMask(
  doc: DraftlineDocument,
  selectedIds: Set<string>
): { doc: DraftlineDocument; releasedIds: Set<string>; released: boolean } {
  const targetClipIds = new Set<string>();
  for (const p of doc.paths) {
    if (selectedIds.has(p.id) && !p.locked && p.clipGroupId) {
      targetClipIds.add(p.clipGroupId);
    }
  }
  if (targetClipIds.size === 0) {
    return { doc, releasedIds: new Set(selectedIds), released: false };
  }

  const releasedIds = new Set<string>();
  const nextPaths = doc.paths.map((p) => {
    if (!p.clipGroupId || !targetClipIds.has(p.clipGroupId) || p.locked) return p;
    releasedIds.add(p.id);
    const oldClipId = p.clipGroupId;
    const filteredGroups = (p.groupIds ?? []).filter((gid) => gid !== oldClipId);
    const next: VectorPath = {
      ...p,
      clipGroupId: undefined,
      isClipMask: undefined,
      groupIds: filteredGroups.length > 0 ? filteredGroups : undefined
    };
    if (p.isClipMask && !p.style.fill && !p.style.stroke && !p.fillGradient) {
      next.style = {
        ...p.style,
        stroke: "#0f172a",
        strokeWidth: Math.max(1.5, p.style.strokeWidth || 1.5)
      };
    }
    return next;
  });

  return {
    doc: { ...doc, paths: nextPaths },
    releasedIds,
    released: true
  };
}

/** Check whether selection can be merged into a single Compound Path (2+ unlocked non-text paths). */
export function canMakeCompoundPath(paths: VectorPath[], selectedIds: Set<string>): boolean {
  const eligible = paths.filter(
    (p) => selectedIds.has(p.id) && !p.locked && p.kind !== "text" && p.anchors.length >= 2
  );
  return eligible.length >= 2;
}

/** Check whether any selected unlocked path is a Compound Path (has subpaths). */
export function canReleaseCompoundPath(paths: VectorPath[], selectedIds: Set<string>): boolean {
  return paths.some(
    (p) =>
      selectedIds.has(p.id) &&
      !p.locked &&
      p.kind !== "text" &&
      Array.isArray(p.subpaths) &&
      p.subpaths.length > 0
  );
}

/**
 * Combine 2+ selected vector paths into ONE Compound Path (Ctrl+8):
 * - Collects all contours (main anchors + existing subpaths).
 * - Sorts contours largest-area-first so outer shells & inner holes render cleanly with evenodd fill.
 * - Inherits the topmost selected path's style and z-index.
 */
export function makeCompoundPath(
  doc: DraftlineDocument,
  selectedIds: Set<string>
): { doc: DraftlineDocument; compoundId: string | null } {
  const selectedIndices: number[] = [];
  for (let i = 0; i < doc.paths.length; i++) {
    const p = doc.paths[i];
    if (selectedIds.has(p.id) && !p.locked && p.kind !== "text" && p.anchors.length >= 2) {
      selectedIndices.push(i);
    }
  }
  if (selectedIndices.length < 2) {
    return { doc, compoundId: null };
  }

  const topIndex = selectedIndices[selectedIndices.length - 1];
  const topPath = doc.paths[topIndex];
  const selectedSet = new Set(selectedIndices.map((idx) => doc.paths[idx].id));

  const contours: AnchorPoint[][] = [];
  for (const idx of selectedIndices) {
    const p = doc.paths[idx];
    contours.push(cloneAnchors(p.anchors));
    if (p.subpaths) {
      for (const sp of p.subpaths) {
        if (sp.length >= 2) contours.push(cloneAnchors(sp));
      }
    }
  }

  // Largest bounding-box area first so outer shells come before inner cutouts
  contours.sort((a, b) => contourArea(b) - contourArea(a));

  const compoundId = uid("path");
  const compound: VectorPath = {
    id: compoundId,
    name: "Compound Path",
    kind: "path",
    anchors: contours[0],
    subpaths: contours.slice(1),
    closed: true,
    style: { ...topPath.style },
    fillGradient: topPath.fillGradient
      ? { ...topPath.fillGradient, stops: topPath.fillGradient.stops.map((s) => ({ ...s })) }
      : undefined,
    visible: true,
    locked: false,
    groupIds: topPath.groupIds ? [...topPath.groupIds] : undefined
  };

  const nextPaths: VectorPath[] = [];
  for (let i = 0; i < doc.paths.length; i++) {
    const p = doc.paths[i];
    if (i === topIndex) {
      nextPaths.push(compound);
    } else if (!selectedSet.has(p.id)) {
      nextPaths.push(p);
    }
  }

  return {
    doc: { ...doc, paths: nextPaths },
    compoundId
  };
}

/**
 * Release selected Compound Path(s) back into individual VectorPath objects (Ctrl+Alt+8).
 */
export function releaseCompoundPath(
  doc: DraftlineDocument,
  selectedIds: Set<string>
): { doc: DraftlineDocument; releasedIds: Set<string>; released: boolean } {
  if (!canReleaseCompoundPath(doc.paths, selectedIds)) {
    return { doc, releasedIds: new Set(selectedIds), released: false };
  }

  const releasedIds = new Set<string>();
  const nextPaths: VectorPath[] = [];

  for (const p of doc.paths) {
    if (
      selectedIds.has(p.id) &&
      !p.locked &&
      p.kind !== "text" &&
      p.subpaths &&
      p.subpaths.length > 0
    ) {
      const allContours = [p.anchors, ...p.subpaths];
      allContours.forEach((contour, idx) => {
        const newId = uid("path");
        releasedIds.add(newId);
        nextPaths.push({
          ...p,
          id: newId,
          name: `${p.name} ${idx + 1}`,
          kind: "path",
          anchors: cloneAnchors(contour),
          subpaths: undefined,
          closed: p.closed,
          style: { ...p.style },
          fillGradient: p.fillGradient
            ? { ...p.fillGradient, stops: p.fillGradient.stops.map((s) => ({ ...s })) }
            : undefined
        });
      });
    } else {
      nextPaths.push(p);
    }
  }

  return {
    doc: { ...doc, paths: nextPaths },
    releasedIds,
    released: true
  };
}
