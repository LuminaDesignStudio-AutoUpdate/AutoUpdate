import type { AnchorPoint, DraftlineDocument, Vec2 } from "../types/document";
import { PX_PER_INCH, PX_PER_MM } from "./units";

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const r = Math.round(n * 10000) / 10000;
  return Object.is(r, -0) ? "0" : String(r);
}

/** Sanitize a layer name for DXF R12 compatibility. */
function sanitizeLayerName(name: string): string {
  const cleaned = (name || "Layer")
    .replace(/[^A-Za-z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 31);
  return cleaned || "Layer";
}

/** Adaptively flatten a cubic Bezier segment into polyline points within tolerance (px). */
function flattenCubic(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  tolPx: number,
  out: Vec2[],
  depth = 0
): void {
  const dx = p3.x - p0.x;
  const dy = p3.y - p0.y;
  const d2 = Math.abs((p1.x - p3.x) * dy - (p1.y - p3.y) * dx);
  const d3 = Math.abs((p2.x - p3.x) * dy - (p2.y - p3.y) * dx);
  const lenSq = dx * dx + dy * dy;
  const flat = lenSq < 1e-6 ? d2 + d3 < tolPx : (d2 + d3) * (d2 + d3) <= tolPx * tolPx * lenSq;

  if (flat || depth >= 10) {
    out.push(p3);
    return;
  }

  const m01 = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const m12 = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const m23 = { x: (p2.x + p3.x) / 2, y: (p2.y + p3.y) / 2 };
  const m012 = { x: (m01.x + m12.x) / 2, y: (m01.y + m12.y) / 2 };
  const m123 = { x: (m12.x + m23.x) / 2, y: (m12.y + m23.y) / 2 };
  const mid = { x: (m012.x + m123.x) / 2, y: (m012.y + m123.y) / 2 };

  flattenCubic(p0, m01, m012, mid, tolPx, out, depth + 1);
  flattenCubic(mid, m123, m23, p3, tolPx, out, depth + 1);
}

/** Convert an AnchorPoint contour into flattened world-space points. */
function contourToPoints(anchors: AnchorPoint[], closed: boolean, tolPx = 0.25): Vec2[] {
  const n = anchors.length;
  if (n === 0) return [];
  if (n === 1) return [{ x: anchors[0].x, y: anchors[0].y }];

  const pts: Vec2[] = [{ x: anchors[0].x, y: anchors[0].y }];
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % n];
    if (!a.outHandle && !b.inHandle) {
      pts.push({ x: b.x, y: b.y });
    } else {
      const c1 = a.outHandle ?? { x: a.x, y: a.y };
      const c2 = b.inHandle ?? { x: b.x, y: b.y };
      flattenCubic({ x: a.x, y: a.y }, c1, c2, { x: b.x, y: b.y }, tolPx, pts);
    }
  }
  // For closed polylines, avoid repeating the closing point at the end
  if (closed && pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(last.x - first.x, last.y - first.y) < 1e-4) {
      pts.pop();
    }
  }
  return pts;
}

/**
 * Clean-room ASCII DXF (R12 / AC1009) exporter.
 * Outputs artboard vector paths in active physical units (inches or millimeters),
 * with Y flipped upward for CAD, vinyl cutters, and laser cutters.
 */
export function exportDocumentToDXF(doc: DraftlineDocument): string {
  const unit = doc.artboard.unit;
  const pxPerUnit = unit === "mm" ? PX_PER_MM : PX_PER_INCH;
  const insUnits = unit === "mm" ? 4 : 1; // 1 = inches, 4 = mm
  const abH = doc.artboard.height;
  const abW = doc.artboard.width;

  const toDxf = (pt: Vec2): Vec2 => ({
    x: pt.x / pxPerUnit,
    y: (abH - pt.y) / pxPerUnit
  });

  const visiblePaths = doc.paths.filter((p) => p.visible && p.anchors.length >= 2 && p.kind !== "text");
  const layerNames = new Set<string>(["0"]);
  const pathLayers = new Map<string, string>();
  for (const p of visiblePaths) {
    const ln = sanitizeLayerName(p.name);
    layerNames.add(ln);
    pathLayers.set(p.id, ln);
  }

  const lines: string[] = [];
  const push = (...items: (string | number)[]) => {
    for (const item of items) lines.push(String(item));
  };

  // HEADER section
  push(
    0, "SECTION",
    2, "HEADER",
    9, "$ACADVER",
    1, "AC1009",
    9, "$INSUNITS",
    70, insUnits,
    9, "$EXTMIN",
    10, fmt(0),
    20, fmt(0),
    30, fmt(0),
    9, "$EXTMAX",
    10, fmt(abW / pxPerUnit),
    20, fmt(abH / pxPerUnit),
    30, fmt(0),
    0, "ENDSEC"
  );

  // TABLES section (LAYER table)
  push(
    0, "SECTION",
    2, "TABLES",
    0, "TABLE",
    2, "LAYER",
    70, layerNames.size
  );
  for (const ln of layerNames) {
    push(
      0, "LAYER",
      2, ln,
      70, 0,
      62, 7,
      6, "CONTINUOUS"
    );
  }
  push(
    0, "ENDTAB",
    0, "ENDSEC"
  );

  // ENTITIES section
  push(
    0, "SECTION",
    2, "ENTITIES"
  );

  const emitContour = (anchors: AnchorPoint[], closed: boolean, layer: string) => {
    const pts = contourToPoints(anchors, closed, 0.25);
    if (pts.length < 2) return;

    // Simple 2-point straight open segment -> LINE entity
    if (!closed && pts.length === 2) {
      const a = toDxf(pts[0]);
      const b = toDxf(pts[1]);
      push(
        0, "LINE",
        8, layer,
        10, fmt(a.x),
        20, fmt(a.y),
        30, "0",
        11, fmt(b.x),
        21, fmt(b.y),
        31, "0"
      );
      return;
    }

    // POLYLINE + VERTEX + SEQEND
    push(
      0, "POLYLINE",
      8, layer,
      66, 1,
      10, "0",
      20, "0",
      30, "0",
      70, closed ? 1 : 0
    );
    for (const pt of pts) {
      const d = toDxf(pt);
      push(
        0, "VERTEX",
        8, layer,
        10, fmt(d.x),
        20, fmt(d.y),
        30, "0"
      );
    }
    push(
      0, "SEQEND",
      8, layer
    );
  };

  for (const p of visiblePaths) {
    const layer = pathLayers.get(p.id) ?? "0";
    emitContour(p.anchors, p.closed, layer);
    if (p.subpaths) {
      for (const sp of p.subpaths) {
        emitContour(sp, true, layer);
      }
    }
  }

  push(
    0, "ENDSEC",
    0, "EOF"
  );

  return lines.join("\n") + "\n";
}
