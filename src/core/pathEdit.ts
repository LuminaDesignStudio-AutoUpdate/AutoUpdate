import type {
  AnchorPoint,
  DraftlineDocument,
  HandleMode,
  Rect,
  SelectedAnchorRef,
  SelectedHandleRef,
  Vec2,
  VectorPath
} from "../types/document";
import { dist, evalCubic, getPathSegments, uid } from "./math";

// ---------------------------------------------------------------------------
// Selection helpers
// ---------------------------------------------------------------------------

export function anchorKey(pathId: string, anchorId: string): string {
  return pathId + "\u0000" + anchorId;
}

export function anchorSelectionSet(refs: SelectedAnchorRef[]): Set<string> {
  const s = new Set<string>();
  for (const r of refs) s.add(anchorKey(r.pathId, r.anchorId));
  return s;
}

export function sameAnchor(a: SelectedAnchorRef, b: SelectedAnchorRef): boolean {
  return a.pathId === b.pathId && a.anchorId === b.anchorId;
}

export function hasAnchor(refs: SelectedAnchorRef[], ref: SelectedAnchorRef): boolean {
  return refs.some((r) => sameAnchor(r, ref));
}

/** Shift+Click behaviour: add the anchor if absent, remove it if present. */
export function toggleAnchor(
  refs: SelectedAnchorRef[],
  ref: SelectedAnchorRef
): SelectedAnchorRef[] {
  return hasAnchor(refs, ref) ? refs.filter((r) => !sameAnchor(r, ref)) : [...refs, ref];
}

/** Shift+Marquee behaviour: union (keeps existing order, appends new ones). */
export function unionAnchors(
  base: SelectedAnchorRef[],
  add: SelectedAnchorRef[]
): SelectedAnchorRef[] {
  const out = [...base];
  for (const r of add) if (!hasAnchor(out, r)) out.push(r);
  return out;
}

/** Drop refs whose path/anchor no longer exists (after delete, undo, load...). */
export function pruneAnchorSelection(
  refs: SelectedAnchorRef[],
  doc: DraftlineDocument
): SelectedAnchorRef[] {
  const valid = new Set<string>();
  for (const p of doc.paths) for (const a of contoursOf(p)) for (const an of a) valid.add(anchorKey(p.id, an.id));
  const next = refs.filter((r) => valid.has(anchorKey(r.pathId, r.anchorId)));
  return next.length === refs.length ? refs : next;
}

// ---------------------------------------------------------------------------
// Anchor / handle edits
// ---------------------------------------------------------------------------

function mapPath(
  doc: DraftlineDocument,
  pathId: string,
  fn: (p: VectorPath) => VectorPath
): DraftlineDocument {
  let changed = false;
  const paths = doc.paths.map((p) => {
    if (p.id !== pathId || p.locked) return p;
    const next = fn(p);
    if (next !== p) changed = true;
    return next;
  });
  return changed ? { ...doc, paths } : doc;
}

function mapAnchor(
  doc: DraftlineDocument,
  pathId: string,
  anchorId: string,
  fn: (a: AnchorPoint, idx: number, arr: AnchorPoint[]) => AnchorPoint
): DraftlineDocument {
  return mapPath(doc, pathId, (p) => {
    let changed = false;
    const mapList = (list: AnchorPoint[]) =>
      list.map((a, idx, arr) => {
        if (a.id !== anchorId) return a;
        const next = fn(a, idx, arr);
        if (next !== a) changed = true;
        return next;
      });
    const anchors = mapList(p.anchors);
    const subpaths = p.subpaths ? p.subpaths.map(mapList) : undefined;
    return changed ? { ...p, kind: "path", anchors, ...(p.subpaths ? { subpaths } : {}) } : p;
  });
}

/** Move one handle of an anchor (null retracts it). */
export function setAnchorHandle(
  doc: DraftlineDocument,
  pathId: string,
  anchorId: string,
  side: "in" | "out",
  handle: Vec2 | null,
  mode?: HandleMode
): DraftlineDocument {
  return mapAnchor(doc, pathId, anchorId, (a) => {
    const next: AnchorPoint =
      side === "in" ? { ...a, inHandle: handle } : { ...a, outHandle: handle };
    if (mode) next.mode = mode;
    return next;
  });
}

/**
 * Constrain a translation delta (dx, dy) to the nearest 0° / 45° / 90° angle.
 * Shared uniformly across Select move and Direct Select anchor drag when Shift is held.
 */
export function constrainDelta45(dx: number, dy: number): Vec2 {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax === 0 && ay === 0) return { x: 0, y: 0 };
  const tan22_5 = Math.SQRT2 - 1; // ~0.41421356
  if (ay <= ax * tan22_5) return { x: dx, y: 0 };
  if (ax <= ay * tan22_5) return { x: 0, y: dy };
  const m = Math.max(ax, ay);
  return { x: Math.sign(dx) * m, y: Math.sign(dy) * m };
}

/**
 * Constrain a Bezier handle drag around its anchor to the nearest 45° angle
 * (0° / 45° / 90° / 135° / 180° / ...) while preserving handle length.
 */
export function constrainHandle45(anchor: Vec2, pointer: Vec2): Vec2 {
  const dx = pointer.x - anchor.x;
  const dy = pointer.y - anchor.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: pointer.x, y: pointer.y };
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: anchor.x + Math.cos(angle) * len,
    y: anchor.y + Math.sin(angle) * len
  };
}

/**
 * Direct Select handle drag.
 * - smooth/symmetric anchor (no Alt): the opposite handle stays collinear; a
 *   symmetric anchor also keeps equal handle lengths.
 * - corner anchor, or Alt held: ONLY the dragged handle moves; Alt converts the
 *   anchor to a corner (sharp cusp).
 * - dragged within retractDist of the anchor: that handle is retracted (null).
 */
export function dragAnchorHandle(
  doc: DraftlineDocument,
  pathId: string,
  anchorId: string,
  side: "in" | "out",
  pointer: Vec2,
  opts: { alt: boolean; retractDist: number; forceIndependent?: boolean; shift?: boolean }
): DraftlineDocument {
  return mapAnchor(doc, pathId, anchorId, (a) => {
    const retracted = dist(pointer, a) <= opts.retractDist;
    const snapped = opts.shift && !retracted ? constrainHandle45(a, pointer) : pointer;
    const nextHandle: Vec2 | null = retracted ? null : { x: snapped.x, y: snapped.y };
    const independent = opts.alt || opts.forceIndependent || a.mode === "corner";

    if (independent) {
      const mode: HandleMode = opts.alt || opts.forceIndependent ? "corner" : a.mode;
      return side === "in"
        ? { ...a, mode, inHandle: nextHandle }
        : { ...a, mode, outHandle: nextHandle };
    }

    if (!nextHandle) {
      // Retracting one side of a smooth point leaves the other side untouched.
      return side === "in"
        ? { ...a, mode: "corner", inHandle: null }
        : { ...a, mode: "corner", outHandle: null };
    }

    const vx = nextHandle.x - a.x;
    const vy = nextHandle.y - a.y;
    const len = Math.hypot(vx, vy) || 1;
    const oppSide = side === "in" ? a.outHandle : a.inHandle;
    const oppLen =
      a.mode === "symmetric" || !oppSide ? len : Math.hypot(oppSide.x - a.x, oppSide.y - a.y);
    const opp = { x: a.x - (vx / len) * oppLen, y: a.y - (vy / len) * oppLen };

    return side === "in"
      ? { ...a, inHandle: nextHandle, outHandle: opp }
      : { ...a, outHandle: nextHandle, inHandle: opp };
  });
}

/** Delete/Backspace with a handle selected: retract just that handle. */
export function retractHandle(doc: DraftlineDocument, ref: SelectedHandleRef): DraftlineDocument {
  return mapAnchor(doc, ref.pathId, ref.anchorId, (a) => {
    const next = ref.handle === "in" ? { ...a, inHandle: null } : { ...a, outHandle: null };
    return { ...next, mode: "corner" };
  });
}

/** Anchor Point tool: click an anchor -> sharp corner (both handles retracted). */
export function makeAnchorCorner(
  doc: DraftlineDocument,
  pathId: string,
  anchorId: string
): DraftlineDocument {
  return mapAnchor(doc, pathId, anchorId, (a) =>
    a.mode === "corner" && !a.inHandle && !a.outHandle
      ? a
      : { ...a, mode: "corner", inHandle: null, outHandle: null }
  );
}

/**
 * Anchor Point tool: drag an anchor -> smooth point with symmetric handles.
 * outHandle follows the pointer, inHandle is mirrored.
 */
export function pullSymmetricHandles(
  doc: DraftlineDocument,
  pathId: string,
  anchorId: string,
  pointer: Vec2
): DraftlineDocument {
  return mapAnchor(doc, pathId, anchorId, (a) => {
    const dx = pointer.x - a.x;
    const dy = pointer.y - a.y;
    return {
      ...a,
      mode: "symmetric",
      outHandle: { x: a.x + dx, y: a.y + dy },
      inHandle: { x: a.x - dx, y: a.y - dy }
    };
  });
}

function moveList(list: AnchorPoint[], ids: Set<string>, dx: number, dy: number): AnchorPoint[] {
  return list.map((a) =>
    ids.has(a.id)
      ? {
          ...a,
          x: a.x + dx,
          y: a.y + dy,
          inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
          outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null
        }
      : a
  );
}

/** All contours of a path: main anchors first, then subpaths. */
function contoursOf(p: VectorPath): AnchorPoint[][] {
  return p.subpaths && p.subpaths.length > 0 ? [p.anchors, ...p.subpaths] : [p.anchors];
}

/** Move every selected anchor (and its handles) by (dx, dy). */
export function translateSelectedAnchors(
  doc: DraftlineDocument,
  refs: SelectedAnchorRef[],
  dx: number,
  dy: number
): DraftlineDocument {
  if (refs.length === 0 || (dx === 0 && dy === 0)) return doc;
  const byPath = new Map<string, Set<string>>();
  for (const r of refs) {
    let set = byPath.get(r.pathId);
    if (!set) byPath.set(r.pathId, (set = new Set()));
    set.add(r.anchorId);
  }
  let changed = false;
  const paths = doc.paths.map((p) => {
    const ids = byPath.get(p.id);
    if (!ids || p.locked) return p;
    changed = true;
    return {
      ...p,
      kind: "path" as const,
      anchors: moveList(p.anchors, ids, dx, dy),
      ...(p.subpaths ? { subpaths: p.subpaths.map((sp) => moveList(sp, ids, dx, dy)) } : {})
    };
  });
  return changed ? { ...doc, paths } : doc;
}

/** Delete every selected anchor; paths left with fewer than 2 anchors are removed. */
export function deleteSelectedAnchors(
  doc: DraftlineDocument,
  refs: SelectedAnchorRef[]
): DraftlineDocument {
  if (refs.length === 0) return doc;
  const byPath = new Map<string, Set<string>>();
  for (const r of refs) {
    let set = byPath.get(r.pathId);
    if (!set) byPath.set(r.pathId, (set = new Set()));
    set.add(r.anchorId);
  }
  const nextPaths: VectorPath[] = [];
  for (const p of doc.paths) {
    const ids = byPath.get(p.id);
    if (!ids || p.locked) {
      nextPaths.push(p);
      continue;
    }
    const remaining = p.anchors.filter((a) => !ids.has(a.id));
    const subsBefore = p.subpaths ?? [];
    const subsAfter = subsBefore
      .map((sp) => sp.filter((a) => !ids.has(a.id)))
      .filter((sp, i) => sp.length === subsBefore[i].length || sp.length >= 2);
    const subsChanged =
      subsAfter.length !== subsBefore.length || subsAfter.some((sp, i) => sp !== subsBefore[i] && sp.length !== subsBefore[i].length);
    if (remaining.length === p.anchors.length && !subsChanged) {
      nextPaths.push(p);
    } else if (remaining.length >= 2) {
      nextPaths.push({
        ...p,
        kind: "path",
        anchors: remaining,
        ...(p.subpaths ? { subpaths: subsAfter.length > 0 ? subsAfter : undefined } : {})
      });
    } else if (subsAfter.length > 0) {
      // Main contour deleted: promote the first surviving subpath.
      nextPaths.push({
        ...p,
        kind: "path",
        anchors: subsAfter[0],
        subpaths: subsAfter.length > 1 ? subsAfter.slice(1) : undefined
      });
    }
  }
  return { ...doc, paths: nextPaths };
}

function smoothAnchorFromNeighbours(a: AnchorPoint, idx: number, arr: AnchorPoint[], closed: boolean): AnchorPoint {
  const n = arr.length;
  const hasPrev = closed || idx > 0;
  const hasNext = closed || idx < n - 1;
  const prevPt = hasPrev ? arr[(idx - 1 + n) % n] : a;
  const nextPt = hasNext ? arr[(idx + 1) % n] : a;
  let tx = nextPt.x - prevPt.x;
  let ty = nextPt.y - prevPt.y;
  let l = Math.hypot(tx, ty);
  if (l < 1e-9) {
    tx = 1;
    ty = 0;
    l = 1;
  }
  tx /= l;
  ty /= l;
  // Handle length ~1/3 of the distance to each neighbour (Illustrator-like).
  const inLen = hasPrev ? Math.max(1, dist(a, prevPt) / 3) : 0;
  const outLen = hasNext ? Math.max(1, dist(a, nextPt) / 3) : 0;
  return {
    ...a,
    mode: "smooth",
    inHandle: hasPrev ? { x: a.x - tx * inLen, y: a.y - ty * inLen } : null,
    outHandle: hasNext ? { x: a.x + tx * outLen, y: a.y + ty * outLen } : null
  };
}

/**
 * Smooth / Corner button: applies to ALL selected anchors.
 * If every selected anchor is already a corner, they all become smooth;
 * otherwise they all become corners.
 */
export function toggleAnchorsSmoothCorner(
  doc: DraftlineDocument,
  refs: SelectedAnchorRef[]
): DraftlineDocument {
  if (refs.length === 0) return doc;
  const byPath = new Map<string, Set<string>>();
  for (const r of refs) {
    let set = byPath.get(r.pathId);
    if (!set) byPath.set(r.pathId, (set = new Set()));
    set.add(r.anchorId);
  }
  let allCorners = true;
  for (const p of doc.paths) {
    const ids = byPath.get(p.id);
    if (!ids) continue;
    for (const contour of contoursOf(p)) for (const a of contour) {
      if (ids.has(a.id) && !(a.mode === "corner" || (!a.inHandle && !a.outHandle))) allCorners = false;
    }
  }
  const makeSmooth = allCorners;
  const paths = doc.paths.map((p) => {
    const ids = byPath.get(p.id);
    if (!ids || p.locked) return p;
    const mapSmooth = (a: AnchorPoint, idx: number, arr: AnchorPoint[], closed: boolean): AnchorPoint => {
      if (!ids.has(a.id)) return a;
      if (makeSmooth) return smoothAnchorFromNeighbours(a, idx, arr, closed);
      return { ...a, mode: "corner" as const, inHandle: null, outHandle: null };
    };
    return {
      ...p,
      kind: "path" as const,
      anchors: p.anchors.map((a, idx, arr) => mapSmooth(a, idx, arr, p.closed)),
      ...(p.subpaths ? { subpaths: p.subpaths.map((sp) => sp.map((a, idx, arr) => mapSmooth(a, idx, arr, true))) } : {})
    };
  });
  return { ...doc, paths };
}


// ---------------------------------------------------------------------------
// Marquee anchor selection
// ---------------------------------------------------------------------------

export function normalizeRect(r: Rect): Rect {
  return {
    x: Math.min(r.x, r.x + r.width),
    y: Math.min(r.y, r.y + r.height),
    width: Math.abs(r.width),
    height: Math.abs(r.height)
  };
}

/** Every anchor of every visible, unlocked path that lies inside the marquee. */
export function anchorsInMarquee(marquee: Rect, paths: VectorPath[]): SelectedAnchorRef[] {
  const box = normalizeRect(marquee);
  const out: SelectedAnchorRef[] = [];
  for (const p of paths) {
    if (!p.visible || p.locked) continue;
    for (const contour of contoursOf(p)) {
      for (const a of contour) {
        if (a.x >= box.x && a.x <= box.x + box.width && a.y >= box.y && a.y <= box.y + box.height) {
          out.push({ pathId: p.id, anchorId: a.id });
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Segment hit testing & bending
// ---------------------------------------------------------------------------

export interface SegmentHit {
  pathId: string;
  /** Index of the segment's start anchor. */
  segIndex: number;
  t: number;
  point: Vec2;
  distance: number;
}

/** Closest point on a cubic segment (coarse sampling + local refinement). */
export function closestPointOnCubic(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  pt: Vec2,
  samples = 32
): { t: number; point: Vec2; distance: number } {
  let bestT = 0;
  let bestD = Infinity;
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const d = dist(evalCubic(p0, p1, p2, p3, t), pt);
    if (d < bestD) {
      bestD = d;
      bestT = t;
    }
  }
  let step = 1 / samples;
  for (let iter = 0; iter < 12; iter++) {
    step /= 2;
    for (const t of [bestT - step, bestT + step]) {
      if (t < 0 || t > 1) continue;
      const d = dist(evalCubic(p0, p1, p2, p3, t), pt);
      if (d < bestD) {
        bestD = d;
        bestT = t;
      }
    }
  }
  return { t: bestT, point: evalCubic(p0, p1, p2, p3, bestT), distance: bestD };
}

/**
 * Closest path segment to a point within tolerance. Paths in preferredIds are
 * checked first (top-most first), then the rest top-most first.
 */
export function hitTestSegment(
  point: Vec2,
  paths: VectorPath[],
  tolerance: number,
  preferredIds?: Set<string>
): SegmentHit | null {
  const ordered: VectorPath[] = [];
  if (preferredIds) {
    for (let i = paths.length - 1; i >= 0; i--) if (preferredIds.has(paths[i].id)) ordered.push(paths[i]);
  }
  for (let i = paths.length - 1; i >= 0; i--) if (!preferredIds?.has(paths[i].id)) ordered.push(paths[i]);

  let best: SegmentHit | null = null;
  for (const p of ordered) {
    if (!p.visible || p.locked || p.anchors.length < 2) continue;
    const segs = getPathSegments(p);
    for (let s = 0; s < segs.length; s++) {
      const seg = segs[s];
      const c = closestPointOnCubic(seg.p0, seg.p1, seg.p2, seg.p3, point);
      if (c.distance <= tolerance && (!best || c.distance < best.distance - 1e-9)) {
        best = { pathId: p.id, segIndex: s, t: c.t, point: c.point, distance: c.distance };
      }
    }
    // Once a preferred path matched, don't fall through to unselected paths.
    if (best && preferredIds?.has(p.id)) return best;
  }
  return best;
}

export interface SegmentBendState {
  pathId: string;
  segIndex: number;
  t: number;
  /** Curve point at t when the drag started. */
  startPoint: Vec2;
  /** Document snapshot at drag start. */
  beforeDoc: DraftlineDocument;
}

/**
 * Prepare a segment for bending: if a bounding handle is missing (straight
 * segment) initialise it at the 1/3 or 2/3 chord point so the segment can bend.
 */
export function beginSegmentBend(
  doc: DraftlineDocument,
  hit: SegmentHit
): { doc: DraftlineDocument; state: SegmentBendState } | null {
  const path = doc.paths.find((p) => p.id === hit.pathId);
  if (!path || path.locked) return null;
  const n = path.anchors.length;
  const ia = hit.segIndex;
  const ib = (hit.segIndex + 1) % n;
  const a = path.anchors[ia];
  const b = path.anchors[ib];
  if (!a || !b) return null;

  const chord = { x: b.x - a.x, y: b.y - a.y };
  const nextA: AnchorPoint = a.outHandle
    ? a
    : { ...a, outHandle: { x: a.x + chord.x / 3, y: a.y + chord.y / 3 } };
  const nextB: AnchorPoint = b.inHandle
    ? b
    : { ...b, inHandle: { x: a.x + (chord.x * 2) / 3, y: a.y + (chord.y * 2) / 3 } };

  let prepared = doc;
  if (nextA !== a || nextB !== b) {
    prepared = {
      ...doc,
      paths: doc.paths.map((p) =>
        p.id === path.id
          ? {
              ...p,
              kind: "path",
              anchors: p.anchors.map((an, i) => (i === ia ? nextA : i === ib ? nextB : an))
            }
          : p
      )
    };
  }
  const p1 = nextA.outHandle as Vec2;
  const p2 = nextB.inHandle as Vec2;
  const t = Math.min(0.95, Math.max(0.05, hit.t));
  return {
    doc: prepared,
    state: {
      pathId: path.id,
      segIndex: hit.segIndex,
      t,
      startPoint: evalCubic(a, p1, p2, b, t),
      beforeDoc: prepared
    }
  };
}

/**
 * Bend a cubic segment so the point at parameter t follows the pointer.
 * B(t) depends on P1 with weight 3(1-t)^2 t and on P2 with weight 3(1-t) t^2;
 * moving both handles by D / (w1 + w2) moves B(t) by exactly D.
 */
export function bendSegment(state: SegmentBendState, pointer: Vec2): DraftlineDocument {
  const { beforeDoc, pathId, segIndex, t } = state;
  const path = beforeDoc.paths.find((p) => p.id === pathId);
  if (!path) return beforeDoc;
  const n = path.anchors.length;
  const ia = segIndex;
  const ib = (segIndex + 1) % n;
  const mt = 1 - t;
  const w1 = 3 * mt * mt * t;
  const w2 = 3 * mt * t * t;
  const denom = w1 + w2;
  if (denom < 1e-9) return beforeDoc;
  const dx = (pointer.x - state.startPoint.x) / denom;
  const dy = (pointer.y - state.startPoint.y) / denom;

  return {
    ...beforeDoc,
    paths: beforeDoc.paths.map((p) => {
      if (p.id !== pathId) return p;
      return {
        ...p,
        kind: "path",
        anchors: p.anchors.map((an, i) => {
          if (i === ia && an.outHandle) {
            return { ...an, outHandle: { x: an.outHandle.x + dx, y: an.outHandle.y + dy } };
          }
          if (i === ib && an.inHandle) {
            return { ...an, inHandle: { x: an.inHandle.x + dx, y: an.inHandle.y + dy } };
          }
          return an;
        })
      };
    })
  };
}

// ---------------------------------------------------------------------------
// Smart Pen: exact cubic Bezier de Casteljau subdivision & anchor removal
// ---------------------------------------------------------------------------

function lerpPt(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * Exact de Casteljau subdivision of a cubic Bezier (p0, p1, p2, p3) at parameter t in (0, 1).
 * The two resulting cubics trace the exact same curve as the original.
 */
export function subdivideCubic(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number
): { left: [Vec2, Vec2, Vec2, Vec2]; right: [Vec2, Vec2, Vec2, Vec2] } {
  const q0 = lerpPt(p0, p1, t);
  const q1 = lerpPt(p1, p2, t);
  const q2 = lerpPt(p2, p3, t);
  const r0 = lerpPt(q0, q1, t);
  const r1 = lerpPt(q1, q2, t);
  const s = lerpPt(r0, r1, t);
  return {
    left: [p0, q0, r0, s],
    right: [s, r1, q2, p3]
  };
}

/**
 * Insert a new anchor point on `pathId`'s `segIndex`-th segment at parameter `t`
 * using exact de Casteljau subdivision so the existing curve shape does not shift.
 */
export function insertAnchorOnSegment(
  doc: DraftlineDocument,
  pathId: string,
  segIndex: number,
  t: number
): { doc: DraftlineDocument; newAnchorId: string } | null {
  const tc = Math.max(1e-4, Math.min(1 - 1e-4, t));
  const pathIdx = doc.paths.findIndex((p) => p.id === pathId);
  if (pathIdx === -1) return null;
  const path = doc.paths[pathIdx];
  if (!path.visible || path.locked) return null;

  const n = path.anchors.length;
  const segCount = path.closed ? n : n - 1;
  if (segIndex < 0 || segIndex >= segCount) return null;

  const nextIdx = (segIndex + 1) % n;
  const a = path.anchors[segIndex];
  const b = path.anchors[nextIdx];
  const newAnchorId = uid("pt");

  const nextAnchors = path.anchors.slice();
  const isStraight = a.outHandle === null && b.inHandle === null;

  let inserted: AnchorPoint;
  if (isStraight) {
    const pt = lerpPt({ x: a.x, y: a.y }, { x: b.x, y: b.y }, tc);
    inserted = {
      id: newAnchorId,
      x: pt.x,
      y: pt.y,
      inHandle: null,
      outHandle: null,
      mode: "corner"
    };
  } else {
    const p0: Vec2 = { x: a.x, y: a.y };
    const p1: Vec2 = a.outHandle ?? p0;
    const p3: Vec2 = { x: b.x, y: b.y };
    const p2: Vec2 = b.inHandle ?? p3;
    const { left, right } = subdivideCubic(p0, p1, p2, p3, tc);

    nextAnchors[segIndex] = { ...a, outHandle: left[1] };
    nextAnchors[nextIdx] = { ...b, inHandle: right[2] };
    inserted = {
      id: newAnchorId,
      x: left[3].x,
      y: left[3].y,
      inHandle: left[2],
      outHandle: right[1],
      mode: "smooth"
    };
  }

  nextAnchors.splice(segIndex + 1, 0, inserted);

  const nextPaths = doc.paths.slice();
  nextPaths[pathIdx] = { ...path, kind: "path", anchors: nextAnchors };
  return {
    doc: { ...doc, paths: nextPaths },
    newAnchorId
  };
}

/** Remove a single anchor point by ID; if the path drops below 2 anchors, remove the path. */
export function removeAnchorById(
  doc: DraftlineDocument,
  pathId: string,
  anchorId: string
): DraftlineDocument {
  return deleteSelectedAnchors(doc, [{ pathId, anchorId }]);
}
