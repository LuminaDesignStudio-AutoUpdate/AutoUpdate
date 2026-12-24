import type { DraftlineDocument, VectorPath } from "../types/document";
import { uid } from "./math";
import { clonePathWithOffset } from "./shapes";

/** Return the outermost group ID of a path, or null if ungrouped. */
export function getTopGroupId(path: VectorPath): string | null {
  const g = path.groupIds;
  return g && g.length > 0 ? g[g.length - 1] : null;
}

/** Return the nesting depth of a path (0 = ungrouped). */
export function getGroupDepth(path: VectorPath): number {
  return path.groupIds ? path.groupIds.length : 0;
}

/**
 * Expand a set of path IDs to include every visible, unlocked member of any
 * top-level group touched by the seed IDs (Select tool behavior).
 */
export function expandSelectionToGroups(
  paths: VectorPath[],
  seedIds: Iterable<string>
): Set<string> {
  const result = new Set<string>(seedIds);
  const topGroups = new Set<string>();
  for (const p of paths) {
    if (!result.has(p.id)) continue;
    const top = getTopGroupId(p);
    if (top) topGroups.add(top);
  }
  if (topGroups.size === 0) return result;
  for (const p of paths) {
    if (!p.visible || p.locked) continue;
    const top = getTopGroupId(p);
    if (top && topGroups.has(top)) {
      result.add(p.id);
    }
  }
  return result;
}

/** Check whether the current selection can be grouped (2+ unlocked items, not already one single group). */
export function canGroupSelection(paths: VectorPath[], selectedIds: Set<string>): boolean {
  const unlocked = paths.filter((p) => selectedIds.has(p.id) && !p.locked);
  if (unlocked.length < 2) return false;
  const firstTop = getTopGroupId(unlocked[0]);
  if (firstTop && unlocked.every((p) => getTopGroupId(p) === firstTop)) {
    return false;
  }
  return true;
}

/** Check whether any selected unlocked path belongs to a group. */
export function canUngroupSelection(paths: VectorPath[], selectedIds: Set<string>): boolean {
  return paths.some((p) => selectedIds.has(p.id) && !p.locked && getTopGroupId(p) !== null);
}

/**
 * Group the selected unlocked paths (expanding partial group selections so
 * existing groups stay intact). Supports nested groups by pushing a new outer groupId.
 */
export function groupSelectedPaths(
  doc: DraftlineDocument,
  selectedIds: Set<string>
): { doc: DraftlineDocument; groupId: string | null; memberIds: Set<string> } {
  const expanded = expandSelectionToGroups(doc.paths, selectedIds);
  if (!canGroupSelection(doc.paths, expanded)) {
    return { doc, groupId: null, memberIds: expanded };
  }
  const groupId = uid("grp");
  const memberIds = new Set<string>();
  const nextPaths = doc.paths.map((p) => {
    if (!expanded.has(p.id) || p.locked) return p;
    memberIds.add(p.id);
    return {
      ...p,
      groupIds: [...(p.groupIds ?? []), groupId]
    };
  });
  return {
    doc: { ...doc, paths: nextPaths },
    groupId,
    memberIds
  };
}

/**
 * Ungroup the outermost group of every selected unlocked path.
 */
export function ungroupSelectedPaths(
  doc: DraftlineDocument,
  selectedIds: Set<string>
): { doc: DraftlineDocument; ungrouped: boolean } {
  const targetGroups = new Set<string>();
  for (const p of doc.paths) {
    if (!selectedIds.has(p.id) || p.locked) continue;
    const top = getTopGroupId(p);
    if (top) targetGroups.add(top);
  }
  if (targetGroups.size === 0) {
    return { doc, ungrouped: false };
  }
  const nextPaths = doc.paths.map((p) => {
    if (p.locked) return p;
    const top = getTopGroupId(p);
    if (!top || !targetGroups.has(top)) return p;
    const nextGroupIds = (p.groupIds ?? []).slice(0, -1);
    return {
      ...p,
      groupIds: nextGroupIds.length > 0 ? nextGroupIds : undefined
    };
  });
  return {
    doc: { ...doc, paths: nextPaths },
    ungrouped: true
  };
}

/**
 * Clone a list of paths with an offset, remapping all groupIds to fresh IDs
 * so cloned groups are independent of the originals.
 */
export function clonePathsPreservingGroups(
  paths: VectorPath[],
  dx: number,
  dy: number
): VectorPath[] {
  const groupRemap = new Map<string, string>();
  const remapId = (oldId: string): string => {
    let next = groupRemap.get(oldId);
    if (!next) {
      next = uid("grp");
      groupRemap.set(oldId, next);
    }
    return next;
  };
  return paths.map((p) => {
    const clone = clonePathWithOffset(p, dx, dy);
    if (p.groupIds && p.groupIds.length > 0) {
      clone.groupIds = p.groupIds.map(remapId);
    }
    if (p.clipGroupId) {
      clone.clipGroupId = remapId(p.clipGroupId);
    }
    return clone;
  });
}
