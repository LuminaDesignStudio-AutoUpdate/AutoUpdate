import type {
  AnchorPoint,
  DraftlineDocument,
  ShapeStyle,
  StrokeCap,
  StrokeJoin,
  Vec2,
  VectorPath
} from "../types/document";
import { hexToRgb, rgbToHex } from "./color";
import { documentNameFromFileName } from "./filename";
import { sortGradientStops } from "./gradient";
import { uid } from "./math";
import { convertTextToOutlines, getTextPixelSize } from "./textOutlines";
import { PX_PER_INCH } from "./units";
import { buildLayerTree } from "./layersTree";

const PT_PER_INCH = 72;
const PX_TO_PT = PT_PER_INCH / PX_PER_INCH;
const PT_TO_PX = PX_PER_INCH / PT_PER_INCH;

function fmt(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 10000) / 10000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function hexToPsRgb(hex: string): [number, number, number] {
  const { r, g, b } = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

function escapePsString(str: string): string {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[\r\n]/g, " ");
}

function capToPs(cap: StrokeCap): number {
  if (cap === "round") return 1;
  if (cap === "square") return 2;
  return 0;
}

function joinToPs(join: StrokeJoin): number {
  if (join === "round") return 1;
  if (join === "bevel") return 2;
  return 0;
}

function psCapToStrokeCap(n: number): StrokeCap {
  if (n === 1) return "round";
  if (n === 2) return "square";
  return "butt";
}

function psJoinToStrokeJoin(n: number): StrokeJoin {
  if (n === 1) return "round";
  if (n === 2) return "bevel";
  return "miter";
}

function buildContourEpsOps(anchors: AnchorPoint[], closed: boolean, pageHeightPt: number): string[] {
  if (anchors.length === 0) return [];
  const tx = (x: number) => fmt(x * PX_TO_PT);
  const ty = (y: number) => fmt(pageHeightPt - y * PX_TO_PT);

  const ops: string[] = [`${tx(anchors[0].x)} ${ty(anchors[0].y)} moveto`];
  if (anchors.length === 1) return ops;

  const segCount = closed ? anchors.length : anchors.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    if (a.outHandle === null && b.inHandle === null) {
      ops.push(`${tx(b.x)} ${ty(b.y)} lineto`);
    } else {
      const c1 = a.outHandle ?? { x: a.x, y: a.y };
      const c2 = b.inHandle ?? { x: b.x, y: b.y };
      ops.push(
        `${tx(c1.x)} ${ty(c1.y)} ${tx(c2.x)} ${ty(c2.y)} ${tx(b.x)} ${ty(b.y)} curveto`
      );
    }
  }
  if (closed) ops.push("closepath");
  return ops;
}

function buildPathEpsOps(path: VectorPath, pageHeightPt: number): string[] {
  const ops = buildContourEpsOps(path.anchors, path.closed, pageHeightPt);
  if (path.subpaths && path.subpaths.length > 0) {
    for (const sub of path.subpaths) {
      ops.push(...buildContourEpsOps(sub, path.closed, pageHeightPt));
    }
  }
  return ops;
}

/**
 * Clean-room, 100% offline Encapsulated PostScript 3.0 (EPSF-3.0) writer.
 */
export function exportDocumentToEps(doc: DraftlineDocument): string {
  const wPt = Math.max(1, doc.artboard.width * PX_TO_PT);
  const hPt = Math.max(1, doc.artboard.height * PX_TO_PT);
  const title = (doc.name || "Untitled Artwork").replace(/[\r\n]+/g, " ");

  const lines: string[] = [
    "%!PS-Adobe-3.0 EPSF-3.0",
    "%%Creator: LUMINA",
    `%%Title: ${title}`,
    `%%BoundingBox: 0 0 ${Math.ceil(wPt)} ${Math.ceil(hPt)}`,
    `%%HiResBoundingBox: 0 0 ${fmt(wPt)} ${fmt(hPt)}`,
    "%%LanguageLevel: 2",
    "%%EndComments",
    "gsave"
  ];

  const renderPath = (path: VectorPath): void => {
    if (!path.visible) return;

    if (path.kind === "text" && path.text) {
      const outlined = convertTextToOutlines(path);
      if (outlined.length > 0) {
        for (const op of outlined) renderPath(op);
        return;
      }
      // PostScript fallback font
      const t = path.text;
      if (!t.content) return;
      const fontSizePt = Math.max(1, getTextPixelSize(t) * PX_TO_PT);
      const [r, g, b] = hexToPsRgb(path.style.fill ?? "#000000");
      const txPt = t.x * PX_TO_PT;
      const baselineYPt = hPt - (t.y + getTextPixelSize(t) * 0.85) * PX_TO_PT;
      const textLines = t.content.split(/\r?\n/);
      lines.push("gsave");
      lines.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} setrgbcolor`);
      lines.push(`/Helvetica findfont ${fmt(fontSizePt)} scalefont setfont`);
      for (let i = 0; i < textLines.length; i++) {
        lines.push(
          `${fmt(txPt)} ${fmt(baselineYPt - i * fontSizePt * 1.2)} moveto (${escapePsString(textLines[i])}) show`
        );
      }
      lines.push("grestore");
      return;
    }

    const pathOps = buildPathEpsOps(path, hPt);
    if (pathOps.length === 0) return;

    const hasSubpaths = Boolean(path.subpaths && path.subpaths.length > 0);
    let fillHex = path.style.fill;
    if (path.fillGradient && path.fillGradient.stops.length > 0) {
      const sorted = sortGradientStops(path.fillGradient.stops);
      fillHex = sorted[0].color;
    }
    const hasFill = fillHex !== null;
    const hasStroke = path.style.stroke !== null && path.style.strokeWidth > 0;
    if (!hasFill && !hasStroke) return;

    lines.push("gsave");
    lines.push("newpath");
    lines.push(...pathOps);

    if (hasFill && hasStroke) {
      const [fr, fg, fb] = hexToPsRgb(fillHex!);
      const [sr, sg, sb] = hexToPsRgb(path.style.stroke!);
      lines.push("gsave");
      lines.push(`${fmt(fr)} ${fmt(fg)} ${fmt(fb)} setrgbcolor`);
      lines.push(hasSubpaths ? "eofill" : "fill");
      lines.push("grestore");
      lines.push(`${fmt(sr)} ${fmt(sg)} ${fmt(sb)} setrgbcolor`);
      lines.push(`${fmt(path.style.strokeWidth * PX_TO_PT)} setlinewidth`);
      lines.push(`${capToPs(path.style.strokeCap)} setlinecap`);
      lines.push(`${joinToPs(path.style.strokeJoin)} setlinejoin`);
      lines.push("stroke");
    } else if (hasFill) {
      const [fr, fg, fb] = hexToPsRgb(fillHex!);
      lines.push(`${fmt(fr)} ${fmt(fg)} ${fmt(fb)} setrgbcolor`);
      lines.push(hasSubpaths ? "eofill" : "fill");
    } else if (hasStroke) {
      const [sr, sg, sb] = hexToPsRgb(path.style.stroke!);
      lines.push(`${fmt(sr)} ${fmt(sg)} ${fmt(sb)} setrgbcolor`);
      lines.push(`${fmt(path.style.strokeWidth * PX_TO_PT)} setlinewidth`);
      lines.push(`${capToPs(path.style.strokeCap)} setlinecap`);
      lines.push(`${joinToPs(path.style.strokeJoin)} setlinejoin`);
      lines.push("stroke");
    }
    lines.push("grestore");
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
        const maskOps = buildPathEpsOps(mask, hPt);
        if (maskOps.length > 0) {
          const maskHasSub = Boolean(mask.subpaths && mask.subpaths.length > 0);
          lines.push("gsave");
          lines.push("newpath");
          lines.push(...maskOps);
          lines.push(maskHasSub ? "eoclip newpath" : "clip newpath");
          for (const child of children) renderPath(child);
          lines.push("grestore");
          continue;
        }
      }
      for (const child of children) renderPath(child);
      continue;
    }
    renderPath(path);
  }

  lines.push("grestore");
  lines.push("%%Trailer");
  lines.push("%%EOF");
  return lines.join("\n") + "\n";
}

// ===========================================================================
// EPS READER / IMPORTER
// ===========================================================================

type Matrix6 = [number, number, number, number, number, number];

function mulMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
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

function stripDosEpsHeader(bytes: Uint8Array): Uint8Array {
  if (
    bytes.length >= 30 &&
    bytes[0] === 0xc5 &&
    bytes[1] === 0xd0 &&
    bytes[2] === 0xd3 &&
    bytes[3] === 0xc6
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const psOffset = view.getUint32(4, true);
    const psLength = view.getUint32(8, true);
    if (psOffset >= 30 && psOffset < bytes.length) {
      const end = psLength > 0 ? Math.min(bytes.length, psOffset + psLength) : bytes.length;
      return bytes.subarray(psOffset, end);
    }
  }
  return bytes;
}

function bytesToText(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

function parseEpsBoundingBox(src: string): [number, number, number, number] {
  const hiRes = /^%%HiResBoundingBox:\s*([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)/m.exec(src);
  if (hiRes) {
    const nums = [Number(hiRes[1]), Number(hiRes[2]), Number(hiRes[3]), Number(hiRes[4])];
    if (nums.every(Number.isFinite) && nums[2] > nums[0] && nums[3] > nums[1]) {
      return nums as [number, number, number, number];
    }
  }
  const bbox = /^%%BoundingBox:\s*([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)\s+([\d.+-]+)/m.exec(src);
  if (bbox) {
    const nums = [Number(bbox[1]), Number(bbox[2]), Number(bbox[3]), Number(bbox[4])];
    if (nums.every(Number.isFinite) && nums[2] > nums[0] && nums[3] > nums[1]) {
      return nums as [number, number, number, number];
    }
  }
  return [0, 0, 612, 792];
}

function tokenizePostScript(src: string): string[] {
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
      const start = i++;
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
    if (ch === "[" || ch === "]" || ch === "{" || ch === "}") {
      tokens.push(ch);
      i++;
      continue;
    }
    if (ch === "/") {
      const start = i++;
      while (i < n && src[i] > " " && !"/()<>[]{}%".includes(src[i])) i++;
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

interface EpsGState {
  ctm: Matrix6;
  fillColor: string;
  strokeColor: string;
  lineWidth: number;
  lineCap: StrokeCap;
  lineJoin: StrokeJoin;
}

function cloneState(s: EpsGState): EpsGState {
  return { ...s, ctm: [...s.ctm] as Matrix6 };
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

export interface EpsImportResult {
  doc: DraftlineDocument;
  paths: VectorPath[];
}

/**
 * Clean-room EPS 3.0 reader / importer.
 * Strips binary DOS EPS headers, parses BoundingBox/HiResBoundingBox,
 * and interprets standard PostScript + short-form EPS vector operators into editable LUMINA paths.
 */
export function importEpsBytes(bytes: Uint8Array, fileName?: string): EpsImportResult {
  const psBytes = stripDosEpsHeader(bytes);
  const src = bytesToText(psBytes);
  const [llx, lly, urx, ury] = parseEpsBoundingBox(src);
  const pageWidthPt = Math.max(1, urx - llx);
  const pageHeightPt = Math.max(1, ury - lly);

  // Skip prolog definitions inside %%BeginProlog ... %%EndProlog / %%BeginSetup ... %%EndSetup if present
  const bodySrc = src
    .replace(/%%BeginProlog[\s\S]*?%%EndProlog/g, "")
    .replace(/%%BeginProcSet[\s\S]*?%%EndProcSet/g, "");

  const tokens = tokenizePostScript(bodySrc);
  const stateStack: { gs: EpsGState; subpaths: SubpathBuilder[]; curPt: Vec2; hasCurPt: boolean }[] = [];
  let gs: EpsGState = {
    ctm: [1, 0, 0, 1, 0, 0],
    fillColor: "#000000",
    strokeColor: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter"
  };

  const operands: string[] = [];
  let subpaths: SubpathBuilder[] = [];
  let currentSub: SubpathBuilder | null = null;
  let curPt: Vec2 = { x: 0, y: 0 };
  let hasCurPt = false;

  // Compound path accumulation (*u ... *U)
  let inCompound = false;
  let compoundSubpaths: AnchorPoint[][] = [];
  let compoundStyle: ShapeStyle | null = null;
  let compoundClosed = true;

  const paths: VectorPath[] = [];
  let pathCounter = 0;

  const toArtboard = (pt: Vec2): Vec2 => ({
    x: (pt.x - llx) * PT_TO_PX,
    y: (ury - pt.y) * PT_TO_PX
  });

  const popNums = (count: number): number[] => {
    const out: number[] = [];
    for (let k = operands.length - count; k < operands.length; k++) {
      out.push(Number(operands[k] ?? 0));
    }
    operands.length = Math.max(0, operands.length - count);
    return out;
  };

  const popArrayNums = (): number[] | null => {
    const closeIdx = operands.lastIndexOf("]");
    if (closeIdx === -1) return null;
    const openIdx = operands.lastIndexOf("[", closeIdx);
    if (openIdx === -1) return null;
    const nums = operands.slice(openIdx + 1, closeIdx).map(Number).filter(Number.isFinite);
    operands.length = openIdx;
    return nums;
  };

  const startSub = (x: number, y: number) => {
    const p = toArtboard(applyMatrix(gs.ctm, x, y));
    currentSub = {
      anchors: [
        { id: uid("a"), x: p.x, y: p.y, inHandle: null, outHandle: null, mode: "corner" }
      ],
      closed: false
    };
    subpaths.push(currentSub);
    curPt = { x, y };
    hasCurPt = true;
  };

  const lineTo = (x: number, y: number) => {
    if (!currentSub) {
      startSub(x, y);
      return;
    }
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
    hasCurPt = true;
  };

  const curveTo = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    if (!currentSub) {
      startSub(x3, y3);
      return;
    }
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
    hasCurPt = true;
  };

  const addArc = (cx: number, cy: number, r: number, startDeg: number, endDeg: number, ccw: boolean) => {
    let a1 = (startDeg * Math.PI) / 180;
    let a2 = (endDeg * Math.PI) / 180;
    if (ccw) {
      while (a2 < a1) a2 += Math.PI * 2;
    } else {
      while (a2 > a1) a2 -= Math.PI * 2;
    }
    const total = a2 - a1;
    const steps = Math.max(1, Math.ceil(Math.abs(total) / (Math.PI / 2)));
    const dt = total / steps;
    const startX = cx + r * Math.cos(a1);
    const startY = cy + r * Math.sin(a1);
    if (!currentSub) startSub(startX, startY);
    else lineTo(startX, startY);

    const k = (4 / 3) * Math.tan(dt / 4);
    for (let s = 0; s < steps; s++) {
      const t0 = a1 + s * dt;
      const t1 = t0 + dt;
      const cos0 = Math.cos(t0), sin0 = Math.sin(t0);
      const cos1 = Math.cos(t1), sin1 = Math.sin(t1);
      const x1 = cx + r * (cos0 - k * sin0);
      const y1 = cy + r * (sin0 + k * cos0);
      const x2 = cx + r * (cos1 + k * sin1);
      const y2 = cy + r * (sin1 - k * cos1);
      const x3 = cx + r * cos1;
      const y3 = cy + r * sin1;
      curveTo(x1, y1, x2, y2, x3, y3);
    }
  };

  const paintPath = (doFill: boolean, doStroke: boolean, closeFirst: boolean, keepPath = false) => {
    if (closeFirst && currentSub) currentSub.closed = true;
    const validSubs = subpaths
      .map((s) => ({ anchors: finalizeSubpath(s), closed: s.closed }))
      .filter((s) => s.anchors.length >= 2);
    if (!keepPath) {
      subpaths = [];
      currentSub = null;
      hasCurPt = false;
    }
    if (validSubs.length === 0 || (!doFill && !doStroke)) return;

    const scaleX = Math.hypot(gs.ctm[0], gs.ctm[1]);
    const scaleY = Math.hypot(gs.ctm[2], gs.ctm[3]);
    const avgScale = (scaleX + scaleY) * 0.5 || 1;
    const strokeW = doStroke ? Math.max(0.25, gs.lineWidth * avgScale * PT_TO_PX) : 0;

    const style: ShapeStyle = {
      fill: doFill ? gs.fillColor : null,
      stroke: doStroke ? gs.strokeColor : null,
      strokeWidth: strokeW,
      strokeCap: gs.lineCap,
      strokeJoin: gs.lineJoin,
      opacity: 1
    };

    if (inCompound) {
      for (const s of validSubs) compoundSubpaths.push(s.anchors);
      compoundStyle = style;
      compoundClosed = validSubs[0].closed || doFill;
      return;
    }

    const isClosed = validSubs[0].closed || doFill;
    const primary = validSubs[0].anchors;
    const rest = validSubs.length > 1 ? validSubs.slice(1).map((s) => s.anchors) : undefined;

    paths.push({
      id: uid("eps"),
      name: `EPS Path ${++pathCounter}`,
      kind: "path",
      anchors: primary,
      subpaths: rest,
      closed: isClosed,
      style,
      visible: true,
      locked: false
    });
  };

  let procDepth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === "{") {
      procDepth++;
      continue;
    }
    if (tok === "}") {
      procDepth = Math.max(0, procDepth - 1);
      continue;
    }
    if (procDepth > 0) continue;

    if (
      tok.startsWith("/") ||
      tok.startsWith("(") ||
      tok === "[" ||
      tok === "]" ||
      /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok)
    ) {
      operands.push(tok);
      continue;
    }

    switch (tok) {
      case "gsave":
      case "q":
        stateStack.push({
          gs: cloneState(gs),
          subpaths: subpaths.map((s) => ({
            closed: s.closed,
            anchors: s.anchors.map((a) => ({
              ...a,
              inHandle: a.inHandle ? { ...a.inHandle } : null,
              outHandle: a.outHandle ? { ...a.outHandle } : null
            }))
          })),
          curPt: { ...curPt },
          hasCurPt
        });
        operands.length = 0;
        break;
      case "grestore":
      case "Q":
        if (stateStack.length > 0) {
          const popped = stateStack.pop()!;
          gs = popped.gs;
          subpaths = popped.subpaths;
          currentSub = subpaths.length > 0 ? subpaths[subpaths.length - 1] : null;
          curPt = popped.curPt;
          hasCurPt = popped.hasCurPt;
        }
        operands.length = 0;
        break;
      case "translate": {
        const [tx, ty] = popNums(2);
        gs.ctm = mulMatrix(gs.ctm, [1, 0, 0, 1, tx, ty]);
        operands.length = 0;
        break;
      }
      case "scale": {
        const [sx, sy] = popNums(2);
        gs.ctm = mulMatrix(gs.ctm, [sx, 0, 0, sy, 0, 0]);
        operands.length = 0;
        break;
      }
      case "rotate": {
        const [deg] = popNums(1);
        const rad = (deg * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        gs.ctm = mulMatrix(gs.ctm, [c, s, -s, c, 0, 0]);
        operands.length = 0;
        break;
      }
      case "concat": {
        const arr = popArrayNums();
        if (arr && arr.length === 6) {
          gs.ctm = mulMatrix(gs.ctm, arr as Matrix6);
        }
        operands.length = 0;
        break;
      }
      case "cm": {
        const [a, b, c, d, e, f] = popNums(6);
        gs.ctm = mulMatrix(gs.ctm, [a, b, c, d, e, f]);
        operands.length = 0;
        break;
      }
      case "setrgbcolor": {
        const [r, g, b] = popNums(3);
        const hex = rgb01ToHex(r, g, b);
        gs.fillColor = hex;
        gs.strokeColor = hex;
        operands.length = 0;
        break;
      }
      case "setcmykcolor": {
        const [c, m, y, k] = popNums(4);
        const hex = cmykToHex(c, m, y, k);
        gs.fillColor = hex;
        gs.strokeColor = hex;
        operands.length = 0;
        break;
      }
      case "setgray": {
        const [gray] = popNums(1);
        const hex = rgb01ToHex(gray, gray, gray);
        gs.fillColor = hex;
        gs.strokeColor = hex;
        operands.length = 0;
        break;
      }
      case "xa": {
        const [r, g, b] = popNums(3);
        gs.fillColor = rgb01ToHex(r, g, b);
        operands.length = 0;
        break;
      }
      case "XA": {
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
      case "setlinewidth":
      case "w": {
        const [w] = popNums(1);
        if (Number.isFinite(w) && w >= 0) gs.lineWidth = w;
        operands.length = 0;
        break;
      }
      case "setlinecap":
      case "J": {
        const [cap] = popNums(1);
        gs.lineCap = psCapToStrokeCap(cap);
        operands.length = 0;
        break;
      }
      case "setlinejoin":
      case "j": {
        const [join] = popNums(1);
        gs.lineJoin = psJoinToStrokeJoin(join);
        operands.length = 0;
        break;
      }
      case "newpath":
        subpaths = [];
        currentSub = null;
        hasCurPt = false;
        operands.length = 0;
        break;
      case "moveto":
      case "m": {
        const [x, y] = popNums(2);
        startSub(x, y);
        operands.length = 0;
        break;
      }
      case "rmoveto": {
        const [dx, dy] = popNums(2);
        startSub(hasCurPt ? curPt.x + dx : dx, hasCurPt ? curPt.y + dy : dy);
        operands.length = 0;
        break;
      }
      case "lineto":
      case "l":
      case "L": {
        const [x, y] = popNums(2);
        lineTo(x, y);
        operands.length = 0;
        break;
      }
      case "rlineto": {
        const [dx, dy] = popNums(2);
        lineTo(hasCurPt ? curPt.x + dx : dx, hasCurPt ? curPt.y + dy : dy);
        operands.length = 0;
        break;
      }
      case "curveto":
      case "c":
      case "C": {
        const [x1, y1, x2, y2, x3, y3] = popNums(6);
        curveTo(x1, y1, x2, y2, x3, y3);
        operands.length = 0;
        break;
      }
      case "rcurveto": {
        const [dx1, dy1, dx2, dy2, dx3, dy3] = popNums(6);
        const ox = hasCurPt ? curPt.x : 0;
        const oy = hasCurPt ? curPt.y : 0;
        curveTo(ox + dx1, oy + dy1, ox + dx2, oy + dy2, ox + dx3, oy + dy3);
        operands.length = 0;
        break;
      }
      case "v":
      case "V": {
        const [x2, y2, x3, y3] = popNums(4);
        curveTo(curPt.x, curPt.y, x2, y2, x3, y3);
        operands.length = 0;
        break;
      }
      case "y":
      case "Y": {
        const [x1, y1, x3, y3] = popNums(4);
        curveTo(x1, y1, x3, y3, x3, y3);
        operands.length = 0;
        break;
      }
      case "arc": {
        const [cx, cy, r, a1, a2] = popNums(5);
        addArc(cx, cy, r, a1, a2, true);
        operands.length = 0;
        break;
      }
      case "arcn": {
        const [cx, cy, r, a1, a2] = popNums(5);
        addArc(cx, cy, r, a1, a2, false);
        operands.length = 0;
        break;
      }
      case "closepath":
        if (currentSub) currentSub.closed = true;
        operands.length = 0;
        break;
      case "fill":
      case "eofill":
      case "f":
        paintPath(true, false, true);
        operands.length = 0;
        break;
      case "F":
        paintPath(true, false, false);
        operands.length = 0;
        break;
      case "stroke":
      case "S":
        paintPath(false, true, false);
        operands.length = 0;
        break;
      case "s":
        paintPath(false, true, true);
        operands.length = 0;
        break;
      case "b":
        paintPath(true, true, true);
        operands.length = 0;
        break;
      case "B":
        paintPath(true, true, false);
        operands.length = 0;
        break;
      case "n":
      case "N":
      case "clip":
      case "eoclip":
        subpaths = [];
        currentSub = null;
        hasCurPt = false;
        operands.length = 0;
        break;
      case "*u":
        inCompound = true;
        compoundSubpaths = [];
        compoundStyle = null;
        operands.length = 0;
        break;
      case "*U":
        if (inCompound && compoundSubpaths.length > 0 && compoundStyle) {
          paths.push({
            id: uid("eps"),
            name: `EPS Compound ${++pathCounter}`,
            kind: "path",
            anchors: compoundSubpaths[0],
            subpaths: compoundSubpaths.length > 1 ? compoundSubpaths.slice(1) : undefined,
            closed: compoundClosed,
            style: compoundStyle,
            visible: true,
            locked: false
          });
        }
        inCompound = false;
        compoundSubpaths = [];
        compoundStyle = null;
        operands.length = 0;
        break;
      default:
        operands.length = 0;
        break;
    }
  }

  const docName = fileName ? documentNameFromFileName(fileName, "Imported EPS") : "Imported EPS";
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

  return { doc, paths };
}

// ===========================================================================
// FLATTENED EPS EXPORT (PostScript Level 2, ASCII85 + DCT/JPEG image)
// ===========================================================================

export interface EpsExportAnalysis {
  /** True when the user should be warned that a vector EPS may not carry everything. */
  shouldPromptFlatten: boolean;
  reasons: string[];
  hasBitmapNotebooks: boolean;
  /** Visible top-level Layers-panel entries (single objects and group folders). */
  layerCount: number;
}

/**
 * Inspect a document before EPS export. Vector EPS cannot embed Bitmap Notebook pixels,
 * and multi-layer artwork is safer to deliver flattened for print shops / cutters.
 */
export function analyzeEpsExport(doc: DraftlineDocument): EpsExportAnalysis {
  const reasons: string[] = [];
  const hasBitmapNotebooks = doc.paths.some((p) => p.visible && p.kind === "bitmap-notebook");
  if (hasBitmapNotebooks) {
    reasons.push("Bitmap Notebook pixels cannot be embedded in a vector-only EPS.");
  }

  const visibleLayers = buildLayerTree(doc.paths, doc.groupNames).filter((node) =>
    node.kind === "group" ? node.someVisible : node.path.visible
  );
  const layerCount = visibleLayers.length;
  if (layerCount > 1) {
    reasons.push(`The document has ${layerCount} visible layers.`);
  }

  const visible = doc.paths.filter((p) => p.visible);
  if (visible.some((p) => p.mesh)) {
    reasons.push("Gradient mesh fills are not supported by vector EPS.");
  }
  if (visible.some((p) => p.style.opacity < 0.999)) {
    reasons.push("Object opacity / transparency is not supported by vector EPS.");
  }
  if (visible.some((p) => p.fillGradient && p.fillGradient.stops.length > 1)) {
    reasons.push("Gradient fills are exported as a single flat color in vector EPS.");
  }

  return {
    shouldPromptFlatten: hasBitmapNotebooks || layerCount > 1 || reasons.length > 0,
    reasons,
    hasBitmapNotebooks,
    layerCount
  };
}

const ASCII85_LINE = 76;

/** Standard PostScript ASCII85 encoding (with 'z' for zero groups), '~>' EOD, wrapped lines. */
export function encodeAscii85(bytes: Uint8Array): string {
  let out = "";
  const n = bytes.length;
  for (let i = 0; i < n; i += 4) {
    const remaining = n - i;
    const count = Math.min(4, remaining);
    let value = 0;
    for (let k = 0; k < 4; k++) {
      const b = k < count ? bytes[i + k] : 0;
      value = value * 256 + b;
    }
    if (count === 4 && value === 0) {
      out += "z";
      continue;
    }
    const chars = new Array<number>(5);
    let v = value;
    for (let k = 4; k >= 0; k--) {
      chars[k] = v % 85;
      v = Math.floor(v / 85);
    }
    for (let k = 0; k < count + 1; k++) {
      out += String.fromCharCode(chars[k] + 33);
    }
  }
  out += "~>";

  const lines: string[] = [];
  for (let i = 0; i < out.length; i += ASCII85_LINE) {
    lines.push(out.slice(i, i + ASCII85_LINE));
  }
  return lines.join("\n");
}

export interface FlattenedEpsRaster {
  jpegBytes: Uint8Array;
  widthPx: number;
  heightPx: number;
  dpi: number;
}

/** Write an EPSF-3.0 (LanguageLevel 2) file containing one flattened DeviceRGB JPEG image. */
export function exportFlattenedEps(doc: DraftlineDocument, raster: FlattenedEpsRaster): string {
  const wPt = Math.max(1, doc.artboard.width * PX_TO_PT);
  const hPt = Math.max(1, doc.artboard.height * PX_TO_PT);
  const title = (doc.name || "Untitled Artwork").replace(/[\r\n]+/g, " ");
  const w = Math.max(1, Math.round(raster.widthPx));
  const h = Math.max(1, Math.round(raster.heightPx));

  const lines: string[] = [
    "%!PS-Adobe-3.0 EPSF-3.0",
    "%%Creator: LUMINA",
    `%%Title: ${title}`,
    `%%BoundingBox: 0 0 ${Math.ceil(wPt)} ${Math.ceil(hPt)}`,
    `%%HiResBoundingBox: 0 0 ${fmt(wPt)} ${fmt(hPt)}`,
    "%%LanguageLevel: 2",
    `%%LUMINAFlattened: ${w} x ${h} px @ ${Math.round(raster.dpi)} DPI (JPEG)`,
    "%%EndComments",
    "gsave",
    "/DeviceRGB setcolorspace",
    `${fmt(wPt)} ${fmt(hPt)} scale`,
    "/LuminaImageDict 8 dict def",
    "LuminaImageDict begin",
    "  /ImageType 1 def",
    `  /Width ${w} def`,
    `  /Height ${h} def`,
    "  /BitsPerComponent 8 def",
    "  /Decode [0 1 0 1 0 1] def",
    `  /ImageMatrix [${w} 0 0 -${h} 0 ${h}] def`,
    "  /DataSource currentfile /ASCII85Decode filter /DCTDecode filter def",
    "end",
    "LuminaImageDict image",
    encodeAscii85(raster.jpegBytes),
    "grestore",
    "%%Trailer",
    "%%EOF"
  ];
  return lines.join("\n") + "\n";
}
