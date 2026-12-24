import type { Rect, UserGuide, Vec2, VectorPath } from "../types/document";
import { getPathBounds } from "./math";

export interface SmartGuideLine {
  orientation: "vertical" | "horizontal";
  /** World-space coordinate (x for vertical, y for horizontal). */
  pos: number;
  /** World-space span start (y for vertical, x for horizontal). */
  from: number;
  /** World-space span end (y for vertical, x for horizontal). */
  to: number;
  /** World-space tick marker points along the guide. */
  markers: Vec2[];
}

export interface SmartSnapResult {
  dx: number;
  dy: number;
  guides: SmartGuideLine[];
}

export interface ResizeSnapResult {
  snapX: number | null;
  snapY: number | null;
  guides: SmartGuideLine[];
}

interface AxisTarget {
  pos: number;
  spanFrom: number;
  spanTo: number;
}

function rectXTargets(r: Rect): AxisTarget[] {
  const from = r.y;
  const to = r.y + r.height;
  return [
    { pos: r.x, spanFrom: from, spanTo: to },
    { pos: r.x + r.width / 2, spanFrom: from, spanTo: to },
    { pos: r.x + r.width, spanFrom: from, spanTo: to }
  ];
}

function rectYTargets(r: Rect): AxisTarget[] {
  const from = r.x;
  const to = r.x + r.width;
  return [
    { pos: r.y, spanFrom: from, spanTo: to },
    { pos: r.y + r.height / 2, spanFrom: from, spanTo: to },
    { pos: r.y + r.height, spanFrom: from, spanTo: to }
  ];
}

function buildTargets(otherBounds: Rect[], artboard: { width: number; height: number }, userGuides?: UserGuide[]) {
  const allRects: Rect[] = [
    { x: 0, y: 0, width: artboard.width, height: artboard.height },
    ...otherBounds
  ];
  const xTargets: AxisTarget[] = [];
  const yTargets: AxisTarget[] = [];
  for (const r of allRects) {
    xTargets.push(...rectXTargets(r));
    yTargets.push(...rectYTargets(r));
  }
  if (userGuides && userGuides.length > 0) {
    for (const g of userGuides) {
      if (g.orientation === "vertical") {
        xTargets.push({ pos: g.pos, spanFrom: 0, spanTo: artboard.height });
      } else {
        yTargets.push({ pos: g.pos, spanFrom: 0, spanTo: artboard.width });
      }
    }
  }
  return { xTargets, yTargets };
}

/**
 * Compute magnetic snap deltas (dx, dy) and magenta guide lines while moving a selection.
 * `movingBounds` is the selection's bounds at the *proposed* (unsnapped) position.
 */
export function computeMoveSnap(
  movingBounds: Rect,
  otherBounds: Rect[],
  artboard: { width: number; height: number },
  thresholdWorld: number,
  userGuides?: UserGuide[]
): SmartSnapResult {
  const { xTargets, yTargets } = buildTargets(otherBounds, artboard, userGuides);

  const movXs = [
    movingBounds.x,
    movingBounds.x + movingBounds.width / 2,
    movingBounds.x + movingBounds.width
  ];
  const movYs = [
    movingBounds.y,
    movingBounds.y + movingBounds.height / 2,
    movingBounds.y + movingBounds.height
  ];

  let bestDx = 0;
  let bestAbsDx = thresholdWorld + 1e-9;
  let snappedX = false;

  for (const mx of movXs) {
    for (const t of xTargets) {
      const diff = t.pos - mx;
      const ad = Math.abs(diff);
      if (ad < bestAbsDx) {
        bestAbsDx = ad;
        bestDx = diff;
        snappedX = true;
      }
    }
  }

  let bestDy = 0;
  let bestAbsDy = thresholdWorld + 1e-9;
  let snappedY = false;

  for (const my of movYs) {
    for (const t of yTargets) {
      const diff = t.pos - my;
      const ad = Math.abs(diff);
      if (ad < bestAbsDy) {
        bestAbsDy = ad;
        bestDy = diff;
        snappedY = true;
      }
    }
  }

  const dx = snappedX ? bestDx : 0;
  const dy = snappedY ? bestDy : 0;

  const snappedBounds: Rect = {
    x: movingBounds.x + dx,
    y: movingBounds.y + dy,
    width: movingBounds.width,
    height: movingBounds.height
  };

  const guides: SmartGuideLine[] = [];
  const EPS = 1e-3;

  if (snappedX) {
    const sXs = [
      snappedBounds.x,
      snappedBounds.x + snappedBounds.width / 2,
      snappedBounds.x + snappedBounds.width
    ];
    const usedPos = new Set<number>();
    for (const sx of sXs) {
      const matches = xTargets.filter((t) => Math.abs(t.pos - sx) <= EPS);
      if (matches.length === 0) continue;
      const key = Math.round(sx * 100);
      if (usedPos.has(key)) continue;
      usedPos.add(key);

      let from = snappedBounds.y;
      let to = snappedBounds.y + snappedBounds.height;
      const markers: Vec2[] = [
        { x: sx, y: snappedBounds.y + snappedBounds.height / 2 }
      ];
      for (const m of matches) {
        if (m.spanFrom < from) from = m.spanFrom;
        if (m.spanTo > to) to = m.spanTo;
        markers.push({ x: sx, y: (m.spanFrom + m.spanTo) / 2 });
      }
      guides.push({ orientation: "vertical", pos: sx, from, to, markers });
    }
  }

  if (snappedY) {
    const sYs = [
      snappedBounds.y,
      snappedBounds.y + snappedBounds.height / 2,
      snappedBounds.y + snappedBounds.height
    ];
    const usedPos = new Set<number>();
    for (const sy of sYs) {
      const matches = yTargets.filter((t) => Math.abs(t.pos - sy) <= EPS);
      if (matches.length === 0) continue;
      const key = Math.round(sy * 100);
      if (usedPos.has(key)) continue;
      usedPos.add(key);

      let from = snappedBounds.x;
      let to = snappedBounds.x + snappedBounds.width;
      const markers: Vec2[] = [
        { x: snappedBounds.x + snappedBounds.width / 2, y: sy }
      ];
      for (const m of matches) {
        if (m.spanFrom < from) from = m.spanFrom;
        if (m.spanTo > to) to = m.spanTo;
        markers.push({ x: (m.spanFrom + m.spanTo) / 2, y: sy });
      }
      guides.push({ orientation: "horizontal", pos: sy, from, to, markers });
    }
  }

  return { dx, dy, guides };
}

/**
 * Compute magnetic snap coordinates and guide lines for a dragged resize handle.
 */
export function computeResizeSnap(
  dragged: { x?: number; y?: number; spanY?: [number, number]; spanX?: [number, number] },
  otherBounds: Rect[],
  artboard: { width: number; height: number },
  thresholdWorld: number
): ResizeSnapResult {
  const { xTargets, yTargets } = buildTargets(otherBounds, artboard);
  const guides: SmartGuideLine[] = [];
  const EPS = 1e-3;

  let snapX: number | null = null;
  if (dragged.x !== undefined) {
    let bestAbs = thresholdWorld + 1e-9;
    let bestPos: number | null = null;
    for (const t of xTargets) {
      const ad = Math.abs(t.pos - dragged.x);
      if (ad < bestAbs) {
        bestAbs = ad;
        bestPos = t.pos;
      }
    }
    if (bestPos !== null) {
      snapX = bestPos;
      const matches = xTargets.filter((t) => Math.abs(t.pos - bestPos!) <= EPS);
      let from = dragged.spanY ? dragged.spanY[0] : 0;
      let to = dragged.spanY ? dragged.spanY[1] : artboard.height;
      const markers: Vec2[] = [];
      for (const m of matches) {
        if (m.spanFrom < from) from = m.spanFrom;
        if (m.spanTo > to) to = m.spanTo;
        markers.push({ x: bestPos, y: (m.spanFrom + m.spanTo) / 2 });
      }
      guides.push({ orientation: "vertical", pos: bestPos, from, to, markers });
    }
  }

  let snapY: number | null = null;
  if (dragged.y !== undefined) {
    let bestAbs = thresholdWorld + 1e-9;
    let bestPos: number | null = null;
    for (const t of yTargets) {
      const ad = Math.abs(t.pos - dragged.y);
      if (ad < bestAbs) {
        bestAbs = ad;
        bestPos = t.pos;
      }
    }
    if (bestPos !== null) {
      snapY = bestPos;
      const matches = yTargets.filter((t) => Math.abs(t.pos - bestPos!) <= EPS);
      let from = dragged.spanX ? dragged.spanX[0] : 0;
      let to = dragged.spanX ? dragged.spanX[1] : artboard.width;
      const markers: Vec2[] = [];
      for (const m of matches) {
        if (m.spanFrom < from) from = m.spanFrom;
        if (m.spanTo > to) to = m.spanTo;
        markers.push({ x: (m.spanFrom + m.spanTo) / 2, y: bestPos });
      }
      guides.push({ orientation: "horizontal", pos: bestPos, from, to, markers });
    }
  }

  return { snapX, snapY, guides };
}

export interface PointSnapResult {
  point: Vec2;
  snappedX: boolean;
  snappedY: boolean;
  guides: SmartGuideLine[];
}

/**
 * Snap a world-space cursor point to existing visible paths' anchor points,
 * bounding-box corners/edges/centers, and artboard edges/center.
 * Used during shape creation (Rectangle, Ellipse, Line, Pen, Artboard).
 */
export function snapPointToTargets(
  point: Vec2,
  paths: VectorPath[],
  artboard: { width: number; height: number },
  thresholdWorld: number,
  excludeIds?: Set<string>
): PointSnapResult {
  const xTargets: AxisTarget[] = [];
  const yTargets: AxisTarget[] = [];
  const cornerPoints: Vec2[] = [
    { x: 0, y: 0 },
    { x: artboard.width, y: 0 },
    { x: artboard.width, y: artboard.height },
    { x: 0, y: artboard.height },
    { x: artboard.width / 2, y: artboard.height / 2 }
  ];

  // Artboard edges & center
  const abRect: Rect = { x: 0, y: 0, width: artboard.width, height: artboard.height };
  xTargets.push(...rectXTargets(abRect));
  yTargets.push(...rectYTargets(abRect));

  // Existing visible paths: bounding-box edges/centers/corners + anchor points
  for (const p of paths) {
    if (!p.visible || p.anchors.length === 0) continue;
    if (excludeIds && excludeIds.has(p.id)) continue;
    const b = getPathBounds(p);
    xTargets.push(...rectXTargets(b));
    yTargets.push(...rectYTargets(b));
    cornerPoints.push(
      { x: b.x, y: b.y },
      { x: b.x + b.width, y: b.y },
      { x: b.x + b.width, y: b.y + b.height },
      { x: b.x, y: b.y + b.height },
      { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    );
    if (p.kind !== "text") {
      for (const a of p.anchors) {
        cornerPoints.push({ x: a.x, y: a.y });
        xTargets.push({ pos: a.x, spanFrom: a.y, spanTo: a.y });
        yTargets.push({ pos: a.y, spanFrom: a.x, spanTo: a.x });
      }
      if (p.subpaths) {
        for (const sp of p.subpaths) {
          for (const a of sp) {
            cornerPoints.push({ x: a.x, y: a.y });
            xTargets.push({ pos: a.x, spanFrom: a.y, spanTo: a.y });
            yTargets.push({ pos: a.y, spanFrom: a.x, spanTo: a.x });
          }
        }
      }
    }
  }

  // First check direct 2D corner / anchor point snap within threshold
  let bestCorner: Vec2 | null = null;
  let bestCornerDist = thresholdWorld + 1e-9;
  for (const cp of cornerPoints) {
    const d = Math.hypot(cp.x - point.x, cp.y - point.y);
    if (d < bestCornerDist) {
      bestCornerDist = d;
      bestCorner = cp;
    }
  }

  let snapX: number | null = bestCorner ? bestCorner.x : null;
  let snapY: number | null = bestCorner ? bestCorner.y : null;

  if (snapX === null) {
    let bestAbsX = thresholdWorld + 1e-9;
    for (const t of xTargets) {
      const ad = Math.abs(t.pos - point.x);
      if (ad < bestAbsX) {
        bestAbsX = ad;
        snapX = t.pos;
      }
    }
  }

  if (snapY === null) {
    let bestAbsY = thresholdWorld + 1e-9;
    for (const t of yTargets) {
      const ad = Math.abs(t.pos - point.y);
      if (ad < bestAbsY) {
        bestAbsY = ad;
        snapY = t.pos;
      }
    }
  }

  const outPoint: Vec2 = {
    x: snapX !== null ? snapX : point.x,
    y: snapY !== null ? snapY : point.y
  };

  const guides: SmartGuideLine[] = [];
  const EPS = 1e-3;

  if (snapX !== null) {
    const matches = xTargets.filter((t) => Math.abs(t.pos - snapX!) <= EPS);
    let from = outPoint.y;
    let to = outPoint.y;
    const markers: Vec2[] = [{ x: snapX, y: outPoint.y }];
    for (const m of matches) {
      if (m.spanFrom < from) from = m.spanFrom;
      if (m.spanTo > to) to = m.spanTo;
      markers.push({ x: snapX, y: (m.spanFrom + m.spanTo) / 2 });
    }
    guides.push({ orientation: "vertical", pos: snapX, from, to, markers });
  }

  if (snapY !== null) {
    const matches = yTargets.filter((t) => Math.abs(t.pos - snapY!) <= EPS);
    let from = outPoint.x;
    let to = outPoint.x;
    const markers: Vec2[] = [{ x: outPoint.x, y: snapY }];
    for (const m of matches) {
      if (m.spanFrom < from) from = m.spanFrom;
      if (m.spanTo > to) to = m.spanTo;
      markers.push({ x: (m.spanFrom + m.spanTo) / 2, y: snapY });
    }
    guides.push({ orientation: "horizontal", pos: snapY, from, to, markers });
  }

  return {
    point: outPoint,
    snappedX: snapX !== null,
    snappedY: snapY !== null,
    guides
  };
}
