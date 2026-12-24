import * as opentype from "opentype.js";
import type {
  AnchorPoint,
  ShapeStyle,
  TextData,
  TextFontWeight,
  Vec2,
  VectorPath
} from "../types/document";
import { OFFLINE_FONTS } from "./fontData";
import { uid } from "./math";

export interface FontFamilyOption {
  id: string;
  label: string;
  cssFamily: string;
  offlineTable: string;
  custom?: boolean;
  lazy?: boolean;
  source?: "builtin" | "custom" | "folder";
}

export const BUILTIN_FONT_FAMILIES: FontFamilyOption[] = [
  {
    id: "sans",
    label: "Geometric Sans",
    cssFamily: '"Liberation Sans", "Segoe UI", "Helvetica Neue", Arial, sans-serif',
    offlineTable: "sans",
    source: "builtin"
  },
  {
    id: "display",
    label: "Bold Display",
    cssFamily: '"Liberation Sans", "Arial Black", "Impact", sans-serif',
    offlineTable: "sans-bold",
    source: "builtin"
  },
  {
    id: "serif",
    label: "Editorial Serif",
    cssFamily: '"Liberation Serif", Georgia, "Times New Roman", serif',
    offlineTable: "serif",
    source: "builtin"
  },
  {
    id: "mono",
    label: "Technical Mono",
    cssFamily: '"Liberation Mono", Consolas, "Courier New", monospace',
    offlineTable: "mono",
    source: "builtin"
  }
];

interface LoadedCustomFont {
  option: FontFamilyOption;
  font: opentype.Font;
}

interface LazyFontEntry {
  option: FontFamilyOption;
  loader: () => Promise<ArrayBuffer>;
}

const customFonts = new Map<string, LoadedCustomFont>();
const lazyFonts = new Map<string, LazyFontEntry>();
const inFlightLoads = new Map<string, Promise<boolean>>();

export function getAllFontFamilies(): FontFamilyOption[] {
  const seen = new Set<string>();
  const out: FontFamilyOption[] = [];
  for (const b of BUILTIN_FONT_FAMILIES) {
    seen.add(b.id);
    out.push(b);
  }
  for (const c of customFonts.values()) {
    if (!seen.has(c.option.id)) {
      seen.add(c.option.id);
      out.push(c.option);
    }
  }
  for (const l of lazyFonts.values()) {
    if (!seen.has(l.option.id)) {
      seen.add(l.option.id);
      out.push(l.option);
    }
  }
  return out;
}

export function getFontCssFamily(fontFamilyId: string): string {
  const custom = customFonts.get(fontFamilyId);
  if (custom) return custom.option.cssFamily;
  const lazy = lazyFonts.get(fontFamilyId);
  if (lazy) return lazy.option.cssFamily;
  const builtin = BUILTIN_FONT_FAMILIES.find((f) => f.id === fontFamilyId);
  return builtin ? builtin.cssFamily : BUILTIN_FONT_FAMILIES[0].cssFamily;
}

export function isFontLoaded(fontFamilyId: string): boolean {
  if (BUILTIN_FONT_FAMILIES.some((f) => f.id === fontFamilyId)) return true;
  return customFonts.has(fontFamilyId);
}

/**
 * Register a folder-discovered font lazily without reading or parsing its bytes yet.
 * Bytes are only loaded and parsed on first selection via ensureFontLoaded().
 */
export function registerLazyFont(entry: {
  id: string;
  label: string;
  loader: () => Promise<ArrayBuffer>;
}): FontFamilyOption {
  const existing = customFonts.get(entry.id);
  if (existing) return existing.option;

  const option: FontFamilyOption = {
    id: entry.id,
    label: entry.label,
    cssFamily: `"${entry.label.replace(/"/g, "")}", sans-serif`,
    offlineTable: "sans",
    custom: true,
    lazy: true,
    source: "folder"
  };
  lazyFonts.set(entry.id, { option, loader: entry.loader });
  return option;
}

/** Clear all unloaded lazy folder font entries (e.g. before re-scanning a folder). */
export function clearLazyFonts(): void {
  lazyFonts.clear();
}

async function parseAndStoreCustomFont(
  id: string,
  fileName: string,
  buffer: ArrayBuffer,
  source: "custom" | "folder"
): Promise<FontFamilyOption> {
  const font = opentype.parse(buffer);
  const rawName =
    font.names?.fullName?.en ||
    font.names?.fontFamily?.en ||
    fileName.replace(/\.(ttf|otf|woff)$/i, "");
  const cssFamily = `"${rawName.replace(/"/g, "")}", sans-serif`;

  if (typeof FontFace !== "undefined" && typeof document !== "undefined" && document.fonts) {
    try {
      const face = new FontFace(rawName, buffer);
      await face.load();
      document.fonts.add(face);
    } catch {
      // Fallback to opentype outlines even if browser FontFace fails
    }
  }

  const option: FontFamilyOption = {
    id,
    label: rawName,
    cssFamily,
    offlineTable: "sans",
    custom: true,
    lazy: false,
    source
  };
  customFonts.set(id, { option, font });
  lazyFonts.delete(id);
  return option;
}

/**
 * Ensure a font (especially a lazy folder font) is parsed and ready for Canvas & Convert to Outlines.
 */
export async function ensureFontLoaded(fontFamilyId: string): Promise<boolean> {
  if (isFontLoaded(fontFamilyId)) return true;
  const lazy = lazyFonts.get(fontFamilyId);
  if (!lazy) return false;

  const existing = inFlightLoads.get(fontFamilyId);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const buf = await lazy.loader();
      await parseAndStoreCustomFont(fontFamilyId, lazy.option.label, buf, "folder");
      return true;
    } catch {
      return false;
    } finally {
      inFlightLoads.delete(fontFamilyId);
    }
  })();

  inFlightLoads.set(fontFamilyId, promise);
  return promise;
}

/**
 * Load a local .ttf / .otf font file completely offline via opentype.js
 * and register it for both Canvas preview (@font-face via Blob URL) and Convert to Outlines.
 */
export async function registerCustomFont(
  fileName: string,
  buffer: ArrayBuffer
): Promise<FontFamilyOption> {
  const id = "custom-" + uid("font");
  return parseAndStoreCustomFont(id, fileName, buffer, "custom");
}

export const PT_TO_PX = 96 / 72;

export function getTextPixelSize(text: TextData): number {
  return Math.max(4, text.fontSize * PT_TO_PX);
}

function resolveOfflineTable(fontFamily: string, fontWeight: TextFontWeight) {
  if (fontFamily === "display" || (fontFamily === "sans" && fontWeight >= 700)) {
    return OFFLINE_FONTS["sans-bold"];
  }
  if (fontFamily === "serif") return OFFLINE_FONTS["serif"];
  if (fontFamily === "mono") return OFFLINE_FONTS["mono"];
  return OFFLINE_FONTS["sans"];
}

/** Compute per-character advance widths (in artboard px) for a single line of text. */
export function measureLineAdvances(text: TextData, line: string): number[] {
  const fontPx = getTextPixelSize(text);
  const extraAdvancePx = ((text.tracking + text.kerning) / 1000) * fontPx;
  const custom = customFonts.get(text.fontFamily);
  const advances: number[] = [];

  if (custom) {
    const f = custom.font;
    const scale = fontPx / f.unitsPerEm;
    for (let i = 0; i < line.length; i++) {
      const g = f.charToGlyph(line[i]);
      let adv = (g.advanceWidth ?? f.unitsPerEm * 0.5) * scale;
      if (i < line.length - 1) {
        const nextG = f.charToGlyph(line[i + 1]);
        adv += f.getKerningValue(g, nextG) * scale + extraAdvancePx;
      }
      advances.push(adv);
    }
  } else {
    const table = resolveOfflineTable(text.fontFamily, text.fontWeight);
    const scale = fontPx / 1000;
    for (let i = 0; i < line.length; i++) {
      const entry = table.glyphs[line[i]] ?? table.glyphs[" "] ?? [500, ""];
      let adv = entry[0] * scale;
      if (i < line.length - 1) {
        adv += extraAdvancePx;
      }
      advances.push(adv);
    }
  }
  return advances;
}

/** Measure unrotated, unscaled local bounding box of a TextData block in artboard px. */
export function measureTextLocalBox(text: TextData): {
  width: number;
  height: number;
  ascent: number;
  lineHeight: number;
} {
  const fontPx = getTextPixelSize(text);
  const lines = (text.content || " ").split("\n");
  const lineHeight = fontPx * 1.22;

  const custom = customFonts.get(text.fontFamily);
  let maxWidth = fontPx * 0.6;
  let ascent = fontPx * 0.82;

  if (custom) {
    const f = custom.font;
    ascent = f.ascender * (fontPx / f.unitsPerEm);
  } else {
    const table = resolveOfflineTable(text.fontFamily, text.fontWeight);
    ascent = table.ascender * (fontPx / 1000);
  }

  for (const line of lines) {
    const adv = measureLineAdvances(text, line);
    const w = adv.reduce((acc, v) => acc + v, 0);
    if (w > maxWidth) maxWidth = w;
  }

  return {
    width: Math.max(fontPx * 0.5, maxWidth),
    height: Math.max(lineHeight, lines.length * lineHeight),
    ascent,
    lineHeight
  };
}

// --- Type on Path Arc-Length Parameterization ---

export interface ArcLengthTable {
  pts: Vec2[];
  lengths: number[];
  totalLength: number;
}

function evalCubicPt(p0: Vec2, c1: Vec2, c2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const u2 = u * u;
  const u3 = u2 * u;
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: u3 * p0.x + 3 * u2 * t * c1.x + 3 * u * t2 * c2.x + t3 * p3.x,
    y: u3 * p0.y + 3 * u2 * t * c1.y + 3 * u * t2 * c2.y + t3 * p3.y
  };
}

/** Build a dense cumulative arc-length table for any cubic Bezier anchor sequence. */
export function buildPathArcTable(
  anchors: AnchorPoint[],
  closed: boolean,
  stepsPerSeg = 36
): ArcLengthTable {
  const pts: Vec2[] = [];
  const lengths: number[] = [];
  const n = anchors.length;
  if (n < 2) {
    return { pts, lengths, totalLength: 0 };
  }

  const segCount = closed ? n : n - 1;
  let total = 0;

  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % n];
    const c1 = a.outHandle ?? { x: a.x, y: a.y };
    const c2 = b.inHandle ?? { x: b.x, y: b.y };

    const startStep = i === 0 ? 0 : 1;
    for (let s = startStep; s <= stepsPerSeg; s++) {
      const t = s / stepsPerSeg;
      const pt = evalCubicPt(a, c1, c2, b, t);
      if (pts.length > 0) {
        const prev = pts[pts.length - 1];
        total += Math.hypot(pt.x - prev.x, pt.y - prev.y);
      }
      pts.push(pt);
      lengths.push(total);
    }
  }

  return { pts, lengths, totalLength: total };
}

/**
 * Sample position and tangent angle (radians) at a given arc-length distance along a path.
 * When flip === true, traverses in reverse so glyphs sit upright on the opposite/inner side.
 */
export function samplePointAtDistance(
  table: ArcLengthTable,
  distance: number,
  closed: boolean,
  flip: boolean
): { point: Vec2; angle: number } | null {
  const total = table.totalLength;
  if (table.pts.length < 2 || total <= 1e-4) return null;

  let d = flip ? total - distance : distance;
  if (closed) {
    d = ((d % total) + total) % total;
  } else {
    if (d < 0 || d > total) return null;
  }

  // Binary search in cumulative lengths
  let lo = 0;
  let hi = table.lengths.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (table.lengths[mid] <= d) lo = mid;
    else hi = mid;
  }

  const l0 = table.lengths[lo];
  const l1 = table.lengths[hi];
  const span = l1 - l0;
  const frac = span > 1e-6 ? (d - l0) / span : 0;
  const p0 = table.pts[lo];
  const p1 = table.pts[hi];

  const point: Vec2 = {
    x: p0.x + (p1.x - p0.x) * frac,
    y: p0.y + (p1.y - p0.y) * frac
  };

  let dx = p1.x - p0.x;
  let dy = p1.y - p0.y;
  if (Math.hypot(dx, dy) < 1e-6 && hi + 1 < table.pts.length) {
    dx = table.pts[hi + 1].x - p0.x;
    dy = table.pts[hi + 1].y - p0.y;
  }
  const angle = flip ? Math.atan2(-dy, -dx) : Math.atan2(dy, dx);
  return { point, angle };
}

function transformLocalPoint(text: TextData, lx: number, ly: number): Vec2 {
  const sx = lx * text.scaleX;
  const sy = ly * text.scaleY;
  const cos = Math.cos(text.rotation);
  const sin = Math.sin(text.rotation);
  return {
    x: text.x + sx * cos - sy * sin,
    y: text.y + sx * sin + sy * cos
  };
}

/** Build the 4-corner bounding-box anchors for a text node so Select/Transform/Guides work seamlessly. */
export function buildTextBoundsAnchors(text: TextData): AnchorPoint[] {
  if (text.textOnPath && text.textOnPath.anchors.length >= 2) {
    const table = buildPathArcTable(text.textOnPath.anchors, text.textOnPath.closed, 16);
    const pad = getTextPixelSize(text) * 0.95;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const pt of table.pts) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    if (!Number.isFinite(minX)) {
      minX = text.x;
      minY = text.y;
      maxX = text.x + 100;
      maxY = text.y + 40;
    }
    const corners = [
      { x: minX - pad, y: minY - pad },
      { x: maxX + pad, y: minY - pad },
      { x: maxX + pad, y: maxY + pad },
      { x: minX - pad, y: maxY + pad }
    ];
    return corners.map((pt) => ({
      id: uid("a"),
      x: pt.x,
      y: pt.y,
      inHandle: null,
      outHandle: null,
      mode: "corner"
    }));
  }

  const { width, height } = measureTextLocalBox(text);
  const corners = [
    transformLocalPoint(text, 0, 0),
    transformLocalPoint(text, width, 0),
    transformLocalPoint(text, width, height),
    transformLocalPoint(text, 0, height)
  ];
  return corners.map((pt) => ({
    id: uid("a"),
    x: pt.x,
    y: pt.y,
    inHandle: null,
    outHandle: null,
    mode: "corner"
  }));
}

export function createDefaultTextData(x: number, y: number, content = "Lorem ipsum"): TextData {
  return {
    content,
    fontFamily: "sans",
    fontSize: 48,
    fontWeight: 700,
    fontStyle: "normal",
    tracking: 0,
    kerning: 0,
    x,
    y,
    rotation: 0,
    scaleX: 1,
    scaleY: 1
  };
}

export function createTextPath(
  x: number,
  y: number,
  style: ShapeStyle,
  overrides?: Partial<TextData>,
  name?: string
): VectorPath {
  const text: TextData = {
    ...createDefaultTextData(x, y),
    ...overrides
  };
  const label = name ?? (text.content.trim().slice(0, 18) || "Text");
  return {
    id: uid("text"),
    name: label,
    kind: "text",
    anchors: buildTextBoundsAnchors(text),
    closed: true,
    style: {
      ...style,
      fill: style.fill ?? "#0f172a"
    },
    visible: true,
    locked: false,
    text
  };
}

/** Create a Type-on-Path text object flowing along a copy of an existing vector path. */
export function createTextOnPath(
  guidePath: VectorPath,
  style: ShapeStyle,
  overrides?: Partial<TextData>,
  name?: string
): VectorPath {
  const clonedAnchors: AnchorPoint[] = guidePath.anchors.map((a) => ({
    ...a,
    id: uid("a"),
    inHandle: a.inHandle ? { ...a.inHandle } : null,
    outHandle: a.outHandle ? { ...a.outHandle } : null
  }));
  const origin = clonedAnchors[0] ?? { x: 100, y: 100 };
  const text: TextData = {
    ...createDefaultTextData(origin.x, origin.y, "Lorem ipsum"),
    ...overrides,
    textOnPath: {
      anchors: clonedAnchors,
      closed: guidePath.closed,
      pathOffset: overrides?.textOnPath?.pathOffset ?? 0,
      flipPath: overrides?.textOnPath?.flipPath ?? false
    }
  };
  const label = name ?? (text.content.trim().slice(0, 18) || "Type on Path");
  return {
    id: uid("text"),
    name: label,
    kind: "text",
    anchors: buildTextBoundsAnchors(text),
    closed: true,
    style: {
      ...style,
      fill: style.fill ?? "#0f172a"
    },
    visible: true,
    locked: false,
    text
  };
}

export function updateTextPathData(path: VectorPath, patch: Partial<TextData>): VectorPath {
  if (path.kind !== "text" || !path.text) return path;
  const nextText: TextData = { ...path.text, ...patch };
  return {
    ...path,
    name: patch.content !== undefined ? patch.content.trim().slice(0, 18) || "Text" : path.name,
    text: nextText,
    anchors: buildTextBoundsAnchors(nextText)
  };
}

// --- Offline Glyph Outline Parsing & Cubic Conversion ---

interface RawContour {
  anchors: AnchorPoint[];
  closed: boolean;
}

function quadToCubicHandles(p0: Vec2, q: Vec2, p3: Vec2): { c1: Vec2; c2: Vec2 } {
  return {
    c1: { x: p0.x + (2 / 3) * (q.x - p0.x), y: p0.y + (2 / 3) * (q.y - p0.y) },
    c2: { x: p3.x + (2 / 3) * (q.x - p3.x), y: p3.y + (2 / 3) * (q.y - p3.y) }
  };
}

interface ParsedCmd {
  type: "M" | "L" | "Q" | "C" | "Z";
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

function parseCompactCommands(str: string): ParsedCmd[] {
  const cmds: ParsedCmd[] = [];
  const re = /([MLQCZ])([^MLQCZ]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(str)) !== null) {
    const type = m[1] as ParsedCmd["type"];
    if (type === "Z") {
      cmds.push({ type: "Z" });
      continue;
    }
    const nums = m[2].split(",").map(Number);
    if (type === "M" || type === "L") {
      cmds.push({ type, x: nums[0], y: nums[1] });
    } else if (type === "Q") {
      cmds.push({ type, x1: nums[0], y1: nums[1], x: nums[2], y: nums[3] });
    } else if (type === "C") {
      cmds.push({ type, x1: nums[0], y1: nums[1], x2: nums[2], y2: nums[3], x: nums[4], y: nums[5] });
    }
  }
  return cmds;
}

function commandsToContours(
  cmds: ParsedCmd[],
  mapPt: (gx: number, gy: number) => Vec2
): RawContour[] {
  const contours: RawContour[] = [];
  let current: AnchorPoint[] = [];

  const finishContour = (closed: boolean) => {
    if (current.length >= 2) {
      // If last anchor duplicates first anchor on a closed contour, merge its inHandle into first
      if (closed && current.length > 2) {
        const first = current[0];
        const last = current[current.length - 1];
        if (Math.hypot(first.x - last.x, first.y - last.y) < 0.05) {
          first.inHandle = last.inHandle;
          current.pop();
        }
      }
      contours.push({ anchors: current, closed });
    }
    current = [];
  };

  for (const cmd of cmds) {
    if (cmd.type === "M") {
      if (current.length > 0) finishContour(false);
      const p = mapPt(cmd.x!, cmd.y!);
      current.push({
        id: uid("a"),
        x: p.x,
        y: p.y,
        inHandle: null,
        outHandle: null,
        mode: "corner"
      });
    } else if (cmd.type === "L") {
      if (current.length === 0) continue;
      const p = mapPt(cmd.x!, cmd.y!);
      const prev = current[current.length - 1];
      if (Math.hypot(p.x - prev.x, p.y - prev.y) < 1e-4) continue;
      current.push({
        id: uid("a"),
        x: p.x,
        y: p.y,
        inHandle: null,
        outHandle: null,
        mode: "corner"
      });
    } else if (cmd.type === "Q") {
      if (current.length === 0) continue;
      const prev = current[current.length - 1];
      const p0 = { x: prev.x, y: prev.y };
      const q = mapPt(cmd.x1!, cmd.y1!);
      const p3 = mapPt(cmd.x!, cmd.y!);
      const { c1, c2 } = quadToCubicHandles(p0, q, p3);
      prev.outHandle = c1;
      current.push({
        id: uid("a"),
        x: p3.x,
        y: p3.y,
        inHandle: c2,
        outHandle: null,
        mode: "smooth"
      });
    } else if (cmd.type === "C") {
      if (current.length === 0) continue;
      const prev = current[current.length - 1];
      const c1 = mapPt(cmd.x1!, cmd.y1!);
      const c2 = mapPt(cmd.x2!, cmd.y2!);
      const p3 = mapPt(cmd.x!, cmd.y!);
      prev.outHandle = c1;
      current.push({
        id: uid("a"),
        x: p3.x,
        y: p3.y,
        inHandle: c2,
        outHandle: null,
        mode: "smooth"
      });
    } else if (cmd.type === "Z") {
      finishContour(true);
    }
  }
  if (current.length > 0) finishContour(true);
  // Sort contours largest-area-first so the outer shell is always primary (contours[0])
  if (contours.length > 1) {
    const areaOf = (anchors: AnchorPoint[]): number => {
      const n = anchors.length;
      if (n < 3) return 0;
      const pts: Vec2[] = [];
      for (let i = 0; i < n; i++) {
        const a = anchors[i];
        const b = anchors[(i + 1) % n];
        if (a.outHandle || b.inHandle) {
          const p0 = { x: a.x, y: a.y };
          const p1 = a.outHandle ?? p0;
          const p3 = { x: b.x, y: b.y };
          const p2 = b.inHandle ?? p3;
          for (let s = 0; s < 8; s++) pts.push(evalCubicPt(p0, p1, p2, p3, s / 8));
        } else {
          pts.push({ x: a.x, y: a.y });
        }
      }
      let sum = 0;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const q = pts[(i + 1) % pts.length];
        sum += p.x * q.y - q.x * p.y;
      }
      return Math.abs(sum) * 0.5;
    };
    contours.sort((a, b) => areaOf(b.anchors) - areaOf(a.anchors));
  }
  return contours;
}

function getGlyphCommandsAndAdvance(
  text: TextData,
  line: string,
  index: number,
  fontPx: number,
  extraAdvancePx: number,
  custom: LoadedCustomFont | undefined
): { cmds: ParsedCmd[]; advancePx: number; glyphWidthPx: number } {
  const ch = line[index];
  if (custom) {
    const f = custom.font;
    const scale = fontPx / f.unitsPerEm;
    const g = f.charToGlyph(ch);
    const glyphWidthPx = (g.advanceWidth ?? f.unitsPerEm * 0.5) * scale;
    let advancePx = glyphWidthPx;
    if (index < line.length - 1) {
      const nextG = f.charToGlyph(line[index + 1]);
      advancePx += f.getKerningValue(g, nextG) * scale + extraAdvancePx;
    }
    const gp = g.getPath(0, 0, fontPx);
    return { cmds: gp.commands as ParsedCmd[], advancePx, glyphWidthPx };
  }

  const table = resolveOfflineTable(text.fontFamily, text.fontWeight);
  const entry = table.glyphs[ch] ?? table.glyphs[" "] ?? [500, ""];
  const scale = fontPx / 1000;
  const glyphWidthPx = entry[0] * scale;
  const advancePx = glyphWidthPx + (index < line.length - 1 ? extraAdvancePx : 0);
  let cmds: ParsedCmd[] = [];
  if (entry[1]) {
    cmds = parseCompactCommands(entry[1]).map((c) => ({
      ...c,
      x: c.x !== undefined ? c.x * scale : undefined,
      y: c.y !== undefined ? c.y * scale : undefined,
      x1: c.x1 !== undefined ? c.x1 * scale : undefined,
      y1: c.y1 !== undefined ? c.y1 * scale : undefined,
      x2: c.x2 !== undefined ? c.x2 * scale : undefined,
      y2: c.y2 !== undefined ? c.y2 * scale : undefined
    }));
  }
  return { cmds, advancePx, glyphWidthPx };
}

/**
 * Convert a Text VectorPath (straight or Type on Path) into real, editable cubic Bezier VectorPath outlines
 * grouped together so they move as one word while each letter is editable in Direct Select.
 * Runs 100% offline using embedded Liberation glyph tables or a loaded custom .ttf/.otf font.
 */
export function convertTextToOutlines(path: VectorPath): VectorPath[] {
  if (path.kind !== "text" || !path.text) return [path];
  const text = path.text;
  const fontPx = getTextPixelSize(text);
  const { ascent, lineHeight } = measureTextLocalBox(text);
  const extraAdvancePx = ((text.tracking + text.kerning) / 1000) * fontPx;
  const italicShear = text.fontStyle === "italic" ? -0.21 : 0;

  const groupId = uid("grp");
  const groupIds = [groupId, ...(path.groupIds ?? [])];
  const resultPaths: VectorPath[] = [];
  const custom = customFonts.get(text.fontFamily);

  // Curved Type on Path outlining
  if (text.textOnPath && text.textOnPath.anchors.length >= 2) {
    const top = text.textOnPath;
    const table = buildPathArcTable(top.anchors, top.closed, 40);
    if (table.totalLength > 1e-4) {
      const startDist = (top.pathOffset / 100) * table.totalLength;
      const flatLine = (text.content || "").replace(/\r?\n/g, " ");
      let cursorX = 0;

      for (let i = 0; i < flatLine.length; i++) {
        const ch = flatLine[i];
        const { cmds, advancePx, glyphWidthPx } = getGlyphCommandsAndAdvance(
          text,
          flatLine,
          i,
          fontPx,
          extraAdvancePx,
          custom
        );

        const midDist = startDist + cursorX + glyphWidthPx * 0.5;
        const sample = samplePointAtDistance(table, midDist, top.closed, top.flipPath);

        if (sample && cmds.length > 0) {
          const cos = Math.cos(sample.angle);
          const sin = Math.sin(sample.angle);
          const mapPt = (gx: number, gy: number): Vec2 => {
            const localX = gx - glyphWidthPx * 0.5 + gy * italicShear;
            const localY = gy;
            return {
              x: sample.point.x + localX * cos - localY * sin,
              y: sample.point.y + localX * sin + localY * cos
            };
          };
          const contours = commandsToContours(cmds, mapPt);
          if (contours.length > 0) {
            resultPaths.push({
              id: uid("glyph"),
              name: `Glyph "${ch}"`,
              kind: "path",
              anchors: contours[0].anchors,
              subpaths: contours.length > 1 ? contours.slice(1).map((c) => c.anchors) : undefined,
              closed: true,
              style: { ...path.style },
              visible: path.visible,
              locked: path.locked,
              groupIds
            });
          }
        }
        cursorX += advancePx;
      }
      return resultPaths;
    }
  }

  // Standard straight text outlining
  const lines = (text.content || "").split("\n");
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const baselineY = ascent + lineIdx * lineHeight;
    let cursorX = 0;

    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const { cmds, advancePx } = getGlyphCommandsAndAdvance(
        text,
        line,
        i,
        fontPx,
        extraAdvancePx,
        custom
      );

      if (cmds.length > 0) {
        const mapPt = (gx: number, gy: number): Vec2 => {
          const shearedX = gx + gy * italicShear;
          return transformLocalPoint(text, cursorX + shearedX, baselineY + gy);
        };
        const contours = commandsToContours(cmds, mapPt);
        if (contours.length > 0) {
          resultPaths.push({
            id: uid("glyph"),
            name: `Glyph "${ch}"`,
            kind: "path",
            anchors: contours[0].anchors,
            subpaths: contours.length > 1 ? contours.slice(1).map((c) => c.anchors) : undefined,
            closed: true,
            style: { ...path.style },
            visible: path.visible,
            locked: path.locked,
            groupIds
          });
        }
      }

      cursorX += advancePx;
    }
  }

  return resultPaths;
}
