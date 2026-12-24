import type { AnchorPoint, DraftlineDocument, FillGradient, VectorPath } from "../types/document";
import { gradientPointsToWorld, sortGradientStops } from "./gradient";
import { getPathBounds } from "./math";
import { getNotebookAffine, getNotebookCompositeDataUrl } from "./bitmapEngine";
import { meshToPngDataUri } from "./mesh";
import { getFontCssFamily, getTextPixelSize, measureTextLocalBox } from "./textOutlines";
import { formatSvgLength, normalizeUnit } from "./units";

function fmt(n: number): string {
  const rounded = Math.round(n * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function contourToSvgD(anchors: AnchorPoint[], closed: boolean): string {
  if (anchors.length === 0) return "";
  if (anchors.length === 1) {
    return `M ${fmt(anchors[0].x)} ${fmt(anchors[0].y)}`;
  }

  const cmds: string[] = [`M ${fmt(anchors[0].x)} ${fmt(anchors[0].y)}`];
  const segCount = closed ? anchors.length : anchors.length - 1;

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    if (a.outHandle === null && b.inHandle === null) {
      cmds.push(`L ${fmt(b.x)} ${fmt(b.y)}`);
    } else {
      const c1 = a.outHandle ?? { x: a.x, y: a.y };
      const c2 = b.inHandle ?? { x: b.x, y: b.y };
      cmds.push(
        `C ${fmt(c1.x)} ${fmt(c1.y)} ${fmt(c2.x)} ${fmt(c2.y)} ${fmt(b.x)} ${fmt(b.y)}`
      );
    }
  }

  if (closed) {
    cmds.push("Z");
  }
  return cmds.join(" ");
}

/** Build an SVG path `d` attribute string from a VectorPath's cubic Bezier anchors + optional subpaths. */
export function pathToSvgD(path: VectorPath): string {
  const parts: string[] = [];
  const main = contourToSvgD(path.anchors, path.closed);
  if (main) parts.push(main);
  if (path.subpaths) {
    for (const sp of path.subpaths) {
      const sub = contourToSvgD(sp, true);
      if (sub) parts.push(sub);
    }
  }
  return parts.join(" ");
}

function emitGradientDef(path: VectorPath, grad: FillGradient, defs: string[]): string {
  const gradId = `grad-${escapeXml(path.id)}`;
  const stops = sortGradientStops(grad.stops);
  const stopLines = stops.map((s) => {
    const op = s.opacity < 0.999 ? ` stop-opacity="${fmt(s.opacity)}"` : "";
    return `      <stop offset="${fmt(s.offset * 100)}%" stop-color="${escapeXml(s.color)}"${op} />`;
  });

  const bounds = getPathBounds(path);
  const { start, end } = gradientPointsToWorld(grad, bounds);

  if (grad.type === "radial") {
    const r = Math.max(0.5, Math.hypot(end.x - start.x, end.y - start.y));
    defs.push(
      `    <radialGradient id="${gradId}" gradientUnits="userSpaceOnUse" cx="${fmt(start.x)}" cy="${fmt(start.y)}" r="${fmt(r)}" fx="${fmt(start.x)}" fy="${fmt(start.y)}">`,
      ...stopLines,
      `    </radialGradient>`
    );
  } else {
    defs.push(
      `    <linearGradient id="${gradId}" gradientUnits="userSpaceOnUse" x1="${fmt(start.x)}" y1="${fmt(start.y)}" x2="${fmt(end.x)}" y2="${fmt(end.y)}">`,
      ...stopLines,
      `    </linearGradient>`
    );
  }
  return gradId;
}

function renderSinglePathSvg(path: VectorPath, defs: string[], indent: string, doc?: DraftlineDocument): string[] {
  const out: string[] = [];
  if (!path.visible || path.anchors.length === 0) return out;

  // Phase 2 Bitmap Notebook embedded raster composite
  if (path.kind === "bitmap-notebook") {
    const nb = path.bitmapNotebookId ? doc?.bitmapNotebooks?.[path.bitmapNotebookId] : undefined;
    if (!nb) return out;
    const dataUrl = getNotebookCompositeDataUrl(nb);
    if (!dataUrl) return out;
    const { origin, u, v } = getNotebookAffine(path);
    const isAxisAligned =
      Math.abs(u.y) < 1e-3 && Math.abs(v.x) < 1e-3 && u.x > 0 && v.y > 0;
    const opAttr = path.style.opacity < 1 ? ` opacity="${fmt(path.style.opacity)}"` : "";
    if (isAxisAligned) {
      out.push(
        `${indent}<image id="${escapeXml(path.id)}" data-name="${escapeXml(path.name)}" href="${dataUrl}" x="${fmt(origin.x)}" y="${fmt(origin.y)}" width="${fmt(u.x)}" height="${fmt(v.y)}" preserveAspectRatio="none"${opAttr} />`
      );
    } else {
      const a = u.x / Math.max(1, nb.pixelWidth);
      const b = u.y / Math.max(1, nb.pixelWidth);
      const c = v.x / Math.max(1, nb.pixelHeight);
      const d = v.y / Math.max(1, nb.pixelHeight);
      out.push(
        `${indent}<image id="${escapeXml(path.id)}" data-name="${escapeXml(path.name)}" href="${dataUrl}" x="0" y="0" width="${nb.pixelWidth}" height="${nb.pixelHeight}" preserveAspectRatio="none" transform="matrix(${fmt(a)} ${fmt(b)} ${fmt(c)} ${fmt(d)} ${fmt(origin.x)} ${fmt(origin.y)})"${opAttr} />`
      );
    }
    return out;
  }

  // Text elements (straight or Type on Path)
  if (path.kind === "text" && path.text) {
    const t = path.text;
    const fontPx = getTextPixelSize(t);
    const { ascent, lineHeight } = measureTextLocalBox(t);
    const fill = path.style.fill ? escapeXml(path.style.fill) : "none";
    const stroke = path.style.stroke ? escapeXml(path.style.stroke) : "none";
    const letterSpacingPx = ((t.tracking + t.kerning) / 1000) * fontPx;

    if (t.textOnPath && t.textOnPath.anchors.length >= 2) {
      const top = t.textOnPath;
      const guideAnchors = top.flipPath
        ? [...top.anchors].reverse().map((a) => ({
            ...a,
            inHandle: a.outHandle,
            outHandle: a.inHandle
          }))
        : top.anchors;
      const guideId = `textpath-${escapeXml(path.id)}`;
      const guideD = contourToSvgD(guideAnchors, top.closed);
      defs.push(`    <path id="${guideId}" d="${guideD}" />`);

      const tpAttrs: string[] = [
        `id="${escapeXml(path.id)}"`,
        `data-name="${escapeXml(path.name)}"`,
        `font-family="${escapeXml(getFontCssFamily(t.fontFamily))}"`,
        `font-size="${fmt(fontPx)}"`,
        `font-weight="${t.fontWeight}"`,
        `font-style="${t.fontStyle}"`,
        `fill="${fill}"`,
        `stroke="${stroke}"`
      ];
      if (Math.abs(letterSpacingPx) > 1e-3) {
        tpAttrs.push(`letter-spacing="${fmt(letterSpacingPx)}"`);
      }
      if (path.style.stroke) {
        tpAttrs.push(`stroke-width="${fmt(path.style.strokeWidth)}"`);
      }
      if (path.style.opacity < 1) {
        tpAttrs.push(`opacity="${fmt(path.style.opacity)}"`);
      }
      const flatText = (t.content || "").replace(/\r?\n/g, " ");
      const offsetAttr = top.pathOffset ? ` startOffset="${fmt(top.pathOffset)}%"` : "";
      out.push(
        `${indent}<text ${tpAttrs.join(" ")}><textPath href="#${guideId}"${offsetAttr}>${escapeXml(flatText)}</textPath></text>`
      );
      return out;
    }

    const deg = (t.rotation * 180) / Math.PI;
    const transforms: string[] = [`translate(${fmt(t.x)} ${fmt(t.y)})`];
    if (Math.abs(deg) > 1e-3) transforms.push(`rotate(${fmt(deg)})`);
    if (Math.abs(t.scaleX - 1) > 1e-3 || Math.abs(t.scaleY - 1) > 1e-3) {
      transforms.push(`scale(${fmt(t.scaleX)} ${fmt(t.scaleY)})`);
    }

    const attrs: string[] = [
      `id="${escapeXml(path.id)}"`,
      `data-name="${escapeXml(path.name)}"`,
      `transform="${transforms.join(" ")}"`,
      `font-family="${escapeXml(getFontCssFamily(t.fontFamily))}"`,
      `font-size="${fmt(fontPx)}"`,
      `font-weight="${t.fontWeight}"`,
      `font-style="${t.fontStyle}"`,
      `fill="${fill}"`,
      `stroke="${stroke}"`
    ];
    if (Math.abs(letterSpacingPx) > 1e-3) {
      attrs.push(`letter-spacing="${fmt(letterSpacingPx)}"`);
    }
    if (path.style.stroke) {
      attrs.push(`stroke-width="${fmt(path.style.strokeWidth)}"`);
    }
    if (path.style.opacity < 1) {
      attrs.push(`opacity="${fmt(path.style.opacity)}"`);
    }

    const lines = (t.content || "").split("\n");
    if (lines.length <= 1) {
      out.push(`${indent}<text ${attrs.join(" ")} x="0" y="${fmt(ascent)}">${escapeXml(lines[0] ?? "")}</text>`);
    } else {
      const tspans = lines
        .map((ln, idx) => `<tspan x="0" y="${fmt(ascent + idx * lineHeight)}">${escapeXml(ln)}</tspan>`)
        .join("");
      out.push(`${indent}<text ${attrs.join(" ")}>${tspans}</text>`);
    }
    return out;
  }

  const d = pathToSvgD(path);
  let fill = path.style.fill ? escapeXml(path.style.fill) : "none";
  const stroke = path.style.stroke ? escapeXml(path.style.stroke) : "none";
  const hasSubpaths = Boolean(path.subpaths && path.subpaths.length > 0);

  // Gradient Mesh export via clipPath + embedded PNG data URI
  if (path.mesh) {
    const b = getPathBounds(path);
    const meshPng = meshToPngDataUri(path.mesh, b);
    if (meshPng) {
      const clipId = `clip-${escapeXml(path.id)}`;
      defs.push(
        `    <clipPath id="${clipId}"><path d="${d}"${hasSubpaths ? ' clip-rule="evenodd"' : ""} /></clipPath>`
      );
      const opAttr = path.style.opacity < 1 ? ` opacity="${fmt(path.style.opacity)}"` : "";
      out.push(
        `${indent}<image id="${escapeXml(path.id)}-mesh" href="${meshPng.dataUri}" x="${fmt(meshPng.bounds.x)}" y="${fmt(meshPng.bounds.y)}" width="${fmt(meshPng.bounds.width)}" height="${fmt(meshPng.bounds.height)}" preserveAspectRatio="none" clip-path="url(#${clipId})"${opAttr} />`
      );
      if (path.style.stroke) {
        out.push(
          `${indent}<path id="${escapeXml(path.id)}" data-name="${escapeXml(path.name)}" d="${d}" fill="none" stroke="${stroke}" stroke-width="${fmt(path.style.strokeWidth)}" stroke-linecap="${path.style.strokeCap}" stroke-linejoin="${path.style.strokeJoin}"${opAttr} />`
        );
      }
      return out;
    }
  }

  // Linear / Radial Gradient fill
  if (path.fillGradient && path.fillGradient.stops.length >= 2) {
    const gradId = emitGradientDef(path, path.fillGradient, defs);
    fill = `url(#${gradId})`;
  }

  const attrs: string[] = [
    `id="${escapeXml(path.id)}"`,
    `data-name="${escapeXml(path.name)}"`,
    `d="${d}"`,
    `fill="${fill}"`,
    `stroke="${stroke}"`
  ];

  if (hasSubpaths) {
    attrs.push(`fill-rule="evenodd"`);
  }

  if (path.style.stroke) {
    attrs.push(`stroke-width="${fmt(path.style.strokeWidth)}"`);
    attrs.push(`stroke-linecap="${path.style.strokeCap}"`);
    attrs.push(`stroke-linejoin="${path.style.strokeJoin}"`);
  }

  if (path.style.opacity < 1) {
    attrs.push(`opacity="${fmt(path.style.opacity)}"`);
  }

  out.push(`${indent}<path ${attrs.join(" ")} />`);
  return out;
}

/**
 * Export a DraftlineDocument to clean, standards-compliant SVG 1.1 with real
 * physical width/height ("in" or "mm") matching the document's active unit and
 * a 96-px/in viewBox so Illustrator, Inkscape, and RIP/cutters open at 1:1 scale.
 */
export function exportDocumentToSvg(doc: DraftlineDocument): string {
  const { artboard, paths } = doc;
  const unit = normalizeUnit(artboard.unit);
  const wPx = fmt(artboard.width);
  const hPx = fmt(artboard.height);
  const wPhys = formatSvgLength(artboard.width, unit);
  const hPhys = formatSvgLength(artboard.height, unit);

  const defs: string[] = [];
  const body: string[] = [];

  if (artboard.background && artboard.background !== "transparent") {
    body.push(
      `  <rect id="artboard-bg" x="0" y="0" width="${wPx}" height="${hPx}" fill="${escapeXml(artboard.background)}" />`
    );
  }

  const renderedClipGroups = new Set<string>();

  for (const path of paths) {
    if (!path.visible || path.anchors.length === 0) continue;

    if (path.clipGroupId) {
      const cid = path.clipGroupId;
      if (renderedClipGroups.has(cid)) continue;
      renderedClipGroups.add(cid);

      const mask = paths.find(
        (p) => p.clipGroupId === cid && p.isClipMask && p.visible && p.anchors.length >= 2
      );
      const children = paths.filter(
        (p) => p.clipGroupId === cid && !p.isClipMask && p.visible && p.anchors.length > 0
      );

      if (mask) {
        const clipId = `clipmask-${escapeXml(cid)}`;
        const maskD = pathToSvgD(mask);
        const maskHasSub = Boolean(mask.subpaths && mask.subpaths.length > 0);
        defs.push(
          `    <clipPath id="${clipId}"><path d="${maskD}"${maskHasSub ? ' clip-rule="evenodd"' : ""} /></clipPath>`
        );
        body.push(`  <g id="clipgroup-${escapeXml(cid)}" clip-path="url(#${clipId})">`);
        for (const child of children) {
          body.push(...renderSinglePathSvg(child, defs, "    ", doc));
        }
        body.push(`  </g>`);
      } else {
        for (const child of children) {
          body.push(...renderSinglePathSvg(child, defs, "  ", doc));
        }
      }
      continue;
    }

    body.push(...renderSinglePathSvg(path, defs, "  ", doc));
  }

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${wPhys}" height="${hPhys}" viewBox="0 0 ${wPx} ${hPx}">`,
    `  <title>${escapeXml(doc.name)}</title>`
  ];
  if (defs.length > 0) {
    lines.push("  <defs>");
    lines.push(...defs);
    lines.push("  </defs>");
  }
  lines.push(...body);
  lines.push("</svg>");
  return lines.join("\n") + "\n";
}

export function serializeProjectJson(doc: DraftlineDocument): string {
  return JSON.stringify(doc, null, 2);
}

export function deserializeProjectJson(raw: string): DraftlineDocument {
  const parsed = JSON.parse(raw) as Partial<DraftlineDocument>;
  if (
    !parsed ||
    parsed.version !== 1 ||
    !parsed.artboard ||
    typeof parsed.artboard.width !== "number" ||
    typeof parsed.artboard.height !== "number" ||
    !Array.isArray(parsed.paths)
  ) {
    throw new Error("Invalid LUMINA project file (.lumina.json).");
  }
  return {
    ...(parsed as DraftlineDocument),
    artboard: {
      ...parsed.artboard,
      unit: normalizeUnit((parsed.artboard as { unit?: unknown }).unit)
    }
  };
}
