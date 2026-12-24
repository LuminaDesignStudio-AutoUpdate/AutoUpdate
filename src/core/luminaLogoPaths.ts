import type { AnchorPoint, HandleMode, Rect, VectorPath } from "../types/document";
import { getPathBounds, transformPath, uid } from "./math";
import { LUMINA_LOGO_PATHS, type PackedAnchor } from "./luminaLogoData";

/** Default starter logo sizing: at most this fraction of the artboard width / height. */
export const STARTER_LOGO_MAX_WIDTH_FRACTION = 0.65;
export const STARTER_LOGO_MAX_HEIGHT_FRACTION = 0.55;

const MODE_MAP: Record<PackedAnchor[4], HandleMode> = { c: "corner", s: "smooth", y: "symmetric" };

function unpackAnchor(a: PackedAnchor): AnchorPoint {
  return {
    id: uid("pt"),
    x: a[0],
    y: a[1],
    inHandle: a[2] ? { x: a[2][0], y: a[2][1] } : null,
    outHandle: a[3] ? { x: a[3][0], y: a[3][1] } : null,
    mode: MODE_MAP[a[4]]
  };
}

/** Fresh, unscaled copies of Kory's LUMINA DESIGN STUDIO logo paths (in the logo file's own coordinates). */
function unpackLogoPaths(): VectorPath[] {
  let swooshIndex = 0;
  return LUMINA_LOGO_PATHS.map((p) => {
    const glyph = /^Glyph\s+"?(.*?)"?$/.exec(p.name.trim());
    const cleanName = p.fillGradient
      ? "LUMINA Wordmark"
      : glyph
        ? `DESIGN STUDIO ${glyph[1]}`.trim()
        : p.name.trim().toLowerCase().startsWith("lumina swoosh")
          ? `LUMINA Swoosh ${++swooshIndex}`
          : p.name;
    return {
      id: uid("path"),
      name: cleanName,
      kind: p.kind,
      closed: p.closed,
      style: { ...p.style },
      visible: p.visible,
      locked: p.locked,
      ...(p.fillGradient
        ? {
            fillGradient: {
              type: p.fillGradient.type,
              stops: p.fillGradient.stops.map((s) => ({ id: uid("stop"), ...s })),
              x1: p.fillGradient.x1,
              y1: p.fillGradient.y1,
              x2: p.fillGradient.x2,
              y2: p.fillGradient.y2
            }
          }
        : {}),
      anchors: p.anchors.map(unpackAnchor),
      ...(p.subpaths ? { subpaths: p.subpaths.map((sp) => sp.map(unpackAnchor)) } : {})
    };
  });
}

/** Union bounds of several paths (curve-accurate). */
export function unionPathBounds(paths: VectorPath[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of paths) {
    const b = getPathBounds(p);
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Builds the editable vector paths of Kory's LUMINA DESIGN STUDIO logo, proportionally scaled to fit
 * inside the artboard (max 65% of its width and 55% of its height) and centered dead-center.
 * All 7 paths share one fresh group id, so a single click selects the whole logo and one
 * Delete clears the artboard (Ctrl+Shift+G ungroups).
 *
 * Gradient coordinates are normalized to each path's own bounding box, so the cyan→purple
 * gradient scales automatically with the geometry at every artboard size.
 */
export function createLuminaLogoStarterPaths(artboardWidth: number, artboardHeight: number): VectorPath[] {
  const base = unpackLogoPaths();
  const b = unionPathBounds(base);
  const maxW = Math.max(1, artboardWidth * STARTER_LOGO_MAX_WIDTH_FRACTION);
  const maxH = Math.max(1, artboardHeight * STARTER_LOGO_MAX_HEIGHT_FRACTION);
  const scale = Math.min(maxW / Math.max(b.width, 1e-9), maxH / Math.max(b.height, 1e-9));
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const tx = artboardWidth / 2;
  const ty = artboardHeight / 2;
  const groupId = uid("grp");
  return base.map((p) => {
    const scaled = transformPath(p, (pt) => ({
      x: tx + (pt.x - cx) * scale,
      y: ty + (pt.y - cy) * scale
    }));
    return {
      ...scaled,
      style: { ...scaled.style, strokeWidth: scaled.style.strokeWidth * scale },
      groupIds: [groupId]
    };
  });
}
