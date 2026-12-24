import type { DraftlineDocument, VectorPath } from "../types/document";
import { getTopGroupId } from "./grouping";

export interface LayerGroupNode {
  kind: "group";
  key: string;
  groupId: string;
  name: string;
  /** Top-down order of member paths inside this group. */
  paths: VectorPath[];
  pathIds: string[];
  allVisible: boolean;
  someVisible: boolean;
  allLocked: boolean;
  someLocked: boolean;
}

export interface LayerPathNode {
  kind: "path";
  key: string;
  path: VectorPath;
  depth: number;
}

export type LayerTreeNode = LayerGroupNode | LayerPathNode;

function inferGroupName(paths: VectorPath[], groupIndex: number): string {
  const names = paths.map((p) => p.name.trim()).filter(Boolean);
  if (names.length > 0 && names.every((n) => n.toLowerCase().startsWith("lumina") || n.toLowerCase().startsWith("design studio"))) {
    return "LUMINA Logo";
  }
  return `Group ${groupIndex}`;
}

/**
 * Build a top-down display tree from document paths (where doc.paths is bottom-to-top).
 * Paths sharing the same outermost group ID are collected into a single collapsible Group folder
 * anchored at the highest member's z-position.
 */
export function buildLayerTree(
  paths: VectorPath[],
  groupNames?: Record<string, string>
): LayerTreeNode[] {
  const topDown = [...paths].reverse();
  const groupMembers = new Map<string, VectorPath[]>();
  for (const p of topDown) {
    const gid = getTopGroupId(p);
    if (!gid) continue;
    let list = groupMembers.get(gid);
    if (!list) {
      list = [];
      groupMembers.set(gid, list);
    }
    list.push(p);
  }

  const emittedGroups = new Set<string>();
  const nodes: LayerTreeNode[] = [];
  let groupCounter = 0;

  for (const p of topDown) {
    const gid = getTopGroupId(p);
    if (!gid) {
      nodes.push({ kind: "path", key: "p:" + p.id, path: p, depth: 0 });
      continue;
    }
    if (emittedGroups.has(gid)) continue;
    emittedGroups.add(gid);
    const members = groupMembers.get(gid) ?? [p];
    groupCounter++;
    nodes.push({
      kind: "group",
      key: "g:" + gid,
      groupId: gid,
      name: groupNames?.[gid]?.trim() || inferGroupName(members, groupCounter),
      paths: members,
      pathIds: members.map((m) => m.id),
      allVisible: members.every((m) => m.visible),
      someVisible: members.some((m) => m.visible),
      allLocked: members.every((m) => m.locked),
      someLocked: members.some((m) => m.locked)
    });
  }

  return nodes;
}

/**
 * Reorder one or more paths (e.g. a single layer or an entire group) to sit visually "above"
 * or "below" targetPathId in the top-down Layers panel.
 * Remember: doc.paths is bottom-to-top, so visually "above" = higher index in doc.paths,
 * visually "below" = lower index in doc.paths.
 */
export function reorderPathsInDocument(
  paths: VectorPath[],
  movingIds: ReadonlySet<string>,
  targetPathId: string,
  position: "above" | "below"
): VectorPath[] {
  if (movingIds.size === 0 || movingIds.has(targetPathId)) return paths;
  const moving = paths.filter((p) => movingIds.has(p.id));
  if (moving.length === 0) return paths;
  const remaining = paths.filter((p) => !movingIds.has(p.id));
  const targetIdx = remaining.findIndex((p) => p.id === targetPathId);
  if (targetIdx === -1) return paths;

  const insertIdx = position === "above" ? targetIdx + 1 : targetIdx;
  const next = [...remaining.slice(0, insertIdx), ...moving, ...remaining.slice(insertIdx)];
  if (next.every((p, i) => p === paths[i])) return paths;
  return next;
}

// ---------------------------------------------------------------------------
// Pure document transforms (used by the editor store; unit-testable directly)
// ---------------------------------------------------------------------------

/**
 * Rename a group folder. Trims the input; a blank name removes the custom name so the
 * folder falls back to its inferred name. Returns the same document when nothing changes.
 */
export function renameGroupInDocument(
  doc: DraftlineDocument,
  groupId: string,
  name: string
): DraftlineDocument {
  if (!groupId) return doc;
  const trimmed = name.trim();
  const current = doc.groupNames ?? {};
  if (trimmed) {
    if (current[groupId] === trimmed) return doc;
    return { ...doc, groupNames: { ...current, [groupId]: trimmed } };
  }
  if (!(groupId in current)) return doc;
  const next = { ...current };
  delete next[groupId];
  return { ...doc, groupNames: next };
}

export interface HideSelectionResult {
  doc: DraftlineDocument;
  hiddenIds: Set<string>;
}

/** Hide all currently selected visible paths (mirrors lock selection). Returns null if nothing to hide. */
export function hideSelectedPaths(
  doc: DraftlineDocument,
  selectedPathIds: ReadonlySet<string>
): HideSelectionResult | null {
  const sel = doc.paths.filter((p) => selectedPathIds.has(p.id) && p.visible);
  if (sel.length === 0) return null;
  const hiddenIds = new Set(sel.map((p) => p.id));
  return {
    doc: { ...doc, paths: doc.paths.map((p) => (hiddenIds.has(p.id) ? { ...p, visible: false } : p)) },
    hiddenIds
  };
}

export interface ShowAllResult {
  doc: DraftlineDocument;
  count: number;
}

/** Make every hidden path visible again. Returns null if nothing was hidden. */
export function showAllHiddenPaths(doc: DraftlineDocument): ShowAllResult | null {
  const count = doc.paths.filter((p) => !p.visible).length;
  if (count === 0) return null;
  return {
    doc: { ...doc, paths: doc.paths.map((p) => (p.visible ? p : { ...p, visible: true })) },
    count
  };
}
