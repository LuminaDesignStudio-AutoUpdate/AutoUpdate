import type { Rect, VectorPath } from "../types/document";
import { getPathBounds, translatePath } from "./math";
import { getTopGroupId } from "./grouping";

export type AlignTarget = "selection" | "artboard" | "keyObject";
export type AlignOp = "left" | "centerH" | "right" | "top" | "centerV" | "bottom";
export type DistributeOp = "centerH" | "centerV" | "spaceH" | "spaceV";

export interface AlignBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** One logical selection unit: a single object, or every member of one top-level group / clipping group. */
export interface AlignUnit {
  key: string;
  /** All path ids that move together with this unit (includes unselected group siblings). */
  pathIds: string[];
  /** Selected path ids that belong to this unit. */
  selectedIds: string[];
  name: string;
  bounds: AlignBox;
  locked: boolean;
}

const EPS = 1e-9;

function rectToBox(r: Rect): AlignBox {
  return { minX: r.x, minY: r.y, maxX: r.x + r.width, maxY: r.y + r.height };
}

function unionBox(a: AlignBox | null, b: AlignBox): AlignBox {
  if (!a) return { ...b };
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY)
  };
}

/** Logical-unit key for a path: top-level group, else clipping mask group, else the path itself. */
export function alignUnitKey(p: VectorPath): string {
  const top = getTopGroupId(p);
  if (top) return "g:" + top;
  if (p.clipGroupId) return "c:" + p.clipGroupId;
  return "p:" + p.id;
}

/**
 * Build the logical selection units for alignment. Selected paths that share a top-level
 * group (or clipping mask group) collapse into one unit containing every member of that
 * group, so the group moves as a whole. Units are returned in document order.
 */
export function buildAlignUnits(paths: VectorPath[], selectedIds: ReadonlySet<string>): AlignUnit[] {
  const selectedKeys = new Set<string>();
  for (const p of paths) {
    if (selectedIds.has(p.id) && !p.locked) selectedKeys.add(alignUnitKey(p));
  }
  if (selectedKeys.size === 0) return [];

  const map = new Map<string, { paths: VectorPath[]; selectedIds: string[]; box: AlignBox | null; locked: boolean }>();
  for (const p of paths) {
    const key = alignUnitKey(p);
    if (!selectedKeys.has(key)) continue;
    let u = map.get(key);
    if (!u) {
      u = { paths: [], selectedIds: [], box: null, locked: false };
      map.set(key, u);
    }
    u.paths.push(p);
    if (selectedIds.has(p.id)) u.selectedIds.push(p.id);
    if (p.locked) u.locked = true;
    u.box = unionBox(u.box, rectToBox(getPathBounds(p)));
  }

  const units: AlignUnit[] = [];
  for (const [key, u] of map) {
    if (!u.box) continue;
    const isGroup = !key.startsWith("p:");
    const first = u.paths[0];
    units.push({
      key,
      pathIds: u.paths.map((p) => p.id),
      selectedIds: u.selectedIds,
      name: isGroup
        ? (key.startsWith("c:") ? "Clipping Group" : "Group") + " (" + u.paths.length + ")"
        : first.name || "Object",
      bounds: u.box,
      locked: u.locked
    });
  }
  return units;
}

export function unionUnitBounds(units: AlignUnit[]): AlignBox | null {
  let box: AlignBox | null = null;
  for (const u of units) box = unionBox(box, u.bounds);
  return box;
}

export function artboardBox(artboard: { width: number; height: number }): AlignBox {
  return { minX: 0, minY: 0, maxX: artboard.width, maxY: artboard.height };
}

/**
 * Default key unit: the unit containing the explicit key object id, otherwise the unit
 * containing the most recently selected path, otherwise the last unit.
 */
export function resolveKeyUnit(
  units: AlignUnit[],
  keyObjectId: string | null | undefined,
  selectionOrder: readonly string[] = []
): AlignUnit | null {
  if (units.length === 0) return null;
  if (keyObjectId) {
    const found = units.find((u) => u.pathIds.includes(keyObjectId));
    if (found) return found;
  }
  for (let i = selectionOrder.length - 1; i >= 0; i--) {
    const id = selectionOrder[i];
    const found = units.find((u) => u.selectedIds.includes(id));
    if (found) return found;
  }
  return units[units.length - 1];
}

export interface AlignOptions {
  target: AlignTarget;
  artboard: { width: number; height: number };
  keyObjectId?: string | null;
  selectionOrder?: readonly string[];
}

interface Move {
  dx: number;
  dy: number;
}

function applyMoves(paths: VectorPath[], units: AlignUnit[], moves: Map<string, Move>): { paths: VectorPath[]; moved: boolean } {
  const byPath = new Map<string, Move>();
  for (const u of units) {
    const m = moves.get(u.key);
    if (!m || u.locked) continue;
    if (Math.abs(m.dx) < EPS && Math.abs(m.dy) < EPS) continue;
    for (const id of u.pathIds) byPath.set(id, m);
  }
  if (byPath.size === 0) return { paths, moved: false };
  return {
    paths: paths.map((p) => {
      const m = byPath.get(p.id);
      return m ? translatePath(p, m.dx, m.dy) : p;
    }),
    moved: true
  };
}

/** Compute the alignment target rectangle for the given mode. */
export function resolveAlignTargetBox(
  units: AlignUnit[],
  opts: AlignOptions
): { box: AlignBox | null; keyUnit: AlignUnit | null } {
  if (units.length === 0) return { box: null, keyUnit: null };
  if (opts.target === "artboard") return { box: artboardBox(opts.artboard), keyUnit: null };
  if (opts.target === "keyObject") {
    const keyUnit = resolveKeyUnit(units, opts.keyObjectId, opts.selectionOrder);
    return { box: keyUnit ? { ...keyUnit.bounds } : null, keyUnit };
  }
  // Selection: a single unit aligns to the artboard so one click centers an object.
  if (units.length === 1) return { box: artboardBox(opts.artboard), keyUnit: null };
  return { box: unionUnitBounds(units), keyUnit: null };
}

export function alignUnits(paths: VectorPath[], units: AlignUnit[], op: AlignOp, opts: AlignOptions): { paths: VectorPath[]; moved: boolean } {
  const { box, keyUnit } = resolveAlignTargetBox(units, opts);
  if (!box) return { paths, moved: false };
  if (opts.target === "keyObject" && units.length < 2) return { paths, moved: false };
  const moves = new Map<string, Move>();
  for (const u of units) {
    if (keyUnit && u.key === keyUnit.key) {
      moves.set(u.key, { dx: 0, dy: 0 });
      continue;
    }
    const b = u.bounds;
    let dx = 0;
    let dy = 0;
    switch (op) {
      case "left":
        dx = box.minX - b.minX;
        break;
      case "centerH":
        dx = (box.minX + box.maxX) / 2 - (b.minX + b.maxX) / 2;
        break;
      case "right":
        dx = box.maxX - b.maxX;
        break;
      case "top":
        dy = box.minY - b.minY;
        break;
      case "centerV":
        dy = (box.minY + box.maxY) / 2 - (b.minY + b.maxY) / 2;
        break;
      case "bottom":
        dy = box.maxY - b.maxY;
        break;
    }
    moves.set(u.key, { dx, dy });
  }
  return applyMoves(paths, units, moves);
}

/** Minimum number of logical units required to distribute. */
export const MIN_DISTRIBUTE_UNITS = 3;

export function distributeUnits(paths: VectorPath[], units: AlignUnit[], op: DistributeOp): { paths: VectorPath[]; moved: boolean } {
  const n = units.length;
  if (n < MIN_DISTRIBUTE_UNITS) return { paths, moved: false };
  const moves = new Map<string, Move>();
  const horiz = op === "centerH" || op === "spaceH";

  if (op === "centerH" || op === "centerV") {
    const center = (u: AlignUnit) =>
      horiz ? (u.bounds.minX + u.bounds.maxX) / 2 : (u.bounds.minY + u.bounds.maxY) / 2;
    const sorted = [...units].sort((a, b) => center(a) - center(b));
    const first = center(sorted[0]);
    const last = center(sorted[n - 1]);
    for (let i = 1; i < n - 1; i++) {
      const target = first + ((last - first) * i) / (n - 1);
      const d = target - center(sorted[i]);
      moves.set(sorted[i].key, horiz ? { dx: d, dy: 0 } : { dx: 0, dy: d });
    }
  } else {
    const start = (u: AlignUnit) => (horiz ? u.bounds.minX : u.bounds.minY);
    const size = (u: AlignUnit) =>
      horiz ? u.bounds.maxX - u.bounds.minX : u.bounds.maxY - u.bounds.minY;
    const end = (u: AlignUnit) => (horiz ? u.bounds.maxX : u.bounds.maxY);
    const sorted = [...units].sort((a, b) => start(a) - start(b) || end(a) - end(b));
    const span = end(sorted[n - 1]) - start(sorted[0]);
    const total = sorted.reduce((s, u) => s + size(u), 0);
    const gap = (span - total) / (n - 1);
    let cursor = end(sorted[0]) + gap;
    for (let i = 1; i < n - 1; i++) {
      const u = sorted[i];
      const d = cursor - start(u);
      moves.set(u.key, horiz ? { dx: d, dy: 0 } : { dx: 0, dy: d });
      cursor += size(u) + gap;
    }
  }
  return applyMoves(paths, units, moves);
}

export function alignPaths(
  paths: VectorPath[],
  selectedIds: ReadonlySet<string>,
  op: AlignOp,
  opts: AlignOptions
): { paths: VectorPath[]; moved: boolean } {
  return alignUnits(paths, buildAlignUnits(paths, selectedIds), op, opts);
}

export function distributePaths(
  paths: VectorPath[],
  selectedIds: ReadonlySet<string>,
  op: DistributeOp
): { paths: VectorPath[]; moved: boolean } {
  return distributeUnits(paths, buildAlignUnits(paths, selectedIds), op);
}
