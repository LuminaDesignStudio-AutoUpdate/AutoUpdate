import polygonClipping, { type MultiPolygon, type Ring } from "polygon-clipping";
import type { AnchorPoint, ShapeStyle, VectorPath } from "../types/document";
import { uid } from "./math";
import {
  computeShapeBuilderRegions,
  extractSourceSegments,
  pathToMultiPolygon,
  reconstructPolygonToPath,
  ringArea,
  ringToCurvePreservingAnchors,
  type SourceCubicSegment
} from "./shapeBuilder";

export type PathfinderOp =
  | "unite"
  | "subtract"
  | "intersect"
  | "exclude"
  | "divide"
  | "trim"
  | "merge"
  | "crop"
  | "outline"
  | "minusBack";

export interface PathfinderResult {
  paths: VectorPath[];
  createdIds: string[];
  message: string;
}

function normHex(color: string | null): string {
  return color ? color.trim().toLowerCase() : "";
}

function replaceTargetPaths(
  allPaths: VectorPath[],
  targetIds: Set<string>,
  newPaths: VectorPath[]
): VectorPath[] {
  let insertIdx = allPaths.length;
  const remaining: VectorPath[] = [];
  for (let i = 0; i < allPaths.length; i++) {
    if (targetIds.has(allPaths[i].id)) {
      insertIdx = remaining.length;
    } else {
      remaining.push(allPaths[i]);
    }
  }
  return [...remaining.slice(0, insertIdx), ...newPaths, ...remaining.slice(insertIdx)];
}

/**
 * Split a ring's curve-preserving anchors into individual open 2-anchor segments for Pathfinder Outline,
 * deduplicating shared boundary segments between adjacent cells.
 */
function extractOutlineSegments(
  rings: { ring: Ring; style: ShapeStyle }[],
  sourceSegs: SourceCubicSegment[]
): VectorPath[] {
  const seen = new Set<string>();
  const out: VectorPath[] = [];

  const q = (v: number) => Math.round(v * 2) / 2;
  const segKey = (a: AnchorPoint, b: AnchorPoint): string => {
    const k1 = `${q(a.x)},${q(a.y)}`;
    const k2 = `${q(b.x)},${q(b.y)}`;
    return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
  };

  for (const { ring, style } of rings) {
    const anchors = ringToCurvePreservingAnchors(ring, sourceSegs);
    const n = anchors.length;
    if (n < 2) continue;
    const strokeColor = style.stroke ?? style.fill ?? "#0f172a";
    const strokeWidth = Math.max(1, style.strokeWidth || 1.5);
    for (let i = 0; i < n; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % n];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.5) continue;
      const key = segKey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);

      const segAnchors: AnchorPoint[] = [
        {
          id: uid("a"),
          x: a.x,
          y: a.y,
          inHandle: null,
          outHandle: a.outHandle ? { ...a.outHandle } : null,
          mode: "corner"
        },
        {
          id: uid("a"),
          x: b.x,
          y: b.y,
          inHandle: b.inHandle ? { ...b.inHandle } : null,
          outHandle: null,
          mode: "corner"
        }
      ];
      out.push({
        id: uid("pf"),
        name: "Outline Segment",
        kind: "path",
        anchors: segAnchors,
        closed: false,
        style: {
          fill: null,
          stroke: strokeColor,
          strokeWidth,
          strokeCap: "round",
          strokeJoin: "round",
          opacity: style.opacity
        },
        visible: true,
        locked: false
      });
    }
  }
  return out;
}

/**
 * Execute any of the 10 Pathfinder operations on the selected closed VectorPaths.
 * Preserves smooth cubic Bezier curves via de Casteljau reconstruction.
 */
export function applyPathfinderOperation(
  allPaths: VectorPath[],
  selectedIds: Set<string>,
  op: PathfinderOp
): PathfinderResult {
  // Preserve bottom-to-top document draw order
  const targets = allPaths.filter(
    (p) =>
      selectedIds.has(p.id) &&
      p.visible &&
      !p.locked &&
      p.closed &&
      p.kind !== "text" &&
      p.anchors.length >= 3
  );

  if (targets.length < 2) {
    return {
      paths: allPaths,
      createdIds: [],
      message: "Select at least 2 closed shapes for Pathfinder"
    };
  }

  const targetIds = new Set(targets.map((p) => p.id));
  const sourceSegs = extractSourceSegments(targets);
  const mps: MultiPolygon[] = targets.map((p) => pathToMultiPolygon(p));
  const frontStyle = targets[targets.length - 1].style;
  const backStyle = targets[0].style;

  const newPaths: VectorPath[] = [];
  const createdIds: string[] = [];

  const emitMultiPolygon = (mp: MultiPolygon, style: ShapeStyle, label: string, groupId?: string) => {
    for (const poly of mp) {
      if (poly.length === 0 || ringArea(poly[0]) < 1.5) continue;
      const vp = reconstructPolygonToPath(poly, style, label, sourceSegs);
      if (groupId) vp.groupIds = [groupId];
      newPaths.push(vp);
      createdIds.push(vp.id);
    }
  };

  if (op === "unite") {
    const res = polygonClipping.union(mps[0], ...mps.slice(1));
    emitMultiPolygon(res, frontStyle, "United Shape");
  } else if (op === "subtract") {
    // Minus Front: back-most shape minus all front shapes
    const res = polygonClipping.difference(mps[0], ...mps.slice(1));
    emitMultiPolygon(res, backStyle, "Minus Front");
  } else if (op === "minusBack") {
    // Minus Back: front-most shape minus all back shapes
    const front = mps[mps.length - 1];
    const backs = mps.slice(0, -1);
    const res = polygonClipping.difference(front, ...backs);
    emitMultiPolygon(res, frontStyle, "Minus Back");
  } else if (op === "intersect") {
    const res = polygonClipping.intersection(mps[0], ...mps.slice(1));
    emitMultiPolygon(res, frontStyle, "Intersection");
  } else if (op === "exclude") {
    const res = polygonClipping.xor(mps[0], ...mps.slice(1));
    emitMultiPolygon(res, frontStyle, "Excluded Shape");
  } else if (op === "divide") {
    const regions = computeShapeBuilderRegions(targets);
    const groupId = regions.length > 1 ? uid("grp") : undefined;
    for (const r of regions) {
      const vp = reconstructPolygonToPath(r.polygon, r.style, "Divided Region", sourceSegs);
      if (groupId) vp.groupIds = [groupId];
      newPaths.push(vp);
      createdIds.push(vp.id);
    }
  } else if (op === "trim") {
    // Back-to-front: each path i has all overlapping front paths (j > i) subtracted from it
    const groupId = uid("grp");
    for (let i = 0; i < targets.length; i++) {
      let mp = mps[i];
      if (mp.length === 0) continue;
      if (i < targets.length - 1) {
        const cutters = mps.slice(i + 1).filter((m) => m.length > 0);
        if (cutters.length > 0) {
          mp = polygonClipping.difference(mp, ...cutters);
        }
      }
      emitMultiPolygon(mp, targets[i].style, `${targets[i].name} (Trimmed)`, groupId);
    }
  } else if (op === "merge") {
    // Trim overlapping hidden areas, then unite all resulting pieces that share the exact same fill color
    const trimmed: { mp: MultiPolygon; style: ShapeStyle; fillKey: string }[] = [];
    for (let i = 0; i < targets.length; i++) {
      let mp = mps[i];
      if (mp.length === 0) continue;
      if (i < targets.length - 1) {
        const cutters = mps.slice(i + 1).filter((m) => m.length > 0);
        if (cutters.length > 0) {
          mp = polygonClipping.difference(mp, ...cutters);
        }
      }
      if (mp.length > 0) {
        trimmed.push({ mp, style: targets[i].style, fillKey: normHex(targets[i].style.fill) });
      }
    }

    // Group by fillKey (preserving order of first appearance)
    const buckets = new Map<string, { mps: MultiPolygon[]; style: ShapeStyle }>();
    for (const item of trimmed) {
      const existing = buckets.get(item.fillKey);
      if (existing) {
        existing.mps.push(item.mp);
      } else {
        buckets.set(item.fillKey, { mps: [item.mp], style: item.style });
      }
    }

    const groupId = buckets.size > 1 ? uid("grp") : undefined;
    for (const bucket of buckets.values()) {
      const merged =
        bucket.mps.length === 1
          ? bucket.mps[0]
          : polygonClipping.union(bucket.mps[0], ...bucket.mps.slice(1));
      emitMultiPolygon(merged, bucket.style, "Merged Shape", groupId);
    }
  } else if (op === "crop") {
    // Topmost shape acts as clipping mask for all lower shapes; topmost shape is removed
    const mask = mps[mps.length - 1];
    const groupId = targets.length > 2 ? uid("grp") : undefined;
    if (mask.length > 0) {
      for (let i = 0; i < targets.length - 1; i++) {
        if (mps[i].length === 0) continue;
        const clipped = polygonClipping.intersection(mps[i], mask);
        emitMultiPolygon(clipped, targets[i].style, `${targets[i].name} (Cropped)`, groupId);
      }
    }
  } else if (op === "outline") {
    const regions = computeShapeBuilderRegions(targets);
    const rings: { ring: Ring; style: ShapeStyle }[] = [];
    for (const r of regions) {
      for (const ring of r.polygon) {
        rings.push({ ring, style: r.style });
      }
    }
    const outlinePaths = extractOutlineSegments(rings, sourceSegs);
    const groupId = outlinePaths.length > 1 ? uid("grp") : undefined;
    for (const seg of outlinePaths) {
      if (groupId) seg.groupIds = [groupId];
      newPaths.push(seg);
      createdIds.push(seg.id);
    }
  }

  const labelMap: Record<PathfinderOp, string> = {
    unite: "Unite",
    subtract: "Minus Front",
    intersect: "Intersect",
    exclude: "Exclude",
    divide: "Divide",
    trim: "Trim",
    merge: "Merge",
    crop: "Crop",
    outline: "Outline",
    minusBack: "Minus Back"
  };

  if (newPaths.length === 0) {
    return {
      paths: allPaths,
      createdIds: [],
      message: `Pathfinder ${labelMap[op]} produced no geometry`
    };
  }

  return {
    paths: replaceTargetPaths(allPaths, targetIds, newPaths),
    createdIds,
    message: `Pathfinder ${labelMap[op]} → ${newPaths.length} path${newPaths.length === 1 ? "" : "s"}`
  };
}
