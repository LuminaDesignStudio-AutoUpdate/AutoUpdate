import { getNotebookAffine, getNotebookCompositeCanvas } from "./bitmapEngine";
import type {
  AnchorPoint,
  DraftlineDocument,
  FillGradient,
  ShapeStyle,
  StrokeCap,
  StrokeJoin,
  Vec2,
  VectorPath
} from "../types/document";
import { hexToRgb, rgbToHex } from "./color";
import { documentNameFromFileName } from "./filename";
import { gradientPointsToWorld, sortGradientStops } from "./gradient";
import { getPathBounds, uid } from "./math";
import { deserializeProjectJson, serializeProjectJson } from "./serializer";
import { convertTextToOutlines, getTextPixelSize } from "./textOutlines";
import { PX_PER_INCH } from "./units";

const PT_PER_INCH = 72;
const PX_TO_PT = PT_PER_INCH / PX_PER_INCH; // 0.75
const PT_TO_PX = PX_PER_INCH / PT_PER_INCH; // 1.333333...

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: false });

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 10000) / 10000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function hexToPdfRgb(hex: string): [number, number, number] {
  const { r, g, b } = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

function escapePdfString(str: string): string {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[\r\n]/g, " ");
}

function capToPdf(cap: StrokeCap): number {
  if (cap === "round") return 1;
  if (cap === "square") return 2;
  return 0;
}

function joinToPdf(join: StrokeJoin): number {
  if (join === "round") return 1;
  if (join === "bevel") return 2;
  return 0;
}

function pdfCapToStrokeCap(n: number): StrokeCap {
  if (n === 1) return "round";
  if (n === 2) return "square";
  return "butt";
}

function pdfJoinToStrokeJoin(n: number): StrokeJoin {
  if (n === 1) return "round";
  if (n === 2) return "bevel";
  return "miter";
}

interface PdfObjectEntry {
  id: number;
  body: Uint8Array;
}

class PdfBuilder {
  private objects: PdfObjectEntry[] = [];

  allocId(): number {
    const id = this.objects.length + 1;
    this.objects.push({ id, body: new Uint8Array(0) });
    return id;
  }

  setObject(id: number, content: string | Uint8Array): void {
    const body = typeof content === "string" ? encoder.encode(content) : content;
    this.objects[id - 1] = { id, body };
  }

  addObject(content: string | Uint8Array): number {
    const id = this.allocId();
    this.setObject(id, content);
    return id;
  }

  addStreamObject(dictEntries: string, streamData: string | Uint8Array): number {
    const bytes = typeof streamData === "string" ? encoder.encode(streamData) : streamData;
    const prefix = encoder.encode(
      `<< ${dictEntries}${dictEntries ? " " : ""}/Length ${bytes.length} >>\nstream\n`
    );
    const suffix = encoder.encode("\nendstream");
    const full = new Uint8Array(prefix.length + bytes.length + suffix.length);
    full.set(prefix, 0);
    full.set(bytes, prefix.length);
    full.set(suffix, prefix.length + bytes.length);
    return this.addObject(full);
  }

  build(catalogId: number, infoId?: number): Uint8Array {
    const chunks: Uint8Array[] = [];
    let offset = 0;
    const pushBytes = (b: Uint8Array) => {
      chunks.push(b);
      offset += b.length;
    };
    const pushStr = (s: string) => pushBytes(encoder.encode(s));

    // PDF 1.4 header with binary comment line
    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

    const offsets: number[] = new Array(this.objects.length + 1).fill(0);
    for (const obj of this.objects) {
      offsets[obj.id] = offset;
      pushStr(`${obj.id} 0 obj\n`);
      pushBytes(obj.body);
      pushStr("\nendobj\n");
    }

    const xrefOffset = offset;
    pushStr(`xref\n0 ${this.objects.length + 1}\n`);
    pushStr("0000000000 65535 f \n");
    for (let id = 1; id <= this.objects.length; id++) {
      pushStr(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
    }

    const infoPart = infoId ? ` /Info ${infoId} 0 R` : "";
    pushStr(
      `trailer\n<< /Size ${this.objects.length + 1} /Root ${catalogId} 0 R${infoPart} >>\nstartxref\n${xrefOffset}\n%%EOF\n`
    );

    const out = new Uint8Array(offset);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }
}

function buildContourPdfOps(anchors: AnchorPoint[], closed: boolean, pageHeightPt: number): string[] {
  if (anchors.length === 0) return [];
  const tx = (x: number) => fmt(x * PX_TO_PT);
  const ty = (y: number) => fmt(pageHeightPt - y * PX_TO_PT);

  const ops: string[] = [`${tx(anchors[0].x)} ${ty(anchors[0].y)} m`];
  if (anchors.length === 1) return ops;

  const segCount = closed ? anchors.length : anchors.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    if (a.outHandle === null && b.inHandle === null) {
      ops.push(`${tx(b.x)} ${ty(b.y)} l`);
    } else {
      const c1 = a.outHandle ?? { x: a.x, y: a.y };
      const c2 = b.inHandle ?? { x: b.x, y: b.y };
      ops.push(
        `${tx(c1.x)} ${ty(c1.y)} ${tx(c2.x)} ${ty(c2.y)} ${tx(b.x)} ${ty(b.y)} c`
      );
    }
  }
  if (closed) ops.push("h");
  return ops;
}

function buildPathPdfOps(path: VectorPath, pageHeightPt: number): string[] {
  const ops = buildContourPdfOps(path.anchors, path.closed, pageHeightPt);
  if (path.subpaths && path.subpaths.length > 0) {
    for (const sub of path.subpaths) {
      ops.push(...buildContourPdfOps(sub, path.closed, pageHeightPt));
    }
  }
  return ops;
}

function buildGradientFunction(builder: PdfBuilder, grad: FillGradient): number {
  const sorted = sortGradientStops(grad.stops);
  const normalized: { offset: number; rgb: [number, number, number] }[] = [];
  for (const s of sorted) {
    const off = Math.max(0, Math.min(1, s.offset));
    normalized.push({ offset: off, rgb: hexToPdfRgb(s.color) });
  }
  if (normalized.length === 0) {
    normalized.push({ offset: 0, rgb: [0, 0, 0] }, { offset: 1, rgb: [1, 1, 1] });
  } else {
    if (normalized[0].offset > 1e-4) {
      normalized.unshift({ offset: 0, rgb: normalized[0].rgb });
    } else {
      normalized[0].offset = 0;
    }
    const last = normalized[normalized.length - 1];
    if (last.offset < 1 - 1e-4) {
      normalized.push({ offset: 1, rgb: last.rgb });
    } else {
      last.offset = 1;
    }
  }

  // Filter out duplicate consecutive offsets
  const stops: typeof normalized = [normalized[0]];
  for (let i = 1; i < normalized.length; i++) {
    const prev = stops[stops.length - 1];
    if (normalized[i].offset - prev.offset > 1e-5) {
      stops.push(normalized[i]);
    } else if (i === normalized.length - 1) {
      stops[stops.length - 1] = normalized[i];
    }
  }

  if (stops.length < 2) {
    const c = stops[0].rgb;
    return builder.addObject(
      `<< /FunctionType 2 /Domain [0 1] /C0 [${fmt(c[0])} ${fmt(c[1])} ${fmt(c[2])}] /C1 [${fmt(c[0])} ${fmt(c[1])} ${fmt(c[2])}] /N 1 >>`
    );
  }

  if (stops.length === 2) {
    const c0 = stops[0].rgb;
    const c1 = stops[1].rgb;
    return builder.addObject(
      `<< /FunctionType 2 /Domain [0 1] /C0 [${fmt(c0[0])} ${fmt(c0[1])} ${fmt(c0[2])}] /C1 [${fmt(c1[0])} ${fmt(c1[1])} ${fmt(c1[2])}] /N 1 >>`
    );
  }

  const subIds: number[] = [];
  const bounds: number[] = [];
  const encode: string[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const c0 = stops[i].rgb;
    const c1 = stops[i + 1].rgb;
    const fnId = builder.addObject(
      `<< /FunctionType 2 /Domain [0 1] /C0 [${fmt(c0[0])} ${fmt(c0[1])} ${fmt(c0[2])}] /C1 [${fmt(c1[0])} ${fmt(c1[1])} ${fmt(c1[2])}] /N 1 >>`
    );
    subIds.push(fnId);
    if (i > 0) bounds.push(stops[i].offset);
    encode.push("0 1");
  }

  return builder.addObject(
    `<< /FunctionType 3 /Domain [0 1] /Functions [${subIds.map((id) => `${id} 0 R`).join(" ")}] /Bounds [${bounds.map(fmt).join(" ")}] /Encode [${encode.join(" ")}] >>`
  );
}

export interface PdfExportOptions {
  /** Embed full editable LUMINA JSON payload inside the PDF (default true). */
  embedProject?: boolean;
}

/**
 * Clean-room, 100% offline LUMINA Vector PDF 1.4 writer.
 * Outputs exact artboard dimensions in PDF points (72 pt/in), cubic Bezier paths,
 * compound paths, clipping masks, opacity via ExtGState, Type 2/3 gradient shadings,
 * outlined vector text (with Type1 Helvetica fallback), and optional embedded project data.
 */
export function exportDocumentToPdf(
  doc: DraftlineDocument,
  options: PdfExportOptions = {}
): Uint8Array {
  const embedProject = options.embedProject !== false;
  const builder = new PdfBuilder();

  const wPt = Math.max(1, doc.artboard.width * PX_TO_PT);
  const hPt = Math.max(1, doc.artboard.height * PX_TO_PT);

  const extGStates = new Map<string, { name: string; objId: number }>();
  const shadings = new Map<string, number>();
  let shadingCounter = 0;
  let usesFallbackFont = false;

  const getExtGState = (opacity: number): string | null => {
    const clamped = Math.max(0, Math.min(1, opacity));
    if (clamped >= 0.9995) return null;
    const key = fmt(clamped);
    const existing = extGStates.get(key);
    if (existing) return existing.name;
    const name = `GS${extGStates.size + 1}`;
    const objId = builder.addObject(`<< /Type /ExtGState /ca ${key} /CA ${key} >>`);
    extGStates.set(key, { name, objId });
    return name;
  };

  const addGradientShading = (path: VectorPath, grad: FillGradient): string => {
    const bounds = getPathBounds(path);
    const pts = gradientPointsToWorld(grad, bounds);
    const px1 = pts.start.x * PX_TO_PT;
    const py1 = hPt - pts.start.y * PX_TO_PT;
    const px2 = pts.end.x * PX_TO_PT;
    const py2 = hPt - pts.end.y * PX_TO_PT;
    const fnId = buildGradientFunction(builder, grad);

    let shObjId: number;
    if (grad.type === "radial") {
      const rPt = Math.max(0.01, Math.hypot(px2 - px1, py2 - py1));
      shObjId = builder.addObject(
        `<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [${fmt(px1)} ${fmt(py1)} 0 ${fmt(px1)} ${fmt(py1)} ${fmt(rPt)}] /Function ${fnId} 0 R /Extend [true true] >>`
      );
    } else {
      shObjId = builder.addObject(
        `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [${fmt(px1)} ${fmt(py1)} ${fmt(px2)} ${fmt(py2)}] /Function ${fnId} 0 R /Extend [true true] >>`
      );
    }
    const name = `Sh${++shadingCounter}`;
    shadings.set(name, shObjId);
    return name;
  };

  const xObjects = new Map<string, number>();
  let xObjectCounter = 0;

  const addBitmapNotebookXObject = (path: VectorPath): void => {
    const nb = path.bitmapNotebookId ? doc.bitmapNotebooks?.[path.bitmapNotebookId] : undefined;
    if (!nb) return;
    const canvas = getNotebookCompositeCanvas(nb);
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const w = canvas.width;
    const h = canvas.height;
    const rgb = new Uint8Array(w * h * 3);
    const alpha = new Uint8Array(w * h);
    let hasAlpha = false;
    for (let i = 0, p = 0; i < imgData.data.length; i += 4, p++) {
      rgb[p * 3] = imgData.data[i];
      rgb[p * 3 + 1] = imgData.data[i + 1];
      rgb[p * 3 + 2] = imgData.data[i + 2];
      const a = imgData.data[i + 3];
      alpha[p] = a;
      if (a < 255) hasAlpha = true;
    }
    let smaskEntry = "";
    if (hasAlpha) {
      const smaskId = builder.addStreamObject(
        `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8`,
        alpha
      );
      smaskEntry = ` /SMask ${smaskId} 0 R`;
    }
    const imgId = builder.addStreamObject(
      `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8${smaskEntry}`,
      rgb
    );
    const name = `Im${++xObjectCounter}`;
    xObjects.set(name, imgId);

    // Map unit image square (0,0)-(1,1) (PDF image bottom-left = (0,0), top-left = (0,1))
    // onto the notebook's 4 world corners converted to PDF points (Y flipped).
    const { origin, u, v } = getNotebookAffine(path);
    const blX = (origin.x + v.x) * PX_TO_PT;
    const blY = hPt - (origin.y + v.y) * PX_TO_PT;
    const a = u.x * PX_TO_PT;
    const b = -u.y * PX_TO_PT;
    const c = -v.x * PX_TO_PT;
    const d = v.y * PX_TO_PT;
    const gs = getExtGState(path.style.opacity);
    streamOps.push("q");
    if (gs) streamOps.push(`/${gs} gs`);
    streamOps.push(`${fmt(a)} ${fmt(b)} ${fmt(c)} ${fmt(d)} ${fmt(blX)} ${fmt(blY)} cm`);
    streamOps.push(`/${name} Do`);
    streamOps.push("Q");
  };

  const streamOps: string[] = [];

  // Optional non-white artboard background
  if (doc.artboard.background && doc.artboard.background.toLowerCase() !== "transparent") {
    const [br, bg, bb] = hexToPdfRgb(doc.artboard.background);
    if (br < 0.999 || bg < 0.999 || bb < 0.999) {
      streamOps.push(`q ${fmt(br)} ${fmt(bg)} ${fmt(bb)} rg 0 0 ${fmt(wPt)} ${fmt(hPt)} re f Q`);
    }
  }

  const renderPath = (path: VectorPath): void => {
    if (!path.visible) return;

    if (path.kind === "bitmap-notebook") {
      addBitmapNotebookXObject(path);
      return;
    }

    if (path.kind === "text" && path.text) {
      const outlined = convertTextToOutlines(path);
      if (outlined.length > 0) {
        for (const op of outlined) {
          renderPath(op);
        }
        return;
      }
      // Fallback: emit Type 1 Helvetica text
      const t = path.text;
      if (!t.content) return;
      usesFallbackFont = true;
      const fontSizePt = Math.max(1, getTextPixelSize(t) * PX_TO_PT);
      const gs = getExtGState(path.style.opacity);
      const fillHex = path.style.fill ?? "#000000";
      const [r, g, b] = hexToPdfRgb(fillHex);
      const txPt = t.x * PX_TO_PT;
      const baselineYPt = hPt - (t.y + getTextPixelSize(t) * 0.85) * PX_TO_PT;
      streamOps.push("q");
      if (gs) streamOps.push(`/${gs} gs`);
      streamOps.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg`);
      const lines = t.content.split(/\r?\n/);
      const lineStepPt = fontSizePt * 1.2;
      for (let i = 0; i < lines.length; i++) {
        streamOps.push(
          `BT /F1 ${fmt(fontSizePt)} Tf 1 0 0 1 ${fmt(txPt)} ${fmt(baselineYPt - i * lineStepPt)} Tm (${escapePdfString(lines[i])}) Tj ET`
        );
      }
      streamOps.push("Q");
      return;
    }

    const pathOps = buildPathPdfOps(path, hPt);
    if (pathOps.length === 0) return;

    const hasSubpaths = Boolean(path.subpaths && path.subpaths.length > 0);
    const hasGradient = Boolean(path.fillGradient && path.fillGradient.stops.length > 0);
    const hasSolidFill = !hasGradient && path.style.fill !== null;
    const hasStroke = path.style.stroke !== null && path.style.strokeWidth > 0;
    if (!hasGradient && !hasSolidFill && !hasStroke) return;

    const gs = getExtGState(path.style.opacity);
    streamOps.push("q");
    if (gs) streamOps.push(`/${gs} gs`);

    if (hasGradient && path.fillGradient) {
      const shName = addGradientShading(path, path.fillGradient);
      streamOps.push("q");
      streamOps.push(...pathOps);
      streamOps.push(hasSubpaths ? "W* n" : "W n");
      streamOps.push(`/${shName} sh`);
      streamOps.push("Q");
    }

    if (hasSolidFill && hasStroke) {
      const [fr, fg, fb] = hexToPdfRgb(path.style.fill!);
      const [sr, sg, sb] = hexToPdfRgb(path.style.stroke!);
      streamOps.push(`${fmt(fr)} ${fmt(fg)} ${fmt(fb)} rg`);
      streamOps.push(`${fmt(sr)} ${fmt(sg)} ${fmt(sb)} RG`);
      streamOps.push(`${fmt(path.style.strokeWidth * PX_TO_PT)} w`);
      streamOps.push(`${capToPdf(path.style.strokeCap)} J`);
      streamOps.push(`${joinToPdf(path.style.strokeJoin)} j`);
      streamOps.push(...pathOps);
      streamOps.push(hasSubpaths ? "B*" : "B");
    } else if (hasSolidFill) {
      const [fr, fg, fb] = hexToPdfRgb(path.style.fill!);
      streamOps.push(`${fmt(fr)} ${fmt(fg)} ${fmt(fb)} rg`);
      streamOps.push(...pathOps);
      streamOps.push(hasSubpaths ? "f*" : "f");
    } else if (hasStroke) {
      const [sr, sg, sb] = hexToPdfRgb(path.style.stroke!);
      streamOps.push(`${fmt(sr)} ${fmt(sg)} ${fmt(sb)} RG`);
      streamOps.push(`${fmt(path.style.strokeWidth * PX_TO_PT)} w`);
      streamOps.push(`${capToPdf(path.style.strokeCap)} J`);
      streamOps.push(`${joinToPdf(path.style.strokeJoin)} j`);
      streamOps.push(...pathOps);
      streamOps.push("S");
    }

    streamOps.push("Q");
  };

  const renderedClipGroups = new Set<string>();
  for (const path of doc.paths) {
    if (!path.visible) continue;
    if (path.clipGroupId) {
      const cid = path.clipGroupId;
      if (renderedClipGroups.has(cid)) continue;
      renderedClipGroups.add(cid);
      const members = doc.paths.filter((p) => p.clipGroupId === cid);
      const mask = members.find((p) => p.isClipMask);
      const children = members.filter((p) => !p.isClipMask && p.visible);
      if (mask) {
        const maskOps = buildPathPdfOps(mask, hPt);
        if (maskOps.length > 0) {
          const maskHasSub = Boolean(mask.subpaths && mask.subpaths.length > 0);
          streamOps.push("q");
          streamOps.push(...maskOps);
          streamOps.push(maskHasSub ? "W* n" : "W n");
          for (const child of children) renderPath(child);
          streamOps.push("Q");
          continue;
        }
      }
      for (const child of children) renderPath(child);
      continue;
    }
    renderPath(path);
  }

  const contentStreamId = builder.addStreamObject("", streamOps.join("\n") + "\n");

  // Resources dictionary
  const resParts: string[] = [];
  if (usesFallbackFont) {
    const fontId = builder.addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    resParts.push(`/Font << /F1 ${fontId} 0 R >>`);
  }
  if (extGStates.size > 0) {
    const gsEntries = [...extGStates.values()].map((g) => `/${g.name} ${g.objId} 0 R`).join(" ");
    resParts.push(`/ExtGState << ${gsEntries} >>`);
  }
  if (shadings.size > 0) {
    const shEntries = [...shadings.entries()].map(([name, id]) => `/${name} ${id} 0 R`).join(" ");
    resParts.push(`/Shading << ${shEntries} >>`);
  }
  if (xObjects.size > 0) {
    const xEntries = [...xObjects.entries()].map(([name, id]) => `/${name} ${id} 0 R`).join(" ");
    resParts.push(`/XObject << ${xEntries} >>`);
  }

  const pagesId = builder.allocId();
  const pageId = builder.addObject(
    `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${fmt(wPt)} ${fmt(hPt)}] /Resources << ${resParts.join(" ")} >> /Contents ${contentStreamId} 0 R >>`
  );
  builder.setObject(pagesId, `<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`);

  let luminaProjRef = "";
  if (embedProject) {
    const jsonBytes = encoder.encode(serializeProjectJson(doc));
    const projId = builder.addStreamObject("/Type /LuminaProject", jsonBytes);
    luminaProjRef = ` /LuminaProject ${projId} 0 R`;
  }

  const catalogId = builder.addObject(
    `<< /Type /Catalog /Pages ${pagesId} 0 R${luminaProjRef} >>`
  );
  const infoId = builder.addObject(
    `<< /Title (${escapePdfString(doc.name || "Untitled Artwork")}) /Creator (LUMINA) /Producer (LUMINA Vector PDF) >>`
  );

  return builder.build(catalogId, infoId);
}

// ===========================================================================
// PDF READER / IMPORTER
// ===========================================================================

interface RawPdfObject {
  id: number;
  dict: string;
  streamBytes: Uint8Array | null;
}

function bytesToLatin1(bytes: Uint8Array): string {
  // Chunked conversion avoids stack overflow on large files
  const CHUNK = 0x8000;
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

function parseRawPdfObjects(bytes: Uint8Array): Map<number, RawPdfObject> {
  const latin1 = bytesToLatin1(bytes);
  const map = new Map<number, RawPdfObject>();
  const objHeaderRe = /(\d+)\s+(\d+)\s+obj\b/g;
  let match: RegExpExecArray | null;

  while ((match = objHeaderRe.exec(latin1)) !== null) {
    const id = Number(match[1]);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = latin1.indexOf("endobj", bodyStart);
    if (endObjIdx === -1) break;

    const streamKeywordIdx = latin1.indexOf("stream", bodyStart);
    if (streamKeywordIdx !== -1 && streamKeywordIdx < endObjIdx) {
      const dict = latin1.slice(bodyStart, streamKeywordIdx).trim();
      let dataStart = streamKeywordIdx + 6;
      if (bytes[dataStart] === 0x0d && bytes[dataStart + 1] === 0x0a) dataStart += 2;
      else if (bytes[dataStart] === 0x0a || bytes[dataStart] === 0x0d) dataStart += 1;

      const endStreamIdx = latin1.lastIndexOf("endstream", endObjIdx);
      let dataEnd = endStreamIdx !== -1 ? endStreamIdx : endObjIdx;
      // Trim trailing single EOL before endstream
      if (dataEnd > dataStart && bytes[dataEnd - 1] === 0x0a) dataEnd--;
      if (dataEnd > dataStart && bytes[dataEnd - 1] === 0x0d) dataEnd--;

      map.set(id, {
        id,
        dict,
        streamBytes: bytes.subarray(dataStart, Math.max(dataStart, dataEnd))
      });
    } else {
      const dict = latin1.slice(bodyStart, endObjIdx).trim();
      map.set(id, { id, dict, streamBytes: null });
    }
    objHeaderRe.lastIndex = endObjIdx + 6;
  }
  return map;
}

async function decompressFlate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    return data;
  }
  const tryFormat = async (format: "deflate" | "deflate-raw"): Promise<Uint8Array> => {
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    void writer.write(copy).then(() => writer.close()).catch(() => {});
    const reader = ds.readable.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        parts.push(value);
        total += value.length;
      }
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const p of parts) {
      out.set(p, off);
      off += p.length;
    }
    return out;
  };

  try {
    return await tryFormat("deflate");
  } catch {
    try {
      return await tryFormat("deflate-raw");
    } catch {
      return data;
    }
  }
}

async function decodeObjectStream(obj: RawPdfObject | undefined): Promise<Uint8Array> {
  if (!obj || !obj.streamBytes) return new Uint8Array(0);
  if (/\/Filter\s*(\[\s*)?\/(FlateDecode|Fl)\b/.test(obj.dict)) {
    return decompressFlate(obj.streamBytes);
  }
  return obj.streamBytes;
}

function parseBox(dict: string, key: string): [number, number, number, number] | null {
  const re = new RegExp(`/${key}\\s*\\[([^\\]]+)\\]`);
  const m = re.exec(dict);
  if (!m) return null;
  const nums = m[1].trim().split(/\s+/).map(Number).filter(Number.isFinite);
  if (nums.length >= 4) return [nums[0], nums[1], nums[2], nums[3]];
  return null;
}

function parseSingleRef(dict: string, key: string): number | null {
  const re = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`);
  const m = re.exec(dict);
  return m ? Number(m[1]) : null;
}

function parseContentsRefs(dict: string, objects: Map<number, RawPdfObject>): number[] {
  const single = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(dict);
  if (single) {
    const id = Number(single[1]);
    const target = objects.get(id);
    if (target && !target.streamBytes && target.dict.trim().startsWith("[")) {
      return [...target.dict.matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
    }
    return [id];
  }
  const arr = /\/Contents\s*\[([^\]]+)\]/.exec(dict);
  if (arr) {
    return [...arr[1].matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
  }
  return [];
}

function extractSubDict(dict: string, key: string): string | null {
  const idx = dict.indexOf("/" + key);
  if (idx === -1) return null;
  const open = dict.indexOf("<<", idx);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < dict.length - 1; i++) {
    if (dict[i] === "<" && dict[i + 1] === "<") {
      depth++;
      i++;
    } else if (dict[i] === ">" && dict[i + 1] === ">") {
      depth--;
      i++;
      if (depth === 0) return dict.slice(open, i + 1);
    }
  }
  return null;
}

type Matrix6 = [number, number, number, number, number, number];

function mulMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  // Applies m2 then m1 (standard PDF CTM' = cm * CTM)
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ];
}

function applyMatrix(m: Matrix6, x: number, y: number): Vec2 {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5]
  };
}

function cmykToHex(c: number, m: number, y: number, k: number): string {
  const r = Math.round(255 * (1 - Math.min(1, Math.max(0, c))) * (1 - Math.min(1, Math.max(0, k))));
  const g = Math.round(255 * (1 - Math.min(1, Math.max(0, m))) * (1 - Math.min(1, Math.max(0, k))));
  const b = Math.round(255 * (1 - Math.min(1, Math.max(0, y))) * (1 - Math.min(1, Math.max(0, k))));
  return rgbToHex(r, g, b);
}

function rgb01ToHex(r: number, g: number, b: number): string {
  return rgbToHex(
    Math.round(Math.max(0, Math.min(1, r)) * 255),
    Math.round(Math.max(0, Math.min(1, g)) * 255),
    Math.round(Math.max(0, Math.min(1, b)) * 255)
  );
}

function tokenizePdfStream(src: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch <= " ") {
      i++;
      continue;
    }
    if (ch === "%") {
      while (i < n && src[i] !== "\n" && src[i] !== "\r") i++;
      continue;
    }
    if (ch === "(") {
      let depth = 1;
      let start = i++;
      while (i < n && depth > 0) {
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (src[i] === "(") depth++;
        else if (src[i] === ")") depth--;
        i++;
      }
      tokens.push(src.slice(start, i));
      continue;
    }
    if (ch === "<") {
      if (src[i + 1] === "<") {
        tokens.push("<<");
        i += 2;
      } else {
        const end = src.indexOf(">", i + 1);
        if (end === -1) break;
        tokens.push(src.slice(i, end + 1));
        i = end + 1;
      }
      continue;
    }
    if (ch === ">") {
      if (src[i + 1] === ">") {
        tokens.push(">>");
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    if (ch === "[" || ch === "]") {
      tokens.push(ch);
      i++;
      continue;
    }
    if (ch === "/") {
      const start = i++;
      while (i < n && src[i] > " " && !"/()<>[]{}".includes(src[i])) i++;
      tokens.push(src.slice(start, i));
      continue;
    }
    const start = i;
    while (i < n && src[i] > " " && !"/()<>[]{}%".includes(src[i])) i++;
    tokens.push(src.slice(start, i));
  }
  return tokens;
}

interface SubpathBuilder {
  anchors: AnchorPoint[];
  closed: boolean;
}

interface PdfGState {
  ctm: Matrix6;
  fillColor: string;
  strokeColor: string;
  lineWidth: number;
  lineCap: StrokeCap;
  lineJoin: StrokeJoin;
  fillAlpha: number;
  strokeAlpha: number;
}

function cloneGState(g: PdfGState): PdfGState {
  return { ...g, ctm: [...g.ctm] as Matrix6 };
}

function finalizeSubpath(sub: SubpathBuilder): AnchorPoint[] {
  const anchors = sub.anchors;
  if (anchors.length >= 2 && sub.closed) {
    const first = anchors[0];
    const last = anchors[anchors.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-3) {
      first.inHandle = last.inHandle;
      anchors.pop();
    }
  }
  return anchors;
}

export interface PdfImportResult {
  doc: DraftlineDocument;
  paths: VectorPath[];
  isLuminaRoundTrip: boolean;
}

/**
 * Clean-room PDF reader / importer.
 * 1) Fast path: detects embedded LUMINA project payload for 100% lossless round-trip.
 * 2) External vector PDF path: parses page MediaBox, decompresses FlateDecode streams,
 *    interprets vector paths, colors (RGB/CMYK/Gray), transforms, Form XObjects, and compound paths.
 */
export async function importPdfBytes(
  bytes: Uint8Array,
  fileName?: string
): Promise<PdfImportResult> {
  const objects = parseRawPdfObjects(bytes);

  // 1. Check for embedded LUMINA project stream
  for (const obj of objects.values()) {
    if (obj.dict.includes("/LuminaProject") && obj.streamBytes) {
      try {
        const rawBytes = await decodeObjectStream(obj);
        const jsonText = decoder.decode(rawBytes);
        const doc = deserializeProjectJson(jsonText);
        if (fileName) {
          doc.name = documentNameFromFileName(fileName, doc.name);
        }
        return { doc, paths: doc.paths, isLuminaRoundTrip: true };
      } catch {
        // Fall through to vector parser if malformed
      }
    }
  }
  // Also check Catalog reference /LuminaProject N 0 R
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Catalog\b/.test(obj.dict)) {
      const refId = parseSingleRef(obj.dict, "LuminaProject");
      if (refId !== null) {
        const target = objects.get(refId);
        if (target?.streamBytes) {
          try {
            const rawBytes = await decodeObjectStream(target);
            const doc = deserializeProjectJson(decoder.decode(rawBytes));
            if (fileName) {
              doc.name = documentNameFromFileName(fileName, doc.name);
            }
            return { doc, paths: doc.paths, isLuminaRoundTrip: true };
          } catch {
            // Fall through
          }
        }
      }
    }
  }

  // 2. External vector PDF parsing
  let pageObj: RawPdfObject | null = null;
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Page\b(?!s)/.test(obj.dict)) {
      pageObj = obj;
      break;
    }
  }

  let mediaBox: [number, number, number, number] = [0, 0, 612, 792];
  if (pageObj) {
    const mb = parseBox(pageObj.dict, "CropBox") ?? parseBox(pageObj.dict, "MediaBox");
    if (mb) {
      mediaBox = mb;
    } else {
      const parentId = parseSingleRef(pageObj.dict, "Parent");
      const parent = parentId ? objects.get(parentId) : undefined;
      if (parent) {
        const pmb = parseBox(parent.dict, "CropBox") ?? parseBox(parent.dict, "MediaBox");
        if (pmb) mediaBox = pmb;
      }
    }
  }

  const [mbX0, mbY0, mbX1, mbY1] = mediaBox;
  const pageWidthPt = Math.max(1, mbX1 - mbX0);
  const pageHeightPt = Math.max(1, mbY1 - mbY0);

  // Collect XObject map and ExtGState opacity map from page resources
  const xObjects = new Map<string, number>();
  const extGStateAlpha = new Map<string, { ca: number; CA: number }>();

  const loadResourcesFromDict = (resDict: string) => {
    const xObjSub = extractSubDict(resDict, "XObject");
    if (xObjSub) {
      for (const m of xObjSub.matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
        xObjects.set(m[1], Number(m[2]));
      }
    } else {
      const xObjRef = parseSingleRef(resDict, "XObject");
      if (xObjRef !== null) {
        const target = objects.get(xObjRef);
        if (target) {
          for (const m of target.dict.matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
            xObjects.set(m[1], Number(m[2]));
          }
        }
      }
    }

    const gsSub = extractSubDict(resDict, "ExtGState");
    const parseGsEntries = (s: string) => {
      for (const m of s.matchAll(/\/([^\s/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g)) {
        const gObj = objects.get(Number(m[2]));
        if (gObj) {
          const caM = /\/ca\s+([\d.+-]+)/.exec(gObj.dict);
          const CAM = /\/CA\s+([\d.+-]+)/.exec(gObj.dict);
          extGStateAlpha.set(m[1], {
            ca: caM ? Number(caM[1]) : 1,
            CA: CAM ? Number(CAM[1]) : 1
          });
        }
      }
    };
    if (gsSub) {
      parseGsEntries(gsSub);
    } else {
      const gsRef = parseSingleRef(resDict, "ExtGState");
      if (gsRef !== null) {
        const target = objects.get(gsRef);
        if (target) parseGsEntries(target.dict);
      }
    }
  };

  if (pageObj) {
    const resInline = extractSubDict(pageObj.dict, "Resources");
    if (resInline) loadResourcesFromDict(resInline);
    else {
      const resRef = parseSingleRef(pageObj.dict, "Resources");
      if (resRef !== null) {
        const resObj = objects.get(resRef);
        if (resObj) loadResourcesFromDict(resObj.dict);
      }
    }
  }

  // Decode page content streams
  const contentRefs = pageObj ? parseContentsRefs(pageObj.dict, objects) : [];
  const streamTexts: string[] = [];
  for (const refId of contentRefs) {
    const decoded = await decodeObjectStream(objects.get(refId));
    if (decoded.length > 0) streamTexts.push(bytesToLatin1(decoded));
  }

  const paths: VectorPath[] = [];
  let pathCounter = 0;

  const toArtboard = (pt: Vec2): Vec2 => ({
    x: (pt.x - mbX0) * PT_TO_PX,
    y: (mbY1 - pt.y) * PT_TO_PX
  });

  const interpretStream = async (src: string, initialState: PdfGState, depth: number): Promise<void> => {
    if (depth > 8) return;
    const tokens = tokenizePdfStream(src);
    const stack: PdfGState[] = [];
    let gs = cloneGState(initialState);
    const operands: string[] = [];

    let subpaths: SubpathBuilder[] = [];
    let currentSub: SubpathBuilder | null = null;
    let curPt: Vec2 = { x: 0, y: 0 };

    const popNums = (count: number): number[] => {
      const out: number[] = [];
      for (let k = operands.length - count; k < operands.length; k++) {
        out.push(Number(operands[k] ?? 0));
      }
      operands.length = Math.max(0, operands.length - count);
      return out;
    };

    const ensureSub = (startPt: Vec2) => {
      const p = toArtboard(applyMatrix(gs.ctm, startPt.x, startPt.y));
      currentSub = {
        anchors: [
          { id: uid("a"), x: p.x, y: p.y, inHandle: null, outHandle: null, mode: "corner" }
        ],
        closed: false
      };
      subpaths.push(currentSub);
      curPt = { ...startPt };
    };

    const paintPath = (doFill: boolean, doStroke: boolean, closeFirst: boolean) => {
      if (closeFirst && currentSub) currentSub.closed = true;
      const validSubs = subpaths
        .map((s) => ({ anchors: finalizeSubpath(s), closed: s.closed }))
        .filter((s) => s.anchors.length >= 2);
      subpaths = [];
      currentSub = null;
      if (validSubs.length === 0 || (!doFill && !doStroke)) return;

      const scaleX = Math.hypot(gs.ctm[0], gs.ctm[1]);
      const scaleY = Math.hypot(gs.ctm[2], gs.ctm[3]);
      const avgScale = (scaleX + scaleY) * 0.5 || 1;
      const strokeW = doStroke ? Math.max(0.25, gs.lineWidth * avgScale * PT_TO_PX) : 0;
      const opacity = doFill ? gs.fillAlpha : gs.strokeAlpha;

      const style: ShapeStyle = {
        fill: doFill ? gs.fillColor : null,
        stroke: doStroke ? gs.strokeColor : null,
        strokeWidth: strokeW,
        strokeCap: gs.lineCap,
        strokeJoin: gs.lineJoin,
        opacity: Math.max(0, Math.min(1, opacity))
      };

      const isClosed = validSubs[0].closed || doFill;
      const primary = validSubs[0].anchors;
      const rest = validSubs.length > 1 ? validSubs.slice(1).map((s) => s.anchors) : undefined;

      paths.push({
        id: uid("pdf"),
        name: `PDF Path ${++pathCounter}`,
        kind: "path",
        anchors: primary,
        subpaths: rest,
        closed: isClosed,
        style,
        visible: true,
        locked: false
      });
    };

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      // Check if operand (number, name, string, bracket)
      if (
        tok.startsWith("/") ||
        tok.startsWith("(") ||
        tok.startsWith("<") ||
        tok === "[" ||
        tok === "]" ||
        /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok)
      ) {
        operands.push(tok);
        continue;
      }

      switch (tok) {
        case "q":
          stack.push(cloneGState(gs));
          operands.length = 0;
          break;
        case "Q":
          if (stack.length > 0) gs = stack.pop()!;
          operands.length = 0;
          break;
        case "cm": {
          const [a, b, c, d, e, f] = popNums(6);
          gs.ctm = mulMatrix(gs.ctm, [a, b, c, d, e, f]);
          operands.length = 0;
          break;
        }
        case "w": {
          const [w] = popNums(1);
          if (Number.isFinite(w) && w >= 0) gs.lineWidth = w;
          operands.length = 0;
          break;
        }
        case "J": {
          const [cap] = popNums(1);
          gs.lineCap = pdfCapToStrokeCap(cap);
          operands.length = 0;
          break;
        }
        case "j": {
          const [join] = popNums(1);
          gs.lineJoin = pdfJoinToStrokeJoin(join);
          operands.length = 0;
          break;
        }
        case "gs": {
          const nameTok = operands.pop();
          if (nameTok && nameTok.startsWith("/")) {
            const entry = extGStateAlpha.get(nameTok.slice(1));
            if (entry) {
              gs.fillAlpha = entry.ca;
              gs.strokeAlpha = entry.CA;
            }
          }
          operands.length = 0;
          break;
        }
        case "rg": {
          const [r, g, b] = popNums(3);
          gs.fillColor = rgb01ToHex(r, g, b);
          operands.length = 0;
          break;
        }
        case "RG": {
          const [r, g, b] = popNums(3);
          gs.strokeColor = rgb01ToHex(r, g, b);
          operands.length = 0;
          break;
        }
        case "g": {
          const [gray] = popNums(1);
          gs.fillColor = rgb01ToHex(gray, gray, gray);
          operands.length = 0;
          break;
        }
        case "G": {
          const [gray] = popNums(1);
          gs.strokeColor = rgb01ToHex(gray, gray, gray);
          operands.length = 0;
          break;
        }
        case "k": {
          const [c, m, y, k] = popNums(4);
          gs.fillColor = cmykToHex(c, m, y, k);
          operands.length = 0;
          break;
        }
        case "K": {
          const [c, m, y, k] = popNums(4);
          gs.strokeColor = cmykToHex(c, m, y, k);
          operands.length = 0;
          break;
        }
        case "sc":
        case "scn": {
          const nums = operands.filter((o) => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(o)).map(Number);
          if (nums.length === 1) gs.fillColor = rgb01ToHex(nums[0], nums[0], nums[0]);
          else if (nums.length === 3) gs.fillColor = rgb01ToHex(nums[0], nums[1], nums[2]);
          else if (nums.length >= 4) gs.fillColor = cmykToHex(nums[0], nums[1], nums[2], nums[3]);
          operands.length = 0;
          break;
        }
        case "SC":
        case "SCN": {
          const nums = operands.filter((o) => /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(o)).map(Number);
          if (nums.length === 1) gs.strokeColor = rgb01ToHex(nums[0], nums[0], nums[0]);
          else if (nums.length === 3) gs.strokeColor = rgb01ToHex(nums[0], nums[1], nums[2]);
          else if (nums.length >= 4) gs.strokeColor = cmykToHex(nums[0], nums[1], nums[2], nums[3]);
          operands.length = 0;
          break;
        }
        case "m": {
          const [x, y] = popNums(2);
          ensureSub({ x, y });
          operands.length = 0;
          break;
        }
        case "l": {
          const [x, y] = popNums(2);
          if (!currentSub) ensureSub({ x, y });
          else {
            const p = toArtboard(applyMatrix(gs.ctm, x, y));
            currentSub.anchors.push({
              id: uid("a"),
              x: p.x,
              y: p.y,
              inHandle: null,
              outHandle: null,
              mode: "corner"
            });
            curPt = { x, y };
          }
          operands.length = 0;
          break;
        }
        case "c": {
          const [x1, y1, x2, y2, x3, y3] = popNums(6);
          if (!currentSub) ensureSub({ x: x3, y: y3 });
          else {
            const prev = currentSub.anchors[currentSub.anchors.length - 1];
            const h1 = toArtboard(applyMatrix(gs.ctm, x1, y1));
            const h2 = toArtboard(applyMatrix(gs.ctm, x2, y2));
            const p3 = toArtboard(applyMatrix(gs.ctm, x3, y3));
            prev.outHandle = h1;
            currentSub.anchors.push({
              id: uid("a"),
              x: p3.x,
              y: p3.y,
              inHandle: h2,
              outHandle: null,
              mode: "corner"
            });
            curPt = { x: x3, y: y3 };
          }
          operands.length = 0;
          break;
        }
        case "v": {
          const [x2, y2, x3, y3] = popNums(4);
          if (!currentSub) ensureSub({ x: x3, y: y3 });
          else {
            const prev = currentSub.anchors[currentSub.anchors.length - 1];
            const h1 = toArtboard(applyMatrix(gs.ctm, curPt.x, curPt.y));
            const h2 = toArtboard(applyMatrix(gs.ctm, x2, y2));
            const p3 = toArtboard(applyMatrix(gs.ctm, x3, y3));
            prev.outHandle = h1;
            currentSub.anchors.push({
              id: uid("a"),
              x: p3.x,
              y: p3.y,
              inHandle: h2,
              outHandle: null,
              mode: "corner"
            });
            curPt = { x: x3, y: y3 };
          }
          operands.length = 0;
          break;
        }
        case "y": {
          const [x1, y1, x3, y3] = popNums(4);
          if (!currentSub) ensureSub({ x: x3, y: y3 });
          else {
            const prev = currentSub.anchors[currentSub.anchors.length - 1];
            const h1 = toArtboard(applyMatrix(gs.ctm, x1, y1));
            const p3 = toArtboard(applyMatrix(gs.ctm, x3, y3));
            prev.outHandle = h1;
            currentSub.anchors.push({
              id: uid("a"),
              x: p3.x,
              y: p3.y,
              inHandle: { ...p3 },
              outHandle: null,
              mode: "corner"
            });
            curPt = { x: x3, y: y3 };
          }
          operands.length = 0;
          break;
        }
        case "re": {
          const [rx, ry, rw, rh] = popNums(4);
          const pts = [
            { x: rx, y: ry },
            { x: rx + rw, y: ry },
            { x: rx + rw, y: ry + rh },
            { x: rx, y: ry + rh }
          ];
          const anchors: AnchorPoint[] = pts.map((pt) => {
            const p = toArtboard(applyMatrix(gs.ctm, pt.x, pt.y));
            return {
              id: uid("a"),
              x: p.x,
              y: p.y,
              inHandle: null,
              outHandle: null,
              mode: "corner"
            };
          });
          currentSub = { anchors, closed: true };
          subpaths.push(currentSub);
          curPt = { x: rx, y: ry };
          operands.length = 0;
          break;
        }
        case "h":
          if (currentSub) currentSub.closed = true;
          operands.length = 0;
          break;
        case "S":
          paintPath(false, true, false);
          operands.length = 0;
          break;
        case "s":
          paintPath(false, true, true);
          operands.length = 0;
          break;
        case "f":
        case "F":
        case "f*":
          paintPath(true, false, true);
          operands.length = 0;
          break;
        case "B":
        case "B*":
          paintPath(true, true, false);
          operands.length = 0;
          break;
        case "b":
        case "b*":
          paintPath(true, true, true);
          operands.length = 0;
          break;
        case "n":
          subpaths = [];
          currentSub = null;
          operands.length = 0;
          break;
        case "Do": {
          const nameTok = operands.pop();
          operands.length = 0;
          if (nameTok && nameTok.startsWith("/")) {
            const xObjId = xObjects.get(nameTok.slice(1));
            const xObj = xObjId !== undefined ? objects.get(xObjId) : undefined;
            if (xObj && /\/Subtype\s*\/Form\b/.test(xObj.dict)) {
              const xRes = extractSubDict(xObj.dict, "Resources");
              if (xRes) loadResourcesFromDict(xRes);
              const formState = cloneGState(gs);
              const matMatch = /\/Matrix\s*\[([^\]]+)\]/.exec(xObj.dict);
              if (matMatch) {
                const nums = matMatch[1].trim().split(/\s+/).map(Number);
                if (nums.length === 6 && nums.every(Number.isFinite)) {
                  formState.ctm = mulMatrix(formState.ctm, nums as Matrix6);
                }
              }
              const formBytes = await decodeObjectStream(xObj);
              if (formBytes.length > 0) {
                await interpretStream(bytesToLatin1(formBytes), formState, depth + 1);
              }
            }
          }
          break;
        }
        default:
          operands.length = 0;
          break;
      }
    }
  };

  const initialState: PdfGState = {
    ctm: [1, 0, 0, 1, 0, 0],
    fillColor: "#000000",
    strokeColor: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    fillAlpha: 1,
    strokeAlpha: 1
  };

  for (const s of streamTexts) {
    await interpretStream(s, initialState, 0);
  }

  const docName = fileName ? documentNameFromFileName(fileName, "Imported PDF") : "Imported PDF";
  const doc: DraftlineDocument = {
    version: 1,
    name: docName,
    artboard: {
      id: "artboard-1",
      name: "Artboard 1",
      presetId: "custom",
      width: Math.max(1, pageWidthPt * PT_TO_PX),
      height: Math.max(1, pageHeightPt * PT_TO_PX),
      dpi: 300,
      unit: "in",
      background: "#ffffff"
    },
    paths
  };

  return { doc, paths, isLuminaRoundTrip: false };
}
