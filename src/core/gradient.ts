import type { FillGradient, GradientStop, GradientType, Rect, Vec2, VectorPath } from "../types/document";
import { getPathBounds, uid } from "./math";

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function sortGradientStops(stops: GradientStop[]): GradientStop[] {
  return [...stops]
    .map((s) => ({
      ...s,
      offset: clamp01(s.offset),
      opacity: clamp01(s.opacity)
    }))
    .sort((a, b) => a.offset - b.offset);
}

export function createDefaultGradient(
  baseColor?: string | null,
  type: GradientType = "linear"
): FillGradient {
  const c1 = baseColor && baseColor.startsWith("#") ? baseColor : "#2ef2d6";
  const c2 = c1.toLowerCase() === "#a855f7" ? "#2ef2d6" : "#a855f7";
  return {
    type,
    stops: [
      { id: uid("stop"), offset: 0, color: c1, opacity: 1 },
      { id: uid("stop"), offset: 1, color: c2, opacity: 1 }
    ],
    x1: type === "radial" ? 0.5 : 0,
    y1: 0.5,
    x2: 1,
    y2: 0.5
  };
}

/** Return gradient angle in degrees [0, 360). */
export function gradientAngleDeg(g: FillGradient): number {
  const rad = Math.atan2(g.y2 - g.y1, g.x2 - g.x1);
  let deg = (rad * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return Math.round(deg * 10) / 10;
}

/** Update normalized x1,y1,x2,y2 symmetrically around (0.5, 0.5) for a given angle in degrees. */
export function setGradientAngleDeg(g: FillGradient, deg: number): FillGradient {
  const rad = ((Number.isFinite(deg) ? deg : 0) * Math.PI) / 180;
  const dx = Math.cos(rad) * 0.5;
  const dy = Math.sin(rad) * 0.5;
  if (g.type === "radial") {
    return {
      ...g,
      x1: 0.5,
      y1: 0.5,
      x2: 0.5 + dx,
      y2: 0.5 + dy
    };
  }
  return {
    ...g,
    x1: 0.5 - dx,
    y1: 0.5 - dy,
    x2: 0.5 + dx,
    y2: 0.5 + dy
  };
}

export function reverseGradientStops(g: FillGradient): FillGradient {
  return {
    ...g,
    stops: sortGradientStops(
      g.stops.map((s) => ({
        ...s,
        offset: clamp01(1 - s.offset)
      }))
    )
  };
}

/** Convert hex color + opacity (0..1) to an rgba() CSS string for Canvas gradients. */
export function hexWithOpacity(hex: string, opacity: number): string {
  const a = clamp01(opacity);
  const clean = hex.trim().replace(/^#/, "");
  let r = 0;
  let g = 0;
  let b = 0;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16) || 0;
    g = parseInt(clean[1] + clean[1], 16) || 0;
    b = parseInt(clean[2] + clean[2], 16) || 0;
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16) || 0;
    g = parseInt(clean.slice(2, 4), 16) || 0;
    b = parseInt(clean.slice(4, 6), 16) || 0;
  } else {
    return hex;
  }
  if (a >= 0.999) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
}

/** Map normalized gradient coordinates into world-space points for a given bounding box. */
export function gradientPointsToWorld(
  g: FillGradient,
  bounds: Rect
): { start: Vec2; end: Vec2 } {
  const w = Math.max(1e-3, bounds.width);
  const h = Math.max(1e-3, bounds.height);
  return {
    start: { x: bounds.x + g.x1 * w, y: bounds.y + g.y1 * h },
    end: { x: bounds.x + g.x2 * w, y: bounds.y + g.y2 * h }
  };
}

/**
 * Map world-space start/end points into normalized object-bbox coordinates.
 * Intentionally allows values well outside [0, 1] so a single continuous gradient
 * can span smoothly across grouped objects or multi-selections without clamping.
 */
export function worldPointsToGradient(
  start: Vec2,
  end: Vec2,
  bounds: Rect
): { x1: number; y1: number; x2: number; y2: number } {
  const w = Math.max(1e-3, bounds.width);
  const h = Math.max(1e-3, bounds.height);
  const roundCoord = (v: number) => {
    if (!Number.isFinite(v)) return 0;
    const bounded = Math.max(-500, Math.min(500, v));
    return Math.round(bounded * 10000) / 10000;
  };
  return {
    x1: roundCoord((start.x - bounds.x) / w),
    y1: roundCoord((start.y - bounds.y) / h),
    x2: roundCoord((end.x - bounds.x) / w),
    y2: roundCoord((end.y - bounds.y) / h)
  };
}

/** Compute the combined world bounding box of a list of paths. */
export function getCombinedBounds(paths: VectorPath[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of paths) {
    const b = getPathBounds(p);
    if (b.width <= 0 && b.height <= 0 && p.anchors.length === 0) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Apply a single shared world-space gradient line (worldStart -> worldEnd) across
 * every editable path in targetIds by mapping the shared world line into each path's
 * own normalized bounding-box coordinates (allowing values outside [0, 1]).
 */
export function applyWorldGradientToPaths(
  paths: VectorPath[],
  targetIds: Set<string>,
  baseGrad: FillGradient,
  worldStart: Vec2,
  worldEnd: Vec2
): VectorPath[] {
  const sortedStops = sortGradientStops(baseGrad.stops);
  return paths.map((p) => {
    if (!targetIds.has(p.id) || p.locked || p.kind === "text") return p;
    const bounds = getPathBounds(p);
    const coords = worldPointsToGradient(worldStart, worldEnd, bounds);
    return {
      ...p,
      fillGradient: {
        type: baseGrad.type,
        stops: sortedStops.map((s) => ({ ...s })),
        ...coords
      },
      mesh: undefined
    };
  });
}

/**
 * Inspect the current selection to determine the unified on-canvas gradient bar.
 * When multiple selected/grouped paths have gradients, returns the primary path's
 * world-space start/end line along with all editable target path IDs so dragging
 * endpoints or editing stops updates the entire group/selection in lockstep.
 */
export function getSelectionGradientBar(
  paths: VectorPath[],
  selectedIds: Set<string>
): {
  primary: VectorPath;
  gradient: FillGradient;
  targetIds: Set<string>;
  start: Vec2;
  end: Vec2;
  sharedAcrossGroup: boolean;
} | null {
  const gradPaths = paths.filter(
    (p) =>
      selectedIds.has(p.id) &&
      !p.locked &&
      p.kind !== "text" &&
      p.fillGradient &&
      p.fillGradient.stops.length >= 2
  );
  if (gradPaths.length === 0) return null;
  const primary = gradPaths[0];
  const gradient = primary.fillGradient!;
  const primaryPts = gradientPointsToWorld(gradient, getPathBounds(primary));
  let sharedAcrossGroup = gradPaths.length > 1;
  if (gradPaths.length > 1) {
    const tol = 2.0;
    for (let i = 1; i < gradPaths.length; i++) {
      const pts = gradientPointsToWorld(gradPaths[i].fillGradient!, getPathBounds(gradPaths[i]));
      if (
        Math.hypot(pts.start.x - primaryPts.start.x, pts.start.y - primaryPts.start.y) > tol ||
        Math.hypot(pts.end.x - primaryPts.end.x, pts.end.y - primaryPts.end.y) > tol
      ) {
        sharedAcrossGroup = false;
        break;
      }
    }
  }
  return {
    primary,
    gradient,
    targetIds: new Set(gradPaths.map((p) => p.id)),
    start: primaryPts.start,
    end: primaryPts.end,
    sharedAcrossGroup
  };
}

/** Sample interpolated stop color at offset t in [0, 1] for adding a new stop cleanly. */
export function sampleGradientColor(stops: GradientStop[], t: number): { color: string; opacity: number } {
  const sorted = sortGradientStops(stops);
  if (sorted.length === 0) return { color: "#2ef2d6", opacity: 1 };
  const clamped = clamp01(t);
  if (clamped <= sorted[0].offset) {
    return { color: sorted[0].color, opacity: sorted[0].opacity };
  }
  const last = sorted[sorted.length - 1];
  if (clamped >= last.offset) {
    return { color: last.color, opacity: last.opacity };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (clamped >= a.offset && clamped <= b.offset) {
      const span = b.offset - a.offset;
      const frac = span > 1e-6 ? (clamped - a.offset) / span : 0;
      const parse = (h: string): [number, number, number] => {
        const c = h.replace(/^#/, "");
        if (c.length === 3) {
          return [
            parseInt(c[0] + c[0], 16) || 0,
            parseInt(c[1] + c[1], 16) || 0,
            parseInt(c[2] + c[2], 16) || 0
          ];
        }
        return [
          parseInt(c.slice(0, 2), 16) || 0,
          parseInt(c.slice(2, 4), 16) || 0,
          parseInt(c.slice(4, 6), 16) || 0
        ];
      };
      const [r1, g1, b1] = parse(a.color);
      const [r2, g2, b2] = parse(b.color);
      const r = Math.round(r1 + (r2 - r1) * frac);
      const g = Math.round(g1 + (g2 - g1) * frac);
      const bl = Math.round(b1 + (b2 - b1) * frac);
      const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
      return {
        color: `#${toHex(r)}${toHex(g)}${toHex(bl)}`,
        opacity: Math.round((a.opacity + (b.opacity - a.opacity) * frac) * 100) / 100
      };
    }
  }
  return { color: last.color, opacity: last.opacity };
}

/** Round an offset to 3 decimals (0.1% precision) and clamp to [0, 1]. */
export function roundStopOffset(v: number): number {
  return Math.round(clamp01(v) * 1000) / 1000;
}

export interface GradientStopEditResult {
  gradient: FillGradient;
  stop: GradientStop;
}

/**
 * Insert a new color stop at offset t, with color & opacity interpolated from
 * the neighboring stops (so the gradient looks unchanged until recolored).
 */
export function insertGradientStopAt(g: FillGradient, t: number): GradientStopEditResult {
  const offset = roundStopOffset(t);
  const sampled = sampleGradientColor(g.stops, offset);
  const stop: GradientStop = {
    id: uid("stop"),
    offset,
    color: sampled.color,
    opacity: sampled.opacity
  };
  return {
    gradient: { ...g, stops: sortGradientStops([...g.stops, stop]) },
    stop
  };
}

/**
 * Find the midpoint of the widest open gap between consecutive sorted stops.
 * [0, 1] -> 0.5; [0, 0.5, 1] -> 0.25 (leftmost widest gap wins ties).
 * Also considers gaps from 0 to the first stop and from the last stop to 1.
 */
export function widestGradientGapMidpoint(stops: GradientStop[]): number {
  const sorted = sortGradientStops(stops);
  if (sorted.length === 0) return 0.5;
  const points = [0, ...sorted.map((s) => s.offset), 1];
  let bestStart = 0;
  let bestGap = -1;
  for (let i = 0; i < points.length - 1; i++) {
    const gap = points[i + 1] - points[i];
    if (gap > bestGap + 1e-6) {
      bestGap = gap;
      bestStart = points[i];
    }
  }
  if (bestGap <= 1e-6) return 0.5;
  return roundStopOffset(bestStart + bestGap / 2);
}

/** Insert a new stop in the widest open gap between existing stops. */
export function addGradientStopInWidestGap(g: FillGradient): GradientStopEditResult {
  return insertGradientStopAt(g, widestGradientGapMidpoint(g.stops));
}

/** Move a stop to a new offset (clamped 0..1), keeping stops sorted. */
export function moveGradientStop(g: FillGradient, stopId: string, offset: number): FillGradient {
  const next = roundStopOffset(offset);
  return {
    ...g,
    stops: sortGradientStops(g.stops.map((s) => (s.id === stopId ? { ...s, offset: next } : s)))
  };
}

/**
 * Remove a stop. A gradient always keeps at least 2 stops, so removal is a
 * no-op when only 2 remain or the id is unknown. Returns the next stop to select.
 */
export function removeGradientStop(
  g: FillGradient,
  stopId: string
): { gradient: FillGradient; removed: boolean; nextSelectedId: string | null } {
  const sorted = sortGradientStops(g.stops);
  const idx = sorted.findIndex((s) => s.id === stopId);
  if (idx < 0 || sorted.length <= 2) {
    return { gradient: g, removed: false, nextSelectedId: idx >= 0 ? stopId : sorted[0]?.id ?? null };
  }
  const remaining = sorted.filter((s) => s.id !== stopId);
  const neighbor = remaining[Math.min(idx, remaining.length - 1)] ?? remaining[0];
  return {
    gradient: { ...g, stops: remaining },
    removed: true,
    nextSelectedId: neighbor?.id ?? null
  };
}

/** Recolor one stop. */
export function recolorGradientStop(g: FillGradient, stopId: string, color: string): FillGradient {
  return {
    ...g,
    stops: g.stops.map((s) => (s.id === stopId ? { ...s, color } : s))
  };
}

/** Screen-pixel distance that on-canvas stop pins sit perpendicular to the gradient bar. */
export const GRADIENT_STOP_PIN_OFFSET_PX = 22;

/**
 * Unit perpendicular (screen space) used to offset stop pins off the gradient bar,
 * chosen so pins sit above the bar (or to the left for near-vertical bars).
 */
export function gradientPinNormal(start: Vec2, end: Vec2): Vec2 {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: 0, y: -1 };
  let nx = -dy / len;
  let ny = dx / len;
  if (ny > 1e-6 || (Math.abs(ny) <= 1e-6 && nx > 0)) {
    nx = -nx;
    ny = -ny;
  }
  return { x: nx, y: ny };
}

/** Screen position of the stop pin for a stop offset t along the screen-space bar. */
export function gradientStopPinScreen(start: Vec2, end: Vec2, t: number): Vec2 {
  const n = gradientPinNormal(start, end);
  const k = clamp01(t);
  return {
    x: start.x + (end.x - start.x) * k + n.x * GRADIENT_STOP_PIN_OFFSET_PX,
    y: start.y + (end.y - start.y) * k + n.y * GRADIENT_STOP_PIN_OFFSET_PX
  };
}

/**
 * Project a screen point onto the screen-space gradient bar.
 * t is clamped to [0, 1]; along = unclamped parameter; perp = distance
 * from the infinite line; distToSegment = distance to the clamped segment.
 */
export function projectOntoGradientBar(
  p: Vec2,
  start: Vec2,
  end: Vec2
): { t: number; along: number; perp: number; distToSegment: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) {
    const d = Math.hypot(p.x - start.x, p.y - start.y);
    return { t: 0, along: 0, perp: d, distToSegment: d };
  }
  const along = ((p.x - start.x) * dx + (p.y - start.y) * dy) / len2;
  const t = clamp01(along);
  const perp = Math.abs((p.x - start.x) * dy - (p.y - start.y) * dx) / Math.sqrt(len2);
  const cx = start.x + dx * t;
  const cy = start.y + dy * t;
  return { t, along, perp, distToSegment: Math.hypot(p.x - cx, p.y - cy) };
}
