import type { AnchorPoint, ShapeStyle, StrokeCap, StrokeJoin, Vec2, VectorPath } from "../types/document";
import { evalCubic, uid } from "./math";

// ---------------------------------------------------------------------------
// 2D Affine Matrix [a, b, c, d, e, f]  (SVG column-major: x' = a*x + c*y + e, y' = b*x + d*y + f)
// ---------------------------------------------------------------------------
type Mat2D = [number, number, number, number, number, number];

const IDENTITY: Mat2D = [1, 0, 0, 1, 0, 0];

function mulMat(m1: Mat2D, m2: Mat2D): Mat2D {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1
  ];
}

function applyMat(m: Mat2D, pt: Vec2): Vec2 {
  return {
    x: m[0] * pt.x + m[2] * pt.y + m[4],
    y: m[1] * pt.x + m[3] * pt.y + m[5]
  };
}

function matAvgScale(m: Mat2D): number {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  return (sx + sy) * 0.5 || 1;
}

export function parseSvgTransform(str: string | null | undefined): Mat2D {
  if (!str) return IDENTITY;
  let result: Mat2D = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(str)) !== null) {
    const fn = m[1].toLowerCase();
    const nums = (m[2].match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    let local: Mat2D = IDENTITY;
    if (fn === "matrix" && nums.length >= 6) {
      local = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
    } else if (fn === "translate") {
      local = [1, 0, 0, 1, nums[0] ?? 0, nums[1] ?? 0];
    } else if (fn === "scale") {
      const sx = nums[0] ?? 1;
      const sy = nums.length >= 2 ? nums[1] : sx;
      local = [sx, 0, 0, sy, 0, 0];
    } else if (fn === "rotate") {
      const rad = ((nums[0] ?? 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (nums.length >= 3) {
        const cx = nums[1];
        const cy = nums[2];
        local = mulMat(mulMat([1, 0, 0, 1, cx, cy], [cos, sin, -sin, cos, 0, 0]), [1, 0, 0, 1, -cx, -cy]);
      } else {
        local = [cos, sin, -sin, cos, 0, 0];
      }
    } else if (fn === "skewx") {
      const rad = ((nums[0] ?? 0) * Math.PI) / 180;
      local = [1, 0, Math.tan(rad), 1, 0, 0];
    } else if (fn === "skewy") {
      const rad = ((nums[0] ?? 0) * Math.PI) / 180;
      local = [1, Math.tan(rad), 0, 1, 0, 0];
    }
    result = mulMat(result, local);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Lightweight XML node tree (uses browser DOMParser when available, fallback parser in Node/Vitest)
// ---------------------------------------------------------------------------
interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

function domElementToNode(el: Element): XmlNode {
  const attrs: Record<string, string> = {};
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    attrs[a.name] = a.value;
  }
  const children: XmlNode[] = [];
  for (let i = 0; i < el.children.length; i++) {
    children.push(domElementToNode(el.children[i]));
  }
  return { tag: el.tagName.toLowerCase().replace(/^.*:/, ""), attrs, children };
}

function parseXmlFallback(xml: string): XmlNode | null {
  // Strip XML declaration, DOCTYPE, comments
  const cleaned = xml
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<![\s\S]*?>/g, "");
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  const tagRe = /<\s*(\/?)\s*([a-zA-Z0-9_:-]+)([^>]*?)(\/?)\s*>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(cleaned)) !== null) {
    const isClose = m[1] === "/";
    const tag = m[2].toLowerCase().replace(/^.*:/, "");
    const attrStr = m[3] ?? "";
    const selfClose = m[4] === "/";

    if (isClose) {
      while (stack.length > 0 && stack[stack.length - 1].tag !== tag) stack.pop();
      stack.pop();
      continue;
    }

    const attrs: Record<string, string> = {};
    const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrStr)) !== null) {
      attrs[am[1]] = am[2] ?? am[3] ?? "";
    }

    const node: XmlNode = { tag, attrs, children: [] };
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else if (!root) {
      root = node;
    }
    if (!selfClose) {
      stack.push(node);
    }
  }
  return root;
}

function parseSvgTree(svgText: string): XmlNode | null {
  if (typeof DOMParser !== "undefined") {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(svgText, "image/svg+xml");
      const rootEl = doc.documentElement;
      if (rootEl && rootEl.tagName.toLowerCase() !== "parsererror") {
        return domElementToNode(rootEl);
      }
    } catch {
      // Fallback below
    }
  }
  return parseXmlFallback(svgText);
}

// ---------------------------------------------------------------------------
// Color & Style parsing
// ---------------------------------------------------------------------------
const NAMED_COLORS: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  cyan: "#00ffff",
  magenta: "#ff00ff",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  maroon: "#800000",
  olive: "#808000",
  lime: "#00ff00",
  aqua: "#00ffff",
  teal: "#008080",
  navy: "#000080",
  fuchsia: "#ff00ff",
  purple: "#800080",
  orange: "#ffa500",
  brown: "#a52a2a",
  pink: "#ffc0cb",
  gold: "#ffd700"
};

function parseSvgColor(raw: string | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (s === "none" || s === "transparent") return null;
  if (s.startsWith("#")) {
    if (s.length === 4) {
      return "#" + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    }
    return s.slice(0, 7);
  }
  if (NAMED_COLORS[s]) return NAMED_COLORS[s];
  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (rgb) {
    const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
    return "#" + toHex(Number(rgb[1])) + toHex(Number(rgb[2])) + toHex(Number(rgb[3]));
  }
  return undefined;
}

function parseInlineStyle(styleAttr: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!styleAttr) return out;
  for (const part of styleAttr.split(";")) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function parseLengthPx(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const m = raw.trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|in|mm|cm|pt|pc|%)?$/i);
  if (!m) return fallback;
  const val = Number(m[1]);
  const unit = (m[2] ?? "px").toLowerCase();
  switch (unit) {
    case "in": return val * 96;
    case "mm": return (val / 25.4) * 96;
    case "cm": return (val / 2.54) * 96;
    case "pt": return val * (96 / 72);
    case "pc": return val * 16;
    default: return val;
  }
}

interface InheritedStyle {
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  strokeCap: StrokeCap;
  strokeJoin: StrokeJoin;
  opacity: number;
  hidden: boolean;
}

const DEFAULT_INHERITED_STYLE: InheritedStyle = {
  fill: "#000000",
  stroke: null,
  strokeWidth: 1,
  strokeCap: "butt",
  strokeJoin: "miter",
  opacity: 1,
  hidden: false
};

function resolveNodeStyle(node: XmlNode, parent: InheritedStyle, scaleFactor: number): InheritedStyle {
  const inline = parseInlineStyle(node.attrs.style);
  const get = (k: string) => inline[k] ?? node.attrs[k];

  const display = get("display")?.trim().toLowerCase();
  const visibility = get("visibility")?.trim().toLowerCase();
  const hidden = parent.hidden || display === "none" || visibility === "hidden";

  const parsedFill = parseSvgColor(get("fill"));
  const parsedStroke = parseSvgColor(get("stroke"));
  const fill = parsedFill !== undefined ? parsedFill : parent.fill;
  const stroke = parsedStroke !== undefined ? parsedStroke : parent.stroke;

  const rawSw = get("stroke-width");
  const strokeWidth = rawSw !== undefined ? Math.max(0.25, parseLengthPx(rawSw, 1) * scaleFactor) : parent.strokeWidth;

  const capRaw = get("stroke-linecap")?.trim().toLowerCase();
  const strokeCap: StrokeCap =
    capRaw === "round" || capRaw === "square" || capRaw === "butt" ? capRaw : parent.strokeCap;

  const joinRaw = get("stroke-linejoin")?.trim().toLowerCase();
  const strokeJoin: StrokeJoin =
    joinRaw === "round" || joinRaw === "bevel" || joinRaw === "miter" ? joinRaw : parent.strokeJoin;

  const opRaw = get("opacity");
  const opVal = opRaw !== undefined && Number.isFinite(Number(opRaw)) ? Math.max(0, Math.min(1, Number(opRaw))) : 1;
  const fillOpRaw = get("fill-opacity");
  const fillOp = fillOpRaw !== undefined && Number.isFinite(Number(fillOpRaw)) ? Math.max(0, Math.min(1, Number(fillOpRaw))) : 1;
  const opacity = Math.max(0, Math.min(1, parent.opacity * opVal * (stroke ? 1 : fillOp)));

  return { fill, stroke, strokeWidth, strokeCap, strokeJoin, opacity, hidden };
}

// ---------------------------------------------------------------------------
// SVG Elliptical Arc (A/a) -> exact Cubic Bezier segments (W3C SVG F.6.5/F.6.6)
// ---------------------------------------------------------------------------
function arcToCubicSegments(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArcFlag: number,
  sweepFlag: number,
  x2: number,
  y2: number
): [Vec2, Vec2, Vec2][] {
  if (Math.hypot(x2 - x1, y2 - y1) < 1e-6) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6) {
    return [[{ x: x1, y: y1 }, { x: x2, y: y2 }, { x: x2, y: y2 }]];
  }

  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;

  const lambda = x1pSq / rxSq + y1pSq / rySq;
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const num = Math.max(0, rx2 * ry2 - rx2 * y1pSq - ry2 * x1pSq);
  const den = rx2 * y1pSq + ry2 * x1pSq;
  const coef = (largeArcFlag === sweepFlag ? -1 : 1) * Math.sqrt(den > 1e-12 ? num / den : 0);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ang = Math.acos(Math.max(-1, Math.min(1, len > 1e-12 ? dot / len : 1)));
    return ux * vy - uy * vx < 0 ? -ang : ang;
  };

  const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vecAngle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );
  if (!sweepFlag && dTheta > 0) dTheta -= Math.PI * 2;
  else if (sweepFlag && dTheta < 0) dTheta += Math.PI * 2;

  const segCount = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const delta = dTheta / segCount;
  const alpha = (4 / 3) * Math.tan(delta / 4);

  const mapEll = (x: number, y: number): Vec2 => ({
    x: cosPhi * (rx * x) - sinPhi * (ry * y) + cx,
    y: sinPhi * (rx * x) + cosPhi * (ry * y) + cy
  });

  const cubics: [Vec2, Vec2, Vec2][] = [];
  for (let i = 0; i < segCount; i++) {
    const t1 = theta1 + i * delta;
    const t2 = t1 + delta;
    const cos1 = Math.cos(t1);
    const sin1 = Math.sin(t1);
    const cos2 = Math.cos(t2);
    const sin2 = Math.sin(t2);
    const c1 = mapEll(cos1 - alpha * sin1, sin1 + alpha * cos1);
    const c2 = mapEll(cos2 + alpha * sin2, sin2 - alpha * cos2);
    const p3 = mapEll(cos2, sin2);
    cubics.push([c1, c2, p3]);
  }
  return cubics;
}

// ---------------------------------------------------------------------------
// Full SVG <path d="..."> tokenizer & parser (M/L/H/V/C/S/Q/T/A/Z abs & rel)
// ---------------------------------------------------------------------------
interface ParsedSubpath {
  anchors: AnchorPoint[];
  closed: boolean;
}

function tokenizePathD(d: string): string[] {
  const tokens: string[] = [];
  const re = /([a-zA-Z])|([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d)) !== null) {
    tokens.push(m[0]);
  }
  return tokens;
}

export function parseSvgPathD(d: string, mat: Mat2D): ParsedSubpath[] {
  const tokens = tokenizePathD(d);
  const subpaths: ParsedSubpath[] = [];
  let current: AnchorPoint[] = [];
  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let lastCmd = "";

  const finish = (closed: boolean) => {
    if (current.length >= 2) {
      if (closed && current.length > 2) {
        const first = current[0];
        const last = current[current.length - 1];
        if (Math.hypot(first.x - last.x, first.y - last.y) < 0.05) {
          first.inHandle = last.inHandle;
          current.pop();
        }
      }
      subpaths.push({ anchors: current, closed });
    }
    current = [];
  };

  let idx = 0;
  const nextNum = () => Number(tokens[idx++] ?? 0);
  const isCmd = (s: string | undefined) => s !== undefined && /^[a-zA-Z]$/.test(s);

  let cmd = "";
  while (idx < tokens.length) {
    if (isCmd(tokens[idx])) {
      cmd = tokens[idx++];
    } else if (!cmd) {
      idx++;
      continue;
    }

    const rel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === "Z") {
      finish(true);
      curX = startX;
      curY = startY;
      lastCtrlX = curX;
      lastCtrlY = curY;
      lastCmd = upper;
      cmd = "";
      continue;
    }

    if (upper === "M") {
      if (current.length > 0) finish(false);
      const x = (rel ? curX : 0) + nextNum();
      const y = (rel ? curY : 0) + nextNum();
      curX = x;
      curY = y;
      startX = x;
      startY = y;
      const p = applyMat(mat, { x, y });
      current.push({ id: uid("a"), x: p.x, y: p.y, inHandle: null, outHandle: null, mode: "corner" });
      lastCtrlX = curX;
      lastCtrlY = curY;
      lastCmd = upper;
      // Subsequent coordinate pairs after M/m are treated as implicit L/l
      cmd = rel ? "l" : "L";
      continue;
    }

    if (upper === "L" || upper === "H" || upper === "V") {
      let x = curX;
      let y = curY;
      if (upper === "L") {
        x = (rel ? curX : 0) + nextNum();
        y = (rel ? curY : 0) + nextNum();
      } else if (upper === "H") {
        x = (rel ? curX : 0) + nextNum();
      } else {
        y = (rel ? curY : 0) + nextNum();
      }
      curX = x;
      curY = y;
      const p = applyMat(mat, { x, y });
      const prev = current[current.length - 1];
      if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-4) {
        current.push({ id: uid("a"), x: p.x, y: p.y, inHandle: null, outHandle: null, mode: "corner" });
      }
      lastCtrlX = curX;
      lastCtrlY = curY;
      lastCmd = upper;
      continue;
    }

    if (upper === "C" || upper === "S") {
      let x1: number;
      let y1: number;
      if (upper === "C") {
        x1 = (rel ? curX : 0) + nextNum();
        y1 = (rel ? curY : 0) + nextNum();
      } else {
        if (lastCmd === "C" || lastCmd === "S") {
          x1 = 2 * curX - lastCtrlX;
          y1 = 2 * curY - lastCtrlY;
        } else {
          x1 = curX;
          y1 = curY;
        }
      }
      const x2 = (rel ? curX : 0) + nextNum();
      const y2 = (rel ? curY : 0) + nextNum();
      const x = (rel ? curX : 0) + nextNum();
      const y = (rel ? curY : 0) + nextNum();

      const prev = current[current.length - 1];
      if (prev) prev.outHandle = applyMat(mat, { x: x1, y: y1 });
      const p3 = applyMat(mat, { x, y });
      current.push({
        id: uid("a"),
        x: p3.x,
        y: p3.y,
        inHandle: applyMat(mat, { x: x2, y: y2 }),
        outHandle: null,
        mode: "smooth"
      });
      lastCtrlX = x2;
      lastCtrlY = y2;
      curX = x;
      curY = y;
      lastCmd = upper;
      continue;
    }

    if (upper === "Q" || upper === "T") {
      let qx: number;
      let qy: number;
      if (upper === "Q") {
        qx = (rel ? curX : 0) + nextNum();
        qy = (rel ? curY : 0) + nextNum();
      } else {
        if (lastCmd === "Q" || lastCmd === "T") {
          qx = 2 * curX - lastCtrlX;
          qy = 2 * curY - lastCtrlY;
        } else {
          qx = curX;
          qy = curY;
        }
      }
      const x = (rel ? curX : 0) + nextNum();
      const y = (rel ? curY : 0) + nextNum();

      // Convert quadratic (cur -> q -> end) to exact cubic
      const c1 = { x: curX + (2 / 3) * (qx - curX), y: curY + (2 / 3) * (qy - curY) };
      const c2 = { x: x + (2 / 3) * (qx - x), y: y + (2 / 3) * (qy - y) };
      const prev = current[current.length - 1];
      if (prev) prev.outHandle = applyMat(mat, c1);
      const p3 = applyMat(mat, { x, y });
      current.push({
        id: uid("a"),
        x: p3.x,
        y: p3.y,
        inHandle: applyMat(mat, c2),
        outHandle: null,
        mode: "smooth"
      });
      lastCtrlX = qx;
      lastCtrlY = qy;
      curX = x;
      curY = y;
      lastCmd = upper;
      continue;
    }

    if (upper === "A") {
      const rx = nextNum();
      const ry = nextNum();
      const rot = nextNum();
      const largeArc = nextNum();
      const sweep = nextNum();
      const x = (rel ? curX : 0) + nextNum();
      const y = (rel ? curY : 0) + nextNum();

      const cubics = arcToCubicSegments(curX, curY, rx, ry, rot, largeArc, sweep, x, y);
      for (const [c1, c2, p3] of cubics) {
        const prev = current[current.length - 1];
        if (prev) prev.outHandle = applyMat(mat, c1);
        const tp3 = applyMat(mat, p3);
        current.push({
          id: uid("a"),
          x: tp3.x,
          y: tp3.y,
          inHandle: applyMat(mat, c2),
          outHandle: null,
          mode: "smooth"
        });
      }
      curX = x;
      curY = y;
      lastCtrlX = curX;
      lastCtrlY = curY;
      lastCmd = upper;
      continue;
    }

    // Unknown command — advance safely
    idx++;
  }

  if (current.length > 0) finish(false);
  return subpaths;
}

function contourArea(anchors: AnchorPoint[]): number {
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
      for (let s = 0; s < 8; s++) pts.push(evalCubic(p0, p1, p2, p3, s / 8));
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
}

function makeEllipseAnchors(cx: number, cy: number, rx: number, ry: number, mat: Mat2D): AnchorPoint[] {
  const k = 0.5522847498307936;
  const kx = rx * k;
  const ky = ry * k;
  const raw: { p: Vec2; ih: Vec2; oh: Vec2 }[] = [
    { p: { x: cx, y: cy - ry }, ih: { x: cx - kx, y: cy - ry }, oh: { x: cx + kx, y: cy - ry } },
    { p: { x: cx + rx, y: cy }, ih: { x: cx + rx, y: cy - ky }, oh: { x: cx + rx, y: cy + ky } },
    { p: { x: cx, y: cy + ry }, ih: { x: cx + kx, y: cy + ry }, oh: { x: cx - kx, y: cy + ry } },
    { p: { x: cx - rx, y: cy }, ih: { x: cx - rx, y: cy + ky }, oh: { x: cx - rx, y: cy - ky } }
  ];
  return raw.map((r) => {
    const tp = applyMat(mat, r.p);
    return {
      id: uid("a"),
      x: tp.x,
      y: tp.y,
      inHandle: applyMat(mat, r.ih),
      outHandle: applyMat(mat, r.oh),
      mode: "symmetric"
    };
  });
}

function makeRectAnchors(x: number, y: number, w: number, h: number, rxIn: number, ryIn: number, mat: Mat2D): AnchorPoint[] {
  const rx = Math.min(Math.max(0, rxIn), w / 2);
  const ry = Math.min(Math.max(0, ryIn), h / 2);
  if (rx <= 1e-3 && ry <= 1e-3) {
    const pts = [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h }
    ];
    return pts.map((p) => {
      const tp = applyMat(mat, p);
      return { id: uid("a"), x: tp.x, y: tp.y, inHandle: null, outHandle: null, mode: "corner" };
    });
  }
  const k = 0.5522847498307936;
  const kx = rx * k;
  const ky = ry * k;
  const raw: { p: Vec2; ih: Vec2 | null; oh: Vec2 | null }[] = [
    { p: { x: x + rx, y }, ih: { x: x + rx - kx, y }, oh: null },
    { p: { x: x + w - rx, y }, ih: null, oh: { x: x + w - rx + kx, y } },
    { p: { x: x + w, y: y + ry }, ih: { x: x + w, y: y + ry - ky }, oh: null },
    { p: { x: x + w, y: y + h - ry }, ih: null, oh: { x: x + w, y: y + h - ry + ky } },
    { p: { x: x + w - rx, y: y + h }, ih: { x: x + w - rx + kx, y: y + h }, oh: null },
    { p: { x: x + rx, y: y + h }, ih: null, oh: { x: x + rx - kx, y: y + h } },
    { p: { x, y: y + h - ry }, ih: { x, y: y + h - ry + ky }, oh: null },
    { p: { x, y: y + ry }, ih: null, oh: { x, y: y + ry - ky } }
  ];
  return raw.map((r) => {
    const tp = applyMat(mat, r.p);
    return {
      id: uid("a"),
      x: tp.x,
      y: tp.y,
      inHandle: r.ih ? applyMat(mat, r.ih) : null,
      outHandle: r.oh ? applyMat(mat, r.oh) : null,
      mode: "corner"
    };
  });
}

function parsePointsAttr(str: string | undefined): Vec2[] {
  if (!str) return [];
  const nums = (str.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
  const pts: Vec2[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push({ x: nums[i], y: nums[i + 1] });
  }
  return pts;
}

/**
 * Parse an SVG string into editable Draftline VectorPath objects.
 */
export function parseSvgToPaths(svgText: string): VectorPath[] {
  const root = parseSvgTree(svgText);
  if (!root) return [];

  // Compute root viewBox -> px transform if viewBox & explicit width/height exist
  let rootMat: Mat2D = IDENTITY;
  if (root.tag === "svg") {
    const vb = root.attrs.viewBox ?? root.attrs.viewbox;
    const wPx = parseLengthPx(root.attrs.width, 0);
    const hPx = parseLengthPx(root.attrs.height, 0);
    if (vb) {
      const nums = (vb.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
      if (nums.length >= 4 && nums[2] > 0 && nums[3] > 0) {
        const [minX, minY, vbW, vbH] = nums;
        const sx = wPx > 0 ? wPx / vbW : 1;
        const sy = hPx > 0 ? hPx / vbH : 1;
        const s = Math.min(sx, sy);
        rootMat = [s, 0, 0, s, -minX * s, -minY * s];
      }
    }
  }

  const out: VectorPath[] = [];

  const toShapeStyle = (st: InheritedStyle): ShapeStyle => ({
    fill: st.fill,
    stroke: st.stroke,
    strokeWidth: st.strokeWidth,
    strokeCap: st.strokeCap,
    strokeJoin: st.strokeJoin,
    opacity: st.opacity
  });

  const walk = (node: XmlNode, parentMat: Mat2D, parentStyle: InheritedStyle) => {
    const skippedTags = new Set(["defs", "clippath", "mask", "symbol", "lineargradient", "radialgradient", "style", "title", "desc", "metadata"]);
    if (skippedTags.has(node.tag)) return;

    const localMat = parseSvgTransform(node.attrs.transform);
    const mat = mulMat(parentMat, localMat);
    const scaleFactor = matAvgScale(localMat);
    const style = resolveNodeStyle(node, parentStyle, scaleFactor);
    if (style.hidden) return;

    const baseName = node.attrs.id || node.tag;

    if (node.tag === "path" && node.attrs.d) {
      const subpaths = parseSvgPathD(node.attrs.d, mat);
      if (subpaths.length > 0) {
        const closedSubs = subpaths.filter((s) => s.closed && s.anchors.length >= 3);
        const openSubs = subpaths.filter((s) => !s.closed && s.anchors.length >= 2);
        if (closedSubs.length > 0) {
          closedSubs.sort((a, b) => contourArea(b.anchors) - contourArea(a.anchors));
          out.push({
            id: uid("svg"),
            name: baseName,
            kind: "path",
            anchors: closedSubs[0].anchors,
            subpaths: closedSubs.length > 1 ? closedSubs.slice(1).map((s) => s.anchors) : undefined,
            closed: true,
            style: toShapeStyle(style),
            visible: true,
            locked: false
          });
        }
        for (const os of openSubs) {
          out.push({
            id: uid("svg"),
            name: baseName,
            kind: "path",
            anchors: os.anchors,
            closed: false,
            style: toShapeStyle(style),
            visible: true,
            locked: false
          });
        }
      }
      return;
    }

    if (node.tag === "rect") {
      const x = parseLengthPx(node.attrs.x, 0);
      const y = parseLengthPx(node.attrs.y, 0);
      const w = parseLengthPx(node.attrs.width, 0);
      const h = parseLengthPx(node.attrs.height, 0);
      if (w > 0 && h > 0) {
        const rxRaw = node.attrs.rx !== undefined ? parseLengthPx(node.attrs.rx, 0) : undefined;
        const ryRaw = node.attrs.ry !== undefined ? parseLengthPx(node.attrs.ry, 0) : undefined;
        const rx = rxRaw ?? ryRaw ?? 0;
        const ry = ryRaw ?? rxRaw ?? 0;
        out.push({
          id: uid("svg"),
          name: node.attrs.id || "SVG Rect",
          kind: rx > 0 || ry > 0 ? "path" : "rect",
          anchors: makeRectAnchors(x, y, w, h, rx, ry, mat),
          closed: true,
          style: toShapeStyle(style),
          visible: true,
          locked: false
        });
      }
      return;
    }

    if (node.tag === "circle") {
      const cx = parseLengthPx(node.attrs.cx, 0);
      const cy = parseLengthPx(node.attrs.cy, 0);
      const r = parseLengthPx(node.attrs.r, 0);
      if (r > 0) {
        out.push({
          id: uid("svg"),
          name: node.attrs.id || "SVG Circle",
          kind: "ellipse",
          anchors: makeEllipseAnchors(cx, cy, r, r, mat),
          closed: true,
          style: toShapeStyle(style),
          visible: true,
          locked: false
        });
      }
      return;
    }

    if (node.tag === "ellipse") {
      const cx = parseLengthPx(node.attrs.cx, 0);
      const cy = parseLengthPx(node.attrs.cy, 0);
      const rx = parseLengthPx(node.attrs.rx, 0);
      const ry = parseLengthPx(node.attrs.ry, 0);
      if (rx > 0 && ry > 0) {
        out.push({
          id: uid("svg"),
          name: node.attrs.id || "SVG Ellipse",
          kind: "ellipse",
          anchors: makeEllipseAnchors(cx, cy, rx, ry, mat),
          closed: true,
          style: toShapeStyle(style),
          visible: true,
          locked: false
        });
      }
      return;
    }

    if (node.tag === "polygon" || node.tag === "polyline") {
      const pts = parsePointsAttr(node.attrs.points);
      if (pts.length >= 2) {
        out.push({
          id: uid("svg"),
          name: node.attrs.id || (node.tag === "polygon" ? "SVG Polygon" : "SVG Polyline"),
          kind: "path",
          anchors: pts.map((p) => {
            const tp = applyMat(mat, p);
            return { id: uid("a"), x: tp.x, y: tp.y, inHandle: null, outHandle: null, mode: "corner" };
          }),
          closed: node.tag === "polygon",
          style: toShapeStyle(style),
          visible: true,
          locked: false
        });
      }
      return;
    }

    if (node.tag === "line") {
      const p1 = applyMat(mat, { x: parseLengthPx(node.attrs.x1, 0), y: parseLengthPx(node.attrs.y1, 0) });
      const p2 = applyMat(mat, { x: parseLengthPx(node.attrs.x2, 0), y: parseLengthPx(node.attrs.y2, 0) });
      out.push({
        id: uid("svg"),
        name: node.attrs.id || "SVG Line",
        kind: "line",
        anchors: [
          { id: uid("a"), x: p1.x, y: p1.y, inHandle: null, outHandle: null, mode: "corner" },
          { id: uid("a"), x: p2.x, y: p2.y, inHandle: null, outHandle: null, mode: "corner" }
        ],
        closed: false,
        style: toShapeStyle({ ...style, fill: null }),
        visible: true,
        locked: false
      });
      return;
    }

    // Recurse into containers (<svg>, <g>, etc.)
    for (const child of node.children) {
      walk(child, mat, style);
    }
  };

  walk(root, rootMat, DEFAULT_INHERITED_STYLE);
  return out;
}

/**
 * Fit & center imported paths onto the artboard if they fall outside bounds or exceed artboard dimensions,
 * preserving aspect ratio cleanly.
 */
export function fitImportedPathsToArtboard(
  paths: VectorPath[],
  artboardWidth: number,
  artboardHeight: number
): VectorPath[] {
  if (paths.length === 0) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const visitAnchor = (a: AnchorPoint) => {
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.x > maxX) maxX = a.x;
    if (a.y > maxY) maxY = a.y;
  };

  for (const p of paths) {
    for (const a of p.anchors) visitAnchor(a);
    if (p.subpaths) for (const sp of p.subpaths) for (const a of sp) visitAnchor(a);
  }

  if (!Number.isFinite(minX)) return paths;
  const bw = Math.max(1e-3, maxX - minX);
  const bh = Math.max(1e-3, maxY - minY);

  const fitsInside = minX >= 0 && minY >= 0 && maxX <= artboardWidth && maxY <= artboardHeight;
  if (fitsInside) return paths;

  const margin = Math.min(artboardWidth, artboardHeight) * 0.08;
  const availW = Math.max(20, artboardWidth - margin * 2);
  const availH = Math.max(20, artboardHeight - margin * 2);
  const scale = bw > availW || bh > availH ? Math.min(availW / bw, availH / bh) : 1;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const targetCx = artboardWidth * 0.5;
  const targetCy = artboardHeight * 0.5;

  const xformPt = (pt: Vec2): Vec2 => ({
    x: (pt.x - cx) * scale + targetCx,
    y: (pt.y - cy) * scale + targetCy
  });

  const xformAnchor = (a: AnchorPoint): AnchorPoint => {
    const tp = xformPt(a);
    return {
      ...a,
      x: tp.x,
      y: tp.y,
      inHandle: a.inHandle ? xformPt(a.inHandle) : null,
      outHandle: a.outHandle ? xformPt(a.outHandle) : null
    };
  };

  return paths.map((p) => ({
    ...p,
    anchors: p.anchors.map(xformAnchor),
    subpaths: p.subpaths?.map((sp) => sp.map(xformAnchor)),
    style: {
      ...p.style,
      strokeWidth: Math.max(0.25, p.style.strokeWidth * scale)
    }
  }));
}
