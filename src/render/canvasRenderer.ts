import type {
  AnchorPoint,
  DisplayUnit,
  DraftlineDocument,
  Rect,
  SelectedAnchorRef,
  SelectedHandleRef,
  SelectedMeshNodeRef,
  SelectedSegmentRef,
  StudioMode,
  ToolId,
  Vec2,
  VectorPath,
  ViewportState
} from "../types/document";
import { getPathBounds, getPathSegments, getSelectionBounds, worldToScreen } from "../core/math";
import { getMeshNodeAt, renderMeshToOffscreen } from "../core/mesh";
import {
  getSelectionGradientBar,
  gradientPinNormal,
  gradientPointsToWorld,
  gradientStopPinScreen,
  hexWithOpacity,
  sortGradientStops
} from "../core/gradient";
import type { ShapeBuilderRegion } from "../core/shapeBuilder";
import {
  buildPathArcTable,
  getFontCssFamily,
  getTextPixelSize,
  measureTextLocalBox,
  samplePointAtDistance
} from "../core/textOutlines";
import { anchorKey, anchorSelectionSet } from "../core/pathEdit";
import { cornerWidgetWorldPos, getLiveCorners } from "../core/cornerRound";
import { getTransformHandles } from "../core/hitTest";
import type { SmartGuideLine } from "../core/smartGuides";
import { buildAlignUnits, resolveKeyUnit, type AlignTarget } from "../core/align";
import { formatUnit, PX_PER_INCH, PX_PER_MM } from "../core/units";
import {
  getNotebookAffine,
  getNotebookCompositeCanvas,
  shouldShowVectorSelectionHandles
} from "../core/bitmapEngine";

export type PenHoverAction =
  | { kind: "add"; pathId: string; segIndex: number; t: number; point: Vec2 }
  | { kind: "delete"; pathId: string; anchorId: string; point: Vec2 };

export interface PenPreviewState {
  anchors: AnchorPoint[];
  cursor: Vec2 | null;
  draggingHandle: Vec2 | null;
  snapClose: boolean;
}

export interface ShapeBuilderOverlayState {
  regions: ShapeBuilderRegion[];
  hoveredRegionId: string | null;
  touchedRegionIds: Set<string>;
  eraseMode: boolean;
  trail: Vec2[];
}

export const RULER_SIZE = 22;

export interface DraggingGuidePreview {
  orientation: "horizontal" | "vertical";
  pos: number;
  removing: boolean;
}

export interface RenderOverlayState {
  activeTool: ToolId;
  selectedPathIds: Set<string>;
  selectedAnchor: SelectedAnchorRef | null;
  selectedAnchors: SelectedAnchorRef[];
  selectedHandle: SelectedHandleRef | null;
  selectedSegment: SelectedSegmentRef | null;
  selectedMeshNodes?: SelectedMeshNodeRef[];
  shapeBuilderOverlay?: ShapeBuilderOverlayState | null;
  /** Anchor under the pointer (live hover, ref-driven). */
  hoverAnchor: SelectedAnchorRef | null;
  /** Live Direct Select marquee preview (anchors inside the marquee). */
  marqueeAnchors: SelectedAnchorRef[] | null;
  cornerLabel: { screen: Vec2; text: string } | null;
  marquee: Rect | null;
  shapePreview: VectorPath | null;
  penPreview: PenPreviewState | null;
  pencilPoints: Vec2[] | null;
  showGrid: boolean;
  showRulers?: boolean;
  showUserGuides?: boolean;
  selectedGuideId?: string | null;
  draggingGuide?: DraggingGuidePreview | null;
  alignTarget?: AlignTarget;
  keyObjectId?: string | null;
  gridSize: number;
  outlineView: boolean;
  smartGuides: SmartGuideLine[] | null;
  penHover: PenHoverAction | null;
  /** Non-text path hovered while Type tool is active (Auto-Hover Type on Path). */
  typeHoverPathId?: string | null;
  /** Live preview paths while adjusting Offset Path. */
  offsetPreviewPaths?: VectorPath[] | null;
  /** Active Artboard Adjustment Tool draft rectangle (resize or drag-to-draw). */
  artboardDraftRect?: Rect | null;
  /** Selected gradient color stop (shared by Gradient Tool G and the Gradient panel). */
  selectedGradientStopId?: string | null;
  /** Hover preview on the on-canvas gradient bar (Gradient Tool G). */
  gradientHover?: { kind: "add"; point: Vec2 } | { kind: "stop" | "endpoint" } | null;
  /** Stop id currently dragged far off the bar (will be removed on release). */
  gradientStopRemovingId?: string | null;
  /** Direct on-canvas inline text editing caret & selection highlight. */
  inlineTextEdit?: {
    pathId: string;
    selStart: number;
    selEnd: number;
    caretVisible: boolean;
  } | null;
  /** Phase 2 Studio Mode ("vector" | "bitmap"). */
  studioMode?: StudioMode;
  /** Active Bitmap Notebook ID when in Bitmap mode. */
  activeBitmapNotebookId?: string | null;
  /** Bitmap Move / Manipulate transform box (notebook pixel coords mapped to screen by the caller). */
  bitmapTransformBox?: BitmapTransformBoxOverlay | null;
}

export interface BitmapTransformBoxOverlay {
  /** Screen-space corners of the (possibly rotated/scaled) box: TL, TR, BR, BL. */
  corners: [Vec2, Vec2, Vec2, Vec2];
  /** Screen-space rotation handle position. */
  rotateHandle: Vec2;
}

// Path2D cache keyed by the immutable VectorPath object reference. Unchanged paths
// (everything not being edited during a drag) reuse their geometry every frame.
const path2dCache = new WeakMap<VectorPath, Path2D>();
const path2dSupported = typeof Path2D !== "undefined";

function appendContourToPath2D(p: Path2D, anchors: AnchorPoint[], closed: boolean): void {
  const n = anchors.length;
  if (n === 0) return;
  p.moveTo(anchors[0].x, anchors[0].y);
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % n];
    if (a.outHandle === null && b.inHandle === null) {
      p.lineTo(b.x, b.y);
    } else {
      const c1 = a.outHandle ?? a;
      const c2 = b.inHandle ?? b;
      p.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, b.x, b.y);
    }
  }
  if (closed) p.closePath();
}

function buildPath2D(path: VectorPath): Path2D {
  const p = new Path2D();
  appendContourToPath2D(p, path.anchors, path.closed);
  if (path.subpaths) {
    for (const sp of path.subpaths) {
      appendContourToPath2D(p, sp, true);
    }
  }
  return p;
}

function getPath2D(path: VectorPath): Path2D {
  let p = path2dCache.get(path);
  if (!p) {
    p = buildPath2D(path);
    path2dCache.set(path, p);
  }
  return p;
}

/** Anchors of the main contour plus every compound subpath contour. */
function contourAnchors(p: VectorPath): AnchorPoint[] {
  if (!p.subpaths || p.subpaths.length === 0) return p.anchors;
  const out = p.anchors.slice();
  for (const sp of p.subpaths) for (const a of sp) out.push(a);
  return out;
}

function traceVectorPath(ctx: CanvasRenderingContext2D, path: VectorPath): void {
  const { anchors, closed } = path;
  if (anchors.length === 0) return;

  ctx.beginPath();
  ctx.moveTo(anchors[0].x, anchors[0].y);
  const segments = getPathSegments(path);
  for (const seg of segments) {
    if (seg.isLine) {
      ctx.lineTo(seg.p3.x, seg.p3.y);
    } else {
      ctx.bezierCurveTo(seg.p1.x, seg.p1.y, seg.p2.x, seg.p2.y, seg.p3.x, seg.p3.y);
    }
  }
  if (closed) {
    ctx.closePath();
  }
}

function drawTextObject(ctx: CanvasRenderingContext2D, path: VectorPath): void {
  const t = path.text;
  if (!t) return;
  const fontPx = getTextPixelSize(t);
  const { ascent, lineHeight } = measureTextLocalBox(t);
  const extraAdvancePx = ((t.tracking + t.kerning) / 1000) * fontPx;

  ctx.save();
  ctx.globalAlpha = path.style.opacity;
  ctx.font = `${t.fontStyle} ${t.fontWeight} ${fontPx}px ${getFontCssFamily(t.fontFamily)}`;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  // Type on Path curved rendering
  if (t.textOnPath && t.textOnPath.anchors.length >= 2) {
    const top = t.textOnPath;
    const table = buildPathArcTable(top.anchors, top.closed, 40);
    if (table.totalLength > 1e-4) {
      const startDist = (top.pathOffset / 100) * table.totalLength;
      const flat = (t.content || "").replace(/\r?\n/g, " ");
      let cursor = 0;
      for (let i = 0; i < flat.length; i++) {
        const ch = flat[i];
        const w = ctx.measureText(ch).width;
        const midDist = startDist + cursor + w * 0.5;
        const sample = samplePointAtDistance(table, midDist, top.closed, top.flipPath);
        if (sample) {
          ctx.save();
          ctx.translate(sample.point.x, sample.point.y);
          ctx.rotate(sample.angle);
          if (path.style.fill) {
            ctx.fillStyle = path.style.fill;
            ctx.fillText(ch, -w * 0.5, 0);
          }
          if (path.style.stroke && path.style.strokeWidth > 0) {
            ctx.strokeStyle = path.style.stroke;
            ctx.lineWidth = path.style.strokeWidth;
            ctx.lineJoin = path.style.strokeJoin;
            ctx.strokeText(ch, -w * 0.5, 0);
          }
          ctx.restore();
        }
        cursor += w + extraAdvancePx;
      }
    }
    ctx.restore();
    return;
  }

  ctx.translate(t.x, t.y);
  if (Math.abs(t.rotation) > 1e-5) ctx.rotate(t.rotation);
  if (Math.abs(t.scaleX - 1) > 1e-5 || Math.abs(t.scaleY - 1) > 1e-5) {
    ctx.scale(t.scaleX, t.scaleY);
  }

  const lines = (t.content || "").split("\n");
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const baselineY = ascent + li * lineHeight;
    if (Math.abs(extraAdvancePx) < 0.05) {
      if (path.style.fill) {
        ctx.fillStyle = path.style.fill;
        ctx.fillText(line, 0, baselineY);
      }
      if (path.style.stroke && path.style.strokeWidth > 0) {
        ctx.strokeStyle = path.style.stroke;
        ctx.lineWidth = path.style.strokeWidth;
        ctx.lineJoin = path.style.strokeJoin;
        ctx.strokeText(line, 0, baselineY);
      }
    } else {
      let cx = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (path.style.fill) {
          ctx.fillStyle = path.style.fill;
          ctx.fillText(ch, cx, baselineY);
        }
        if (path.style.stroke && path.style.strokeWidth > 0) {
          ctx.strokeStyle = path.style.stroke;
          ctx.lineWidth = path.style.strokeWidth;
          ctx.lineJoin = path.style.strokeJoin;
          ctx.strokeText(ch, cx, baselineY);
        }
        cx += ctx.measureText(ch).width + extraAdvancePx;
      }
    }
  }
  ctx.restore();
}

function measureCanvasPrefix(
  ctx: CanvasRenderingContext2D,
  line: string,
  endIdx: number,
  extraAdvancePx: number
): number {
  const clamped = Math.max(0, Math.min(line.length, endIdx));
  if (clamped === 0) return 0;
  if (Math.abs(extraAdvancePx) < 0.05) {
    return ctx.measureText(line.slice(0, clamped)).width;
  }
  let x = 0;
  for (let i = 0; i < clamped; i++) {
    x += ctx.measureText(line[i]).width + extraAdvancePx;
  }
  return x;
}

function drawInlineTextOverlay(
  ctx: CanvasRenderingContext2D,
  path: VectorPath,
  edit: { selStart: number; selEnd: number; caretVisible: boolean },
  zoom: number
): void {
  const t = path.text;
  if (!t) return;
  const fontPx = getTextPixelSize(t);
  const { ascent, lineHeight } = measureTextLocalBox(t);
  const extraAdvancePx = ((t.tracking + t.kerning) / 1000) * fontPx;
  const selMin = Math.min(edit.selStart, edit.selEnd);
  const selMax = Math.max(edit.selStart, edit.selEnd);
  const caretPos = edit.selEnd;

  ctx.save();
  ctx.font = `${t.fontStyle} ${t.fontWeight} ${fontPx}px ${getFontCssFamily(t.fontFamily)}`;

  // Type on Path inline selection & caret
  if (t.textOnPath && t.textOnPath.anchors.length >= 2) {
    const top = t.textOnPath;
    const table = buildPathArcTable(top.anchors, top.closed, 40);
    if (table.totalLength > 1e-4) {
      const startDist = (top.pathOffset / 100) * table.totalLength;
      const flat = (t.content || "").replace(/\r?\n/g, " ");
      let cursor = 0;
      let caretDist = startDist;

      for (let i = 0; i < flat.length; i++) {
        const ch = flat[i];
        const w = ctx.measureText(ch).width;
        if (i >= selMin && i < selMax) {
          const midDist = startDist + cursor + w * 0.5;
          const sample = samplePointAtDistance(table, midDist, top.closed, top.flipPath);
          if (sample) {
            ctx.save();
            ctx.translate(sample.point.x, sample.point.y);
            ctx.rotate(sample.angle);
            ctx.fillStyle = "rgba(168, 85, 247, 0.34)";
            ctx.fillRect(-w * 0.5 - 0.5, -ascent, w + 1, lineHeight * 0.92);
            ctx.restore();
          }
        }
        cursor += w + extraAdvancePx;
        if (i + 1 === caretPos) {
          caretDist = startDist + cursor;
        }
      }
      if (caretPos === 0) caretDist = startDist;
      else if (caretPos >= flat.length) caretDist = startDist + cursor;

      if (edit.caretVisible) {
        const sample = samplePointAtDistance(table, caretDist, top.closed, top.flipPath);
        if (sample) {
          ctx.save();
          ctx.translate(sample.point.x, sample.point.y);
          ctx.rotate(sample.angle);
          ctx.strokeStyle = "#c084fc";
          ctx.lineWidth = Math.max(1.8 / zoom, 1.4);
          ctx.beginPath();
          ctx.moveTo(0, -ascent);
          ctx.lineTo(0, lineHeight - ascent);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
    ctx.restore();
    return;
  }

  // Straight text inline selection & caret
  ctx.translate(t.x, t.y);
  if (Math.abs(t.rotation) > 1e-5) ctx.rotate(t.rotation);
  if (Math.abs(t.scaleX - 1) > 1e-5 || Math.abs(t.scaleY - 1) > 1e-5) {
    ctx.scale(t.scaleX, t.scaleY);
  }

  const lines = (t.content || "").split("\n");
  let charOffset = 0;

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const lineStart = charOffset;
    const lineEnd = charOffset + line.length;
    const topY = li * lineHeight;

    // Selection highlight on this line
    if (selMax > selMin) {
      const s0 = Math.max(selMin, lineStart);
      const s1 = Math.min(selMax, lineEnd);
      if (s1 > s0) {
        const x0 = measureCanvasPrefix(ctx, line, s0 - lineStart, extraAdvancePx);
        const x1 = measureCanvasPrefix(ctx, line, s1 - lineStart, extraAdvancePx);
        ctx.fillStyle = "rgba(168, 85, 247, 0.34)";
        ctx.fillRect(x0, topY, Math.max(4, x1 - x0), lineHeight);
      }
    }

    // Caret on this line
    if (edit.caretVisible && caretPos >= lineStart && caretPos <= lineEnd) {
      const cx = measureCanvasPrefix(ctx, line, caretPos - lineStart, extraAdvancePx);
      ctx.strokeStyle = "#c084fc";
      ctx.lineWidth = Math.max(1.8 / zoom, 1.4);
      ctx.beginPath();
      ctx.moveTo(cx, topY + 1);
      ctx.lineTo(cx, topY + lineHeight - 1);
      ctx.stroke();
    }

    charOffset = lineEnd + 1; // +1 for '\n'
  }
  ctx.restore();
}

function drawBitmapNotebookPath(
  ctx: CanvasRenderingContext2D,
  path: VectorPath,
  doc?: DraftlineDocument
): void {
  const nb = path.bitmapNotebookId ? doc?.bitmapNotebooks?.[path.bitmapNotebookId] : undefined;
  if (!nb || nb.pixelWidth <= 0 || nb.pixelHeight <= 0) return;
  const comp = getNotebookCompositeCanvas(nb);
  if (!comp) return;
  const { origin, u, v } = getNotebookAffine(path);
  ctx.save();
  ctx.globalAlpha = path.style.opacity;
  ctx.transform(
    u.x / nb.pixelWidth,
    u.y / nb.pixelWidth,
    v.x / nb.pixelHeight,
    v.y / nb.pixelHeight,
    origin.x,
    origin.y
  );
  ctx.drawImage(comp, 0, 0);
  ctx.restore();
}

function drawVectorPath(ctx: CanvasRenderingContext2D, path: VectorPath, doc?: DraftlineDocument): void {
  if (!path.visible || path.anchors.length === 0) return;
  if (path.kind === "text" && path.text) {
    drawTextObject(ctx, path);
    return;
  }
  if (path.kind === "bitmap-notebook") {
    drawBitmapNotebookPath(ctx, path, doc);
    return;
  }

  ctx.save();
  ctx.globalAlpha = path.style.opacity;
  const useP2D = path2dSupported;
  const p2d = useP2D ? getPath2D(path) : null;
  if (!p2d) traceVectorPath(ctx, path);
  const fillRule: CanvasFillRule = path.subpaths && path.subpaths.length > 0 ? "evenodd" : "nonzero";

  if (path.mesh && path.closed) {
    const b = getPathBounds(path);
    const rendered = renderMeshToOffscreen(path.mesh, b);
    if (rendered) {
      ctx.save();
      if (p2d) ctx.clip(p2d, fillRule);
      else ctx.clip(fillRule);
      ctx.drawImage(
        rendered.canvas,
        rendered.bounds.x,
        rendered.bounds.y,
        rendered.bounds.width,
        rendered.bounds.height
      );
      ctx.restore();
    }
  } else if (path.fillGradient && path.fillGradient.stops.length >= 2) {
    const b = getPathBounds(path);
    const { start, end } = gradientPointsToWorld(path.fillGradient, b);
    const stops = sortGradientStops(path.fillGradient.stops);
    let canvasGrad: CanvasGradient;
    if (path.fillGradient.type === "radial") {
      const r = Math.max(1, Math.hypot(end.x - start.x, end.y - start.y));
      canvasGrad = ctx.createRadialGradient(start.x, start.y, 0, start.x, start.y, r);
    } else {
      canvasGrad = ctx.createLinearGradient(start.x, start.y, end.x, end.y);
    }
    for (const s of stops) {
      canvasGrad.addColorStop(s.offset, hexWithOpacity(s.color, s.opacity));
    }
    ctx.fillStyle = canvasGrad;
    if (p2d) ctx.fill(p2d, fillRule);
    else ctx.fill(fillRule);
  } else if (path.style.fill) {
    ctx.fillStyle = path.style.fill;
    if (p2d) ctx.fill(p2d, fillRule);
    else ctx.fill(fillRule);
  }

  if (path.style.stroke && path.style.strokeWidth > 0) {
    ctx.strokeStyle = path.style.stroke;
    ctx.lineWidth = path.style.strokeWidth;
    ctx.lineCap = path.style.strokeCap;
    ctx.lineJoin = path.style.strokeJoin;
    if (p2d) ctx.stroke(p2d);
    else ctx.stroke();
  }
  ctx.restore();
}

function drawVectorPathWireframe(
  ctx: CanvasRenderingContext2D,
  path: VectorPath,
  zoom: number,
  selected: boolean
): void {
  if (!path.visible || path.anchors.length === 0) return;
  ctx.save();
  ctx.strokeStyle = selected ? "#a855f7" : path.isClipMask ? "#0891b2" : "#0f172a";
  ctx.lineWidth = 1 / zoom;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (path2dSupported) {
    ctx.stroke(getPath2D(path));
  } else {
    traceVectorPath(ctx, path);
    ctx.stroke();
  }
  ctx.restore();
}

function strokeVectorPathOutline(ctx: CanvasRenderingContext2D, path: VectorPath): void {
  if (path2dSupported) {
    ctx.stroke(getPath2D(path));
  } else {
    traceVectorPath(ctx, path);
    ctx.stroke();
  }
}

/** Unit-aligned grid configuration: 0.25 in minor / 1 in major for inches; 5 mm minor / 25 mm major for mm. */
export function getUnitGridConfig(unit: DisplayUnit): { minorStep: number; majorEvery: number } {
  if (unit === "mm") {
    return { minorStep: 5 * PX_PER_MM, majorEvery: 5 };
  }
  return { minorStep: 24, majorEvery: 4 };
}

/**
 * Compute the effective visible grid step at the current zoom level so grid lines never crowd
 * and Snap to Grid snaps onto the exact same visible grid lines drawn by drawGrid.
 */
export function getEffectiveGridStep(baseStep: number, zoom: number): number {
  let step = Math.max(1, baseStep);
  const safeZoom = Math.max(1e-6, zoom);
  while (step * safeZoom < 12) step *= 2;
  return step;
}

export function isDarkHex(hex: string): boolean {
  if (!hex || hex === "transparent") return false;
  const cleaned = hex.trim().replace(/^#/, "");
  let r = 255;
  let g = 255;
  let b = 255;
  if (cleaned.length === 3) {
    r = parseInt(cleaned[0] + cleaned[0], 16);
    g = parseInt(cleaned[1] + cleaned[1], 16);
    b = parseInt(cleaned[2] + cleaned[2], 16);
  } else if (cleaned.length === 6) {
    r = parseInt(cleaned.slice(0, 2), 16);
    g = parseInt(cleaned.slice(2, 4), 16);
    b = parseInt(cleaned.slice(4, 6), 16);
  } else {
    return false;
  }
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return false;
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

export function computeClippedGridRange(
  width: number,
  height: number,
  gridSize: number,
  zoom: number,
  visMinX: number,
  visMinY: number,
  visMaxX: number,
  visMaxY: number
): { step: number; startX: number; endX: number; startY: number; endY: number; lineCount: number } {
  const step = getEffectiveGridStep(gridSize, zoom);

  const clipMinX = Math.max(0, visMinX);
  const clipMaxX = Math.min(width, visMaxX);
  const clipMinY = Math.max(0, visMinY);
  const clipMaxY = Math.min(height, visMaxY);

  const startX = Math.max(step, Math.ceil(clipMinX / step) * step);
  const endX = Math.min(width, clipMaxX);
  const startY = Math.max(step, Math.ceil(clipMinY / step) * step);
  const endY = Math.min(height, clipMaxY);

  const countX = endX > startX ? Math.floor((endX - startX) / step) + 1 : 0;
  const countY = endY > startY ? Math.floor((endY - startY) / step) + 1 : 0;
  return { step, startX, endX, startY, endY, lineCount: countX + countY };
}

function normalizeRectLocal(r: Rect): Rect {
  return {
    x: Math.min(r.x, r.x + r.width),
    y: Math.min(r.y, r.y + r.height),
    width: Math.abs(r.width),
    height: Math.abs(r.height)
  };
}

function drawGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  gridSize: number,
  majorEvery: number,
  isDarkBg: boolean,
  viewport: ViewportState,
  cssWidth: number,
  cssHeight: number,
  offsetX = 0,
  offsetY = 0
): void {
  const zoom = viewport.zoom;
  // Visible world rect expressed in the grid's local coordinates (offset when previewing a moved artboard).
  const visMinX = -viewport.panX / zoom - offsetX;
  const visMinY = -viewport.panY / zoom - offsetY;
  const visMaxX = (cssWidth - viewport.panX) / zoom - offsetX;
  const visMaxY = (cssHeight - viewport.panY) / zoom - offsetY;

  const { step, startX, endX, startY, endY } = computeClippedGridRange(
    width,
    height,
    gridSize,
    zoom,
    visMinX,
    visMinY,
    visMaxX,
    visMaxY
  );

  const yTop = Math.max(0, visMinY);
  const yBot = Math.min(height, visMaxY);
  const xLeft = Math.max(0, visMinX);
  const xRight = Math.min(width, visMaxX);
  if (xRight <= xLeft || yBot <= yTop) return;

  const minorColor = isDarkBg ? "rgba(248, 250, 252, 0.14)" : "rgba(15, 23, 42, 0.14)";
  const majorColor = isDarkBg ? "rgba(248, 250, 252, 0.28)" : "rgba(15, 23, 42, 0.28)";
  const safeMajor = Math.max(1, majorEvery);

  const startIdxX = Math.max(1, Math.round(startX / step));
  const endIdxX = Math.floor((endX - 1e-6) / step);
  const startIdxY = Math.max(1, Math.round(startY / step));
  const endIdxY = Math.floor((endY - 1e-6) / step);

  ctx.save();
  ctx.lineWidth = 1 / zoom;

  // Minor lines
  ctx.strokeStyle = minorColor;
  ctx.beginPath();
  for (let ix = startIdxX; ix <= endIdxX; ix++) {
    if (ix % safeMajor === 0) continue;
    const x = ix * step;
    ctx.moveTo(x, yTop);
    ctx.lineTo(x, yBot);
  }
  for (let iy = startIdxY; iy <= endIdxY; iy++) {
    if (iy % safeMajor === 0) continue;
    const y = iy * step;
    ctx.moveTo(xLeft, y);
    ctx.lineTo(xRight, y);
  }
  ctx.stroke();

  // Major lines
  ctx.strokeStyle = majorColor;
  ctx.beginPath();
  for (let ix = startIdxX; ix <= endIdxX; ix++) {
    if (ix % safeMajor !== 0) continue;
    const x = ix * step;
    ctx.moveTo(x, yTop);
    ctx.lineTo(x, yBot);
  }
  for (let iy = startIdxY; iy <= endIdxY; iy++) {
    if (iy % safeMajor !== 0) continue;
    const y = iy * step;
    ctx.moveTo(xLeft, y);
    ctx.lineTo(xRight, y);
  }
  ctx.stroke();

  ctx.restore();
}


/**
 * Render only the document's visible vector paths and clipping masks (no backdrop,
 * no artboard fill, no grid, no selection overlays). Used by 300 DPI transparent PNG export.
 */
export function renderDocumentArtwork(
  ctx: CanvasRenderingContext2D,
  doc: DraftlineDocument
): void {
  const renderedClipGroups = new Set<string>();
  for (const path of doc.paths) {
    if (!path.visible || path.anchors.length === 0) continue;
    if (path.clipGroupId) {
      const cid = path.clipGroupId;
      if (renderedClipGroups.has(cid)) continue;
      renderedClipGroups.add(cid);
      const mask = doc.paths.find(
        (p) => p.clipGroupId === cid && p.isClipMask && p.visible && p.anchors.length >= 2
      );
      const children = doc.paths.filter(
        (p) => p.clipGroupId === cid && !p.isClipMask && p.visible && p.anchors.length > 0
      );
      if (mask) {
        ctx.save();
        if (path2dSupported) {
          ctx.clip(getPath2D(mask), "evenodd");
        } else {
          traceVectorPath(ctx, mask);
          ctx.clip("evenodd");
        }
        for (const child of children) {
          drawVectorPath(ctx, child, doc);
        }
        ctx.restore();
        if (mask.style.stroke && mask.style.strokeWidth > 0) {
          drawVectorPath(ctx, mask, doc);
        }
      } else {
        for (const child of children) {
          drawVectorPath(ctx, child, doc);
        }
      }
      continue;
    }
    drawVectorPath(ctx, path, doc);
  }
}

export function renderViewport(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  doc: DraftlineDocument,
  viewport: ViewportState,
  overlay: RenderOverlayState
): void {
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // 1. Workspace backdrop
  ctx.fillStyle = "#16191f";
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  // 2. World-space pass (Artboard + Grid + Vector Paths)
  ctx.save();
  ctx.translate(viewport.panX, viewport.panY);
  ctx.scale(viewport.zoom, viewport.zoom);

  const { artboard } = doc;

  // Live Artboard Tool (Shift+O) preview: while dragging, the artboard surface is drawn
  // at the live draft rect instead of the committed bounds.
  const liveAb =
    overlay.activeTool === "artboard" && overlay.artboardDraftRect
      ? normalizeRectLocal(overlay.artboardDraftRect)
      : null;
  const abX = liveAb ? liveAb.x : 0;
  const abY = liveAb ? liveAb.y : 0;
  const abW = liveAb ? liveAb.width : artboard.width;
  const abH = liveAb ? liveAb.height : artboard.height;

  if (liveAb) {
    // Faint ghost outline of the original artboard for before/after comparison.
    ctx.save();
    ctx.strokeStyle = "rgba(226, 232, 240, 0.38)";
    ctx.lineWidth = 1 / viewport.zoom;
    ctx.setLineDash([5 / viewport.zoom, 4 / viewport.zoom]);
    ctx.strokeRect(0, 0, artboard.width, artboard.height);
    ctx.restore();
  }

  // Lightweight artboard drop shadow: a few flat offset rectangles instead of a
  // large Gaussian shadowBlur, which is very expensive (often software-rendered)
  // on older integrated GPUs such as the Surface Pro 4's Intel HD 520.
  ctx.save();
  const px = 1 / viewport.zoom;
  ctx.fillStyle = "rgba(0, 0, 0, 0.10)";
  ctx.fillRect(abX - 6 * px, abY - 2 * px, abW + 12 * px, abH + 12 * px);
  ctx.fillStyle = "rgba(0, 0, 0, 0.14)";
  ctx.fillRect(abX - 3 * px, abY, abW + 6 * px, abH + 8 * px);
  ctx.fillStyle = "rgba(0, 0, 0, 0.22)";
  ctx.fillRect(abX - 1 * px, abY + 2 * px, abW + 2 * px, abH + 4 * px);
  ctx.restore();

  ctx.fillStyle = overlay.outlineView
    ? "#f8fafc"
    : artboard.background === "transparent"
      ? "#ffffff"
      : artboard.background;
  ctx.fillRect(abX, abY, abW, abH);

  // Artboard crisp outline
  ctx.strokeStyle = overlay.outlineView ? "rgba(15, 23, 42, 0.25)" : "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 1 / viewport.zoom;
  ctx.strokeRect(abX, abY, abW, abH);

  // Optional Grid (offset + clipped to the live draft rect while adjusting)
  if (overlay.showGrid && abW > 0 && abH > 0) {
    const unitGrid = getUnitGridConfig(artboard.unit);
    const activeGridStep = overlay.gridSize > 0 ? overlay.gridSize : unitGrid.minorStep;
    const darkBg = !overlay.outlineView && artboard.background !== "transparent" && isDarkHex(artboard.background);
    if (liveAb) {
      ctx.save();
      ctx.translate(abX, abY);
      drawGrid(ctx, abW, abH, activeGridStep, unitGrid.majorEvery, darkBg, viewport, cssWidth, cssHeight, abX, abY);
      ctx.restore();
    } else {
      drawGrid(ctx, artboard.width, artboard.height, activeGridStep, unitGrid.majorEvery, darkBg, viewport, cssWidth, cssHeight);
    }
  }

  // Document Vector Paths (with non-destructive Clipping Mask group support)
  if (overlay.outlineView) {
    for (const path of doc.paths) {
      drawVectorPathWireframe(ctx, path, viewport.zoom, overlay.selectedPathIds.has(path.id));
    }
    if (overlay.shapePreview) {
      drawVectorPathWireframe(ctx, overlay.shapePreview, viewport.zoom, true);
    }
  } else {
    const renderedClipGroups = new Set<string>();
    for (const path of doc.paths) {
      if (!path.visible || path.anchors.length === 0) continue;
      if (path.clipGroupId) {
        const cid = path.clipGroupId;
        if (renderedClipGroups.has(cid)) continue;
        renderedClipGroups.add(cid);
        const mask = doc.paths.find(
          (p) => p.clipGroupId === cid && p.isClipMask && p.visible && p.anchors.length >= 2
        );
        const children = doc.paths.filter(
          (p) => p.clipGroupId === cid && !p.isClipMask && p.visible && p.anchors.length > 0
        );
        if (mask) {
          ctx.save();
          if (path2dSupported) {
            ctx.clip(getPath2D(mask), "evenodd");
          } else {
            traceVectorPath(ctx, mask);
            ctx.clip("evenodd");
          }
          for (const child of children) {
            drawVectorPath(ctx, child, doc);
          }
          ctx.restore();
          // If the user explicitly applied a stroke to the mask path later, render it on top
          if (mask.style.stroke && mask.style.strokeWidth > 0) {
            drawVectorPath(ctx, mask, doc);
          }
        } else {
          for (const child of children) {
            drawVectorPath(ctx, child, doc);
          }
        }
        continue;
      }
      drawVectorPath(ctx, path, doc);
    }
    if (overlay.shapePreview) {
      drawVectorPath(ctx, overlay.shapePreview, doc);
    }
  }

  // Phase 2 Bitmap Notebook frames & badges
  for (const path of doc.paths) {
    if (!path.visible || path.kind !== "bitmap-notebook" || path.anchors.length < 4) continue;
    const isActiveNb =
      overlay.studioMode === "bitmap" &&
      Boolean(overlay.activeBitmapNotebookId) &&
      path.bitmapNotebookId === overlay.activeBitmapNotebookId;
    const isSelectedNb = overlay.selectedPathIds.has(path.id);

    if (isActiveNb) {
      ctx.save();
      traceVectorPath(ctx, path);
      ctx.strokeStyle = "#2ef2d6";
      ctx.lineWidth = 2 / viewport.zoom;
      ctx.setLineDash([8 / viewport.zoom, 5 / viewport.zoom]);
      ctx.stroke();
      ctx.restore();
    } else if (isSelectedNb && overlay.studioMode !== "bitmap") {
      const b = getPathBounds(path);
      ctx.save();
      const pad = 4 / viewport.zoom;
      const bw = 28 / viewport.zoom;
      const bh = 16 / viewport.zoom;
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      ctx.strokeStyle = "#2ef2d6";
      ctx.lineWidth = 1 / viewport.zoom;
      ctx.fillRect(b.x + pad, b.y + pad, bw, bh);
      ctx.strokeRect(b.x + pad, b.y + pad, bw, bh);
      ctx.fillStyle = "#2ef2d6";
      ctx.font = `700 ${10 / viewport.zoom}px system-ui, sans-serif`;
      ctx.textBaseline = "middle";
      ctx.fillText("NB", b.x + pad + 6 / viewport.zoom, b.y + pad + bh / 2);
      ctx.restore();
    } else if (overlay.studioMode !== "bitmap") {
      // Faint frame so even a freshly created blank notebook is easy to spot on the artboard
      ctx.save();
      traceVectorPath(ctx, path);
      ctx.strokeStyle = "rgba(46, 242, 214, 0.28)";
      ctx.lineWidth = 1 / viewport.zoom;
      ctx.setLineDash([4 / viewport.zoom, 4 / viewport.zoom]);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Live Offset Path preview overlay (high contrast on both light artboards & dark shapes)
  if (overlay.offsetPreviewPaths && overlay.offsetPreviewPaths.length > 0) {
    ctx.save();
    for (const op of overlay.offsetPreviewPaths) {
      traceVectorPath(ctx, op);
      ctx.fillStyle = "rgba(0, 212, 184, 0.14)";
      if (op.closed) ctx.fill("evenodd");
      // Dark halo under-stroke for crisp contrast against white artboards
      ctx.strokeStyle = "rgba(11, 8, 20, 0.88)";
      ctx.lineWidth = 3.8 / viewport.zoom;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.setLineDash([]);
      ctx.stroke();
      // Vivid cyan-teal dashed stroke on top for contrast against dark shapes
      ctx.strokeStyle = "#2ef2d6";
      ctx.lineWidth = 2.1 / viewport.zoom;
      ctx.setLineDash([7 / viewport.zoom, 4 / viewport.zoom]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  ctx.restore();

  // 3. Screen-space crisp UI overlays (selection boxes, handles, anchors, pen/pencil previews)
  const selectedPaths = doc.paths.filter((p) => p.visible && overlay.selectedPathIds.has(p.id));

  // Direct on-canvas inline text editing highlight & blinking caret
  if (overlay.inlineTextEdit) {
    const editPath = doc.paths.find(
      (p) => p.visible && p.id === overlay.inlineTextEdit!.pathId && p.kind === "text" && p.text
    );
    if (editPath) {
      ctx.save();
      ctx.translate(viewport.panX, viewport.panY);
      ctx.scale(viewport.zoom, viewport.zoom);
      drawInlineTextOverlay(ctx, editPath, overlay.inlineTextEdit, viewport.zoom);
      ctx.restore();
    }
  }

  // Auto-Hover Type on Path: crisp cyan-teal highlight over hovered non-text path
  if (overlay.activeTool === "type" && overlay.typeHoverPathId) {
    const hoverPath = doc.paths.find(
      (p) => p.visible && p.id === overlay.typeHoverPathId && p.kind !== "text"
    );
    if (hoverPath) {
      ctx.save();
      ctx.translate(viewport.panX, viewport.panY);
      ctx.scale(viewport.zoom, viewport.zoom);
      ctx.strokeStyle = "#2ef2d6";
      ctx.lineWidth = 2.2 / viewport.zoom;
      ctx.shadowColor = "rgba(46, 242, 214, 0.55)";
      ctx.shadowBlur = 8;
      strokeVectorPathOutline(ctx, hoverPath);
      ctx.restore();
    }
  }

  // Highlight selected path skeletons subtly
  if (selectedPaths.length > 0 && shouldShowVectorSelectionHandles(overlay.studioMode)) {
    ctx.save();
    ctx.translate(viewport.panX, viewport.panY);
    ctx.scale(viewport.zoom, viewport.zoom);
    ctx.strokeStyle = "#c084fc";
    ctx.lineWidth = 1.25 / viewport.zoom;
    for (const p of selectedPaths) {
      if (p.kind === "text" && p.text?.textOnPath) {
        // Draw dashed curved guide path for Type on Path
        ctx.save();
        ctx.strokeStyle = "rgba(46, 242, 214, 0.65)";
        ctx.setLineDash([5 / viewport.zoom, 4 / viewport.zoom]);
        ctx.beginPath();
        traceVectorPath(ctx, { ...p, anchors: p.text.textOnPath.anchors, closed: p.text.textOnPath.closed, subpaths: undefined });
        ctx.stroke();
        ctx.restore();
      } else {
        strokeVectorPathOutline(ctx, p);
      }
    }
    ctx.restore();
  }

  // Select Tool: Bounding box + 8 resize handles + rotation handle
  if (
    overlay.activeTool === "select" &&
    selectedPaths.length > 0 &&
    shouldShowVectorSelectionHandles(overlay.studioMode)
  ) {
    const bounds = getSelectionBounds(selectedPaths);
    if (bounds) {
      const tl = worldToScreen({ x: bounds.x, y: bounds.y }, viewport);
      const br = worldToScreen(
        { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
        viewport
      );

      ctx.save();
      ctx.strokeStyle = "#c084fc";
      ctx.lineWidth = 1.25;
      ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

      const handles = getTransformHandles(bounds, viewport.zoom);
      const topMid = worldToScreen(handles.n, viewport);
      const rotPt = worldToScreen(handles.rotate, viewport);

      // Rotation stem
      ctx.beginPath();
      ctx.moveTo(topMid.x, topMid.y);
      ctx.lineTo(rotPt.x, rotPt.y);
      ctx.stroke();

      // Rotation knob
      ctx.beginPath();
      ctx.arc(rotPt.x, rotPt.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = "#0f172a";
      ctx.fill();
      ctx.strokeStyle = "#c084fc";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // 8 resize handles
      const resizeIds: (keyof typeof handles)[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
      for (const id of resizeIds) {
        const pt = worldToScreen(handles[id], viewport);
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#a855f7";
        ctx.lineWidth = 1.5;
        ctx.fillRect(pt.x - 4, pt.y - 4, 8, 8);
        ctx.strokeRect(pt.x - 4, pt.y - 4, 8, 8);
      }
      ctx.restore();
    }

    // Key Object highlight when Align To = Key Object and 2+ logical units are selected
    if (overlay.alignTarget === "keyObject") {
      const units = buildAlignUnits(doc.paths, overlay.selectedPathIds);
      if (units.length >= 2) {
        const keyUnit = resolveKeyUnit(units, overlay.keyObjectId ?? null, []);
        if (keyUnit) {
          const ktl = worldToScreen({ x: keyUnit.bounds.minX, y: keyUnit.bounds.minY }, viewport);
          const kbr = worldToScreen({ x: keyUnit.bounds.maxX, y: keyUnit.bounds.maxY }, viewport);
          const kw = Math.max(2, kbr.x - ktl.x);
          const kh = Math.max(2, kbr.y - ktl.y);
          ctx.save();
          // Outer contrast halo
          ctx.strokeStyle = "rgba(15, 23, 42, 0.72)";
          ctx.lineWidth = 4.5;
          ctx.strokeRect(ktl.x - 1, ktl.y - 1, kw + 2, kh + 2);
          // Crisp double-weight cyan/teal Key Object outline
          ctx.strokeStyle = "#2ef2d6";
          ctx.lineWidth = 2.5;
          ctx.strokeRect(ktl.x - 1, ktl.y - 1, kw + 2, kh + 2);
          // Tiny "KEY" pill tag at top-left corner
          const tagW = 30;
          const tagH = 15;
          const tagX = ktl.x - 1;
          const tagY = Math.max(4, ktl.y - tagH - 4);
          ctx.fillStyle = "#2ef2d6";
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") {
            ctx.roundRect(tagX, tagY, tagW, tagH, 3);
          } else {
            ctx.rect(tagX, tagY, tagW, tagH);
          }
          ctx.fill();
          ctx.fillStyle = "#0f172a";
          ctx.font = "700 9px system-ui, -apple-system, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("KEY", tagX + tagW / 2, tagY + tagH / 2 + 0.5);
          ctx.restore();
        }
      }
    }
  }

  // Direct Select / Anchor Point tools: anchors & cubic Bezier control handles
  const anchorToolActive =
    (overlay.activeTool === "directSelect" || overlay.activeTool === "anchorPoint") &&
    shouldShowVectorSelectionHandles(overlay.studioMode);
  if (anchorToolActive) {
    const selAnchors = anchorSelectionSet(overlay.selectedAnchors);
    if (overlay.marqueeAnchors) {
      for (const r of overlay.marqueeAnchors) selAnchors.add(anchorKey(r.pathId, r.anchorId));
    }
    const hover = overlay.hoverAnchor;

    // Anchors that display their Bezier handles
    const handleAnchors = new Set<string>(selAnchors);
    if (hover) handleAnchors.add(anchorKey(hover.pathId, hover.anchorId));
    const seg = overlay.selectedSegment;
    if (seg) {
      const sp = doc.paths.find((p) => p.id === seg.pathId);
      if (sp && sp.anchors.length > 1) {
        const a0 = sp.anchors[seg.segIndex];
        const a1 = sp.anchors[(seg.segIndex + 1) % sp.anchors.length];
        if (a0) handleAnchors.add(anchorKey(sp.id, a0.id));
        if (a1) handleAnchors.add(anchorKey(sp.id, a1.id));
      }
    }
    if (overlay.selectedHandle) {
      handleAnchors.add(anchorKey(overlay.selectedHandle.pathId, overlay.selectedHandle.anchorId));
    }

    // Paths that show their anchors: selected paths, paths owning selected
    // anchors (marquee can select anchors across paths), and the hovered path.
    const shown = new Set<string>(selectedPaths.map((p) => p.id));
    for (const r of overlay.selectedAnchors) shown.add(r.pathId);
    if (hover) shown.add(hover.pathId);
    if (seg) shown.add(seg.pathId);

    ctx.save();
    // Pass 1: anchors
    for (const p of doc.paths) {
      if (!p.visible || !shown.has(p.id)) continue;
      for (const a of contourAnchors(p)) {
        const key = anchorKey(p.id, a.id);
        const isSel = selAnchors.has(key);
        const sp = worldToScreen(a, viewport);
        const sz = isSel ? 4.5 : 4;
        ctx.fillStyle = isSel ? "#c084fc" : "#ffffff";
        ctx.strokeStyle = isSel ? "#0369a1" : "#a855f7";
        ctx.lineWidth = isSel ? 1.75 : 1.5;
        ctx.fillRect(sp.x - sz, sp.y - sz, sz * 2, sz * 2);
        ctx.strokeRect(sp.x - sz, sp.y - sz, sz * 2, sz * 2);
      }
    }
    // Pass 2: handle lines & tips drawn ON TOP of anchors so they stay visible
    for (const p of doc.paths) {
      if (!p.visible || !shown.has(p.id)) continue;
      for (const a of contourAnchors(p)) {
        if (!handleAnchors.has(anchorKey(p.id, a.id))) continue;
        const sp = worldToScreen(a, viewport);
        for (const side of ["in", "out"] as const) {
          const h = side === "in" ? a.inHandle : a.outHandle;
          if (!h) continue;
          const sh = worldToScreen(h, viewport);
          if (Math.hypot(sh.x - sp.x, sh.y - sp.y) < 2) continue;
          const isSelHandle =
            overlay.selectedHandle?.pathId === p.id &&
            overlay.selectedHandle?.anchorId === a.id &&
            overlay.selectedHandle?.handle === side;

          ctx.beginPath();
          ctx.moveTo(sp.x, sp.y);
          ctx.lineTo(sh.x, sh.y);
          ctx.strokeStyle = "#ec4899";
          ctx.lineWidth = 1.1;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(sh.x, sh.y, isSelHandle ? 5.2 : 4.2, 0, Math.PI * 2);
          ctx.fillStyle = isSelHandle ? "#ec4899" : "#ffffff";
          ctx.fill();
          ctx.strokeStyle = "#be185d";
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // Direct Select: Live Corner widgets on selected sharp corners
  if (overlay.activeTool === "directSelect") {
    const corners = getLiveCorners(doc, overlay.selectedPathIds, overlay.selectedAnchors);
    if (corners.length > 0) {
      ctx.save();
      for (const c of corners) {
        const w = cornerWidgetWorldPos(c, viewport.zoom);
        const sp = worldToScreen(w.pos, viewport);
        const cp = worldToScreen(c.corner, viewport);
        // faint connector toward the corner
        ctx.beginPath();
        ctx.moveTo(cp.x, cp.y);
        ctx.lineTo(sp.x, sp.y);
        ctx.strokeStyle = "rgba(2, 132, 199, 0.35)";
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.strokeStyle = "#a855f7";
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 1.4, 0, Math.PI * 2);
        ctx.fillStyle = "#a855f7";
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // Pen Tool Live Preview
  if (overlay.penPreview && overlay.penPreview.anchors.length > 0) {
    const { anchors, cursor, snapClose } = overlay.penPreview;
    ctx.save();

    // Existing segments
    ctx.save();
    ctx.translate(viewport.panX, viewport.panY);
    ctx.scale(viewport.zoom, viewport.zoom);
    ctx.beginPath();
    ctx.moveTo(anchors[0].x, anchors[0].y);
    for (let i = 0; i < anchors.length - 1; i++) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (!a.outHandle && !b.inHandle) {
        ctx.lineTo(b.x, b.y);
      } else {
        const c1 = a.outHandle ?? a;
        const c2 = b.inHandle ?? b;
        ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, b.x, b.y);
      }
    }
    ctx.strokeStyle = "#c084fc";
    ctx.lineWidth = 1.8 / viewport.zoom;
    ctx.stroke();

    // Rubber-band next segment to cursor
    if (cursor) {
      const last = anchors[anchors.length - 1];
      const target = snapClose ? anchors[0] : cursor;
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      if (last.outHandle) {
        ctx.bezierCurveTo(
          last.outHandle.x,
          last.outHandle.y,
          target.x,
          target.y,
          target.x,
          target.y
        );
      } else {
        ctx.lineTo(target.x, target.y);
      }
      ctx.strokeStyle = "rgba(56, 189, 248, 0.7)";
      ctx.setLineDash([5 / viewport.zoom, 4 / viewport.zoom]);
      ctx.lineWidth = 1.3 / viewport.zoom;
      ctx.stroke();
    }
    ctx.restore();

    // Anchors & handles in screen space
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const sp = worldToScreen(a, viewport);
      for (const h of [a.inHandle, a.outHandle]) {
        if (!h) continue;
        const sh = worldToScreen(h, viewport);
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(sh.x, sh.y);
        ctx.strokeStyle = "#f472b6";
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sh.x, sh.y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.strokeStyle = "#db2777";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      if (i === 0 && snapClose) {
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 8, 0, Math.PI * 2);
        ctx.strokeStyle = "#22c55e";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.fillStyle = i === anchors.length - 1 ? "#c084fc" : "#ffffff";
      ctx.strokeStyle = "#a855f7";
      ctx.lineWidth = 1.5;
      ctx.fillRect(sp.x - 4, sp.y - 4, 8, 8);
      ctx.strokeRect(sp.x - 4, sp.y - 4, 8, 8);
    }

    ctx.restore();
  }

  // Pencil Live Stroke Preview
  if (overlay.pencilPoints && overlay.pencilPoints.length > 1) {
    ctx.save();
    ctx.translate(viewport.panX, viewport.panY);
    ctx.scale(viewport.zoom, viewport.zoom);
    ctx.beginPath();
    ctx.moveTo(overlay.pencilPoints[0].x, overlay.pencilPoints[0].y);
    for (let i = 1; i < overlay.pencilPoints.length; i++) {
      ctx.lineTo(overlay.pencilPoints[i].x, overlay.pencilPoints[i].y);
    }
    ctx.strokeStyle = "#c084fc";
    ctx.lineWidth = 2 / viewport.zoom;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  }

  // Marquee Selection Box
  if (overlay.marquee) {
    const tl = worldToScreen({ x: overlay.marquee.x, y: overlay.marquee.y }, viewport);
    const br = worldToScreen(
      {
        x: overlay.marquee.x + overlay.marquee.width,
        y: overlay.marquee.y + overlay.marquee.height
      },
      viewport
    );
    const rx = Math.min(tl.x, br.x);
    const ry = Math.min(tl.y, br.y);
    const rw = Math.abs(br.x - tl.x);
    const rh = Math.abs(br.y - tl.y);

    ctx.save();
    ctx.fillStyle = "rgba(168, 85, 247, 0.16)";
    ctx.strokeStyle = "#c084fc";
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.restore();
  }

  // Corner radius readout pill while dragging a live corner widget
  if (overlay.cornerLabel) {
    const { screen, text } = overlay.cornerLabel;
    ctx.save();
    ctx.font = "11px system-ui, -apple-system, Segoe UI, sans-serif";
    const tw = ctx.measureText(text).width;
    const pw = tw + 12;
    const ph = 18;
    const x = screen.x;
    const y = screen.y;
    ctx.beginPath();
    const rr = 5;
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + pw, y, x + pw, y + ph, rr);
    ctx.arcTo(x + pw, y + ph, x, y + ph, rr);
    ctx.arcTo(x, y + ph, x, y, rr);
    ctx.arcTo(x, y, x + pw, y, rr);
    ctx.closePath();
    ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
    ctx.fill();
    ctx.fillStyle = "#f8fafc";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + 6, y + ph / 2 + 0.5);
    ctx.restore();
  }

  // Smart Guides (magenta alignment lines & tick markers)
  if (overlay.smartGuides && overlay.smartGuides.length > 0) {
    ctx.save();
    ctx.strokeStyle = "#2ef2d6";
    ctx.lineWidth = 1;
    for (const g of overlay.smartGuides) {
      if (g.orientation === "vertical") {
        const a = worldToScreen({ x: g.pos, y: g.from }, viewport);
        const b = worldToScreen({ x: g.pos, y: g.to }, viewport);
        const x = Math.round(a.x) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, a.y - 8);
        ctx.lineTo(x, b.y + 8);
        ctx.stroke();
      } else {
        const a = worldToScreen({ x: g.from, y: g.pos }, viewport);
        const b = worldToScreen({ x: g.to, y: g.pos }, viewport);
        const y = Math.round(a.y) + 0.5;
        ctx.beginPath();
        ctx.moveTo(a.x - 8, y);
        ctx.lineTo(b.x + 8, y);
        ctx.stroke();
      }
      // Small cross/tick marks at aligned points
      for (const m of g.markers) {
        const sm = worldToScreen(m, viewport);
        ctx.beginPath();
        ctx.moveTo(sm.x - 3, sm.y - 3);
        ctx.lineTo(sm.x + 3, sm.y + 3);
        ctx.moveTo(sm.x + 3, sm.y - 3);
        ctx.lineTo(sm.x - 3, sm.y + 3);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Smart Pen hover (+) / (-) indicator on existing path segments & anchors
  if (overlay.penHover) {
    const sp = worldToScreen(overlay.penHover.point, viewport);
    const isAdd = overlay.penHover.kind === "add";
    ctx.save();
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = isAdd ? "#10b981" : "#ef4444";
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Small + or - badge offset slightly to bottom-right
    const bx = sp.x + 11;
    const by = sp.y + 11;
    ctx.beginPath();
    ctx.arc(bx, by, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
    ctx.fill();
    ctx.strokeStyle = isAdd ? "#34d399" : "#f87171";
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(bx - 3, by);
    ctx.lineTo(bx + 3, by);
    if (isAdd) {
      ctx.moveTo(bx, by - 3);
      ctx.lineTo(bx, by + 3);
    }
    ctx.stroke();
    ctx.restore();
  }


  // Gradient Mesh Grid & Node Overlay (when Mesh tool is active)
  if (overlay.activeTool === "mesh") {
    const selMeshKey = new Set(
      (overlay.selectedMeshNodes ?? []).map((r) => `${r.pathId}:${r.nodeId}`)
    );
    for (const path of doc.paths) {
      if (!path.visible || !path.mesh) continue;
      const mesh = path.mesh;
      ctx.save();
      // Draw horizontal & vertical mesh grid curves
      ctx.strokeStyle = "rgba(192, 132, 252, 0.78)";
      ctx.lineWidth = 1.1;
      for (let r = 0; r < mesh.rows; r++) {
        ctx.beginPath();
        for (let c = 0; c < mesh.cols; c++) {
          const sp = worldToScreen(getMeshNodeAt(mesh, r, c), viewport);
          if (c === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        }
        ctx.stroke();
      }
      for (let c = 0; c < mesh.cols; c++) {
        ctx.beginPath();
        for (let r = 0; r < mesh.rows; r++) {
          const sp = worldToScreen(getMeshNodeAt(mesh, r, c), viewport);
          if (r === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        }
        ctx.stroke();
      }
      // Draw mesh color nodes
      for (const node of mesh.nodes) {
        const sp = worldToScreen(node, viewport);
        const isSel = selMeshKey.has(`${path.id}:${node.id}`);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, isSel ? 6.5 : 5, 0, Math.PI * 2);
        ctx.fillStyle = node.color;
        ctx.fill();
        ctx.lineWidth = isSel ? 2.4 : 1.5;
        ctx.strokeStyle = isSel ? "#2ef2d6" : "#f3efff";
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // Shape Builder Live Region Highlight & Drag Trail Overlay
  if (overlay.activeTool === "shapeBuilder" && overlay.shapeBuilderOverlay) {
    const sb = overlay.shapeBuilderOverlay;
    ctx.save();
    for (const region of sb.regions) {
      const isTouched = sb.touchedRegionIds.has(region.id);
      const isHovered = sb.hoveredRegionId === region.id;
      if (!isTouched && !isHovered) {
        // Subtle region boundary outline so user sees every buildable cell
        ctx.beginPath();
        for (const ring of region.polygon) {
          for (let i = 0; i < ring.length; i++) {
            const sp = worldToScreen({ x: ring[i][0], y: ring[i][1] }, viewport);
            if (i === 0) ctx.moveTo(sp.x, sp.y);
            else ctx.lineTo(sp.x, sp.y);
          }
          ctx.closePath();
        }
        ctx.strokeStyle = "rgba(192, 132, 252, 0.35)";
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
        continue;
      }

      ctx.beginPath();
      for (const ring of region.polygon) {
        for (let i = 0; i < ring.length; i++) {
          const sp = worldToScreen({ x: ring[i][0], y: ring[i][1] }, viewport);
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        }
        ctx.closePath();
      }
      ctx.fillStyle = sb.eraseMode
        ? isTouched
          ? "rgba(244, 63, 94, 0.38)"
          : "rgba(244, 63, 94, 0.22)"
        : isTouched
          ? "rgba(46, 242, 214, 0.32)"
          : "rgba(168, 85, 247, 0.24)";
      ctx.fill("evenodd");
      ctx.strokeStyle = sb.eraseMode ? "#fb7185" : isTouched ? "#2ef2d6" : "#c084fc";
      ctx.lineWidth = isTouched ? 2.2 : 1.6;
      ctx.stroke();
    }

    if (sb.trail.length > 1) {
      ctx.beginPath();
      const first = worldToScreen(sb.trail[0], viewport);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < sb.trail.length; i++) {
        const sp = worldToScreen(sb.trail[i], viewport);
        ctx.lineTo(sp.x, sp.y);
      }
      ctx.strokeStyle = sb.eraseMode ? "#fb7185" : "#2ef2d6";
      ctx.lineWidth = 2.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  // Artboard Adjustment Tool (Shift+O) overlay: highlighted boundary, 8 resize handles, live W x H badge
  if (overlay.activeTool === "artboard") {
    const abRect: Rect = overlay.artboardDraftRect ?? {
      x: 0,
      y: 0,
      width: doc.artboard.width,
      height: doc.artboard.height
    };
    const tl = worldToScreen({ x: abRect.x, y: abRect.y }, viewport);
    const br = worldToScreen({ x: abRect.x + abRect.width, y: abRect.y + abRect.height }, viewport);
    const rx = Math.min(tl.x, br.x);
    const ry = Math.min(tl.y, br.y);
    const rw = Math.abs(br.x - tl.x);
    const rh = Math.abs(br.y - tl.y);

    ctx.save();
    ctx.strokeStyle = "#2ef2d6";
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);

    if (overlay.artboardDraftRect) {
      ctx.fillStyle = "rgba(46, 242, 214, 0.08)";
      ctx.fillRect(rx, ry, rw, rh);
    }

    // 8 corner & edge resize handles
    const handles: Vec2[] = [
      { x: rx, y: ry },
      { x: rx + rw / 2, y: ry },
      { x: rx + rw, y: ry },
      { x: rx + rw, y: ry + rh / 2 },
      { x: rx + rw, y: ry + rh },
      { x: rx + rw / 2, y: ry + rh },
      { x: rx, y: ry + rh },
      { x: rx, y: ry + rh / 2 }
    ];
    for (const h of handles) {
      ctx.fillStyle = "#0b0814";
      ctx.strokeStyle = "#2ef2d6";
      ctx.lineWidth = 2;
      ctx.fillRect(h.x - 4.5, h.y - 4.5, 9, 9);
      ctx.strokeRect(h.x - 4.5, h.y - 4.5, 9, 9);
    }

    // Live W x H badge in active document unit
    const label = `${formatUnit(Math.abs(abRect.width), doc.artboard.unit)} × ${formatUnit(Math.abs(abRect.height), doc.artboard.unit)}`;
    ctx.font = "600 11px Inter, Segoe UI, system-ui, sans-serif";
    const metrics = ctx.measureText(label);
    const bw = metrics.width + 14;
    const bh = 22;
    const bx = Math.max(8, Math.min(cssWidth - bw - 8, rx + rw - bw));
    const by = ry >= bh + 10 ? ry - bh - 8 : ry + 8;
    ctx.fillStyle = "rgba(18, 13, 33, 0.94)";
    ctx.strokeStyle = "#2ef2d6";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#f3efff";
    ctx.fillText(label, bx + 7, by + 15);
    ctx.restore();
  }

  // On-canvas Gradient Annotator overlay (Gradient Tool: G) — unified across single path, groups, or multi-selections
  if (overlay.activeTool === "gradient" && selectedPaths.length > 0) {
    const gradBar = getSelectionGradientBar(doc.paths, overlay.selectedPathIds);
    if (gradBar) {
      const { start, end } = gradBar;
      const sPt = worldToScreen(start, viewport);
      const ePt = worldToScreen(end, viewport);
      const sorted = sortGradientStops(gradBar.gradient.stops);

      ctx.save();
      // Dark halo line + bright center line
      ctx.strokeStyle = "rgba(11, 8, 20, 0.85)";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(sPt.x, sPt.y);
      ctx.lineTo(ePt.x, ePt.y);
      ctx.stroke();

      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.75;
      ctx.beginPath();
      ctx.moveTo(sPt.x, sPt.y);
      ctx.lineTo(ePt.x, ePt.y);
      ctx.stroke();

      // Radial circle guide when radial
      if (gradBar.gradient.type === "radial") {
        const radiusScreen = Math.hypot(ePt.x - sPt.x, ePt.y - sPt.y);
        ctx.strokeStyle = "rgba(46, 242, 214, 0.65)";
        ctx.lineWidth = 1.25;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(sPt.x, sPt.y, radiusScreen, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Hover "+" preview where clicking the bar adds a new color stop
      const gHover = overlay.gradientHover;
      if (gHover && gHover.kind === "add") {
        const hp = gHover.point;
        ctx.save();
        ctx.fillStyle = "rgba(11, 8, 20, 0.85)";
        ctx.beginPath();
        ctx.arc(hp.x, hp.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#2ef2d6";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(hp.x - 3.5, hp.y);
        ctx.lineTo(hp.x + 3.5, hp.y);
        ctx.moveTo(hp.x, hp.y - 3.5);
        ctx.lineTo(hp.x, hp.y + 3.5);
        ctx.stroke();
        ctx.restore();
      }

      // Start / End direction handles: diamonds sitting ON the bar (drag to aim / resize gradient)
      const drawDirectionHandle = (pt: Vec2, accent: string) => {
        ctx.save();
        ctx.translate(pt.x, pt.y);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = "#ffffff";
        ctx.strokeStyle = "#0b0814";
        ctx.lineWidth = 1.5;
        ctx.fillRect(-5.5, -5.5, 11, 11);
        ctx.strokeRect(-5.5, -5.5, 11, 11);
        ctx.fillStyle = accent;
        ctx.fillRect(-2.2, -2.2, 4.4, 4.4);
        ctx.restore();
      };
      drawDirectionHandle(sPt, "#2ef2d6");
      drawDirectionHandle(ePt, "#a855f7");

      // Color stop pins: colored circles offset perpendicular to the bar with a short stem,
      // so stops at 0% / 100% never collide with the Start / End direction handles.
      const pinNormal = gradientPinNormal(sPt, ePt);
      const removingId = overlay.gradientStopRemovingId ?? null;
      for (const st of sorted) {
        const ax = sPt.x + (ePt.x - sPt.x) * st.offset;
        const ay = sPt.y + (ePt.y - sPt.y) * st.offset;
        const pin = gradientStopPinScreen(sPt, ePt, st.offset);
        const isSel = overlay.selectedGradientStopId === st.id;
        const isRemoving = removingId === st.id;
        const r = isSel ? 7.5 : 6;

        // stem
        ctx.strokeStyle = "rgba(11, 8, 20, 0.9)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(pin.x - pinNormal.x * r, pin.y - pinNormal.y * r);
        ctx.stroke();
        ctx.strokeStyle = isSel ? "#2ef2d6" : "#ffffff";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(pin.x - pinNormal.x * r, pin.y - pinNormal.y * r);
        ctx.stroke();

        // tick on the bar at the stop position
        ctx.fillStyle = isSel ? "#2ef2d6" : "#ffffff";
        ctx.beginPath();
        ctx.arc(ax, ay, 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        if (isRemoving) ctx.globalAlpha = 0.4;
        // dark outer ring for contrast
        ctx.fillStyle = "#0b0814";
        ctx.beginPath();
        ctx.arc(pin.x, pin.y, r + 2.2, 0, Math.PI * 2);
        ctx.fill();
        // selection highlight ring
        ctx.strokeStyle = isSel ? "#c084fc" : "#ffffff";
        ctx.lineWidth = isSel ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.arc(pin.x, pin.y, r + 1, 0, Math.PI * 2);
        ctx.stroke();
        // stop color
        ctx.fillStyle = hexWithOpacity(st.color, st.opacity);
        ctx.beginPath();
        ctx.arc(pin.x, pin.y, r - 0.5, 0, Math.PI * 2);
        ctx.fill();
        if (isRemoving) {
          ctx.globalAlpha = 1;
          ctx.strokeStyle = "#ff4d6d";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(pin.x - 5, pin.y - 5);
          ctx.lineTo(pin.x + 5, pin.y + 5);
          ctx.moveTo(pin.x + 5, pin.y - 5);
          ctx.lineTo(pin.x - 5, pin.y + 5);
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.restore();
    }
  }


  // User drag-out guides (cyan dashed lines across the viewport)
  if (overlay.showUserGuides !== false) {
    const guides = doc.guides ?? [];
    if (guides.length > 0 || overlay.draggingGuide) {
      ctx.save();
      const drawGuideLine = (
        orientation: "horizontal" | "vertical",
        pos: number,
        removing: boolean,
        selected: boolean
      ) => {
        ctx.strokeStyle = removing
          ? "rgba(248, 113, 113, 0.9)"
          : selected
            ? "#fbbf24"
            : "rgba(34, 211, 238, 0.85)";
        ctx.lineWidth = selected ? 2 : 1;
        ctx.setLineDash(selected ? [] : [5, 4]);
        ctx.beginPath();
        if (orientation === "horizontal") {
          const sy = Math.round(pos * viewport.zoom + viewport.panY) + 0.5;
          ctx.moveTo(overlay.showRulers ? RULER_SIZE : 0, sy);
          ctx.lineTo(cssWidth, sy);
        } else {
          const sx = Math.round(pos * viewport.zoom + viewport.panX) + 0.5;
          ctx.moveTo(sx, overlay.showRulers ? RULER_SIZE : 0);
          ctx.lineTo(sx, cssHeight);
        }
        ctx.stroke();
      };
      for (const g of guides) {
        drawGuideLine(g.orientation, g.pos, false, overlay.selectedGuideId === g.id);
      }
      if (overlay.draggingGuide) {
        drawGuideLine(
          overlay.draggingGuide.orientation,
          overlay.draggingGuide.pos,
          overlay.draggingGuide.removing,
          false
        );
      }
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  // Sleek dark Canvas Rulers (top & left, physical units aligned to artboard 0,0)
  if (overlay.showRulers) {
    const unit = doc.artboard.unit;
    const pxPerUnit = unit === "mm" ? PX_PER_MM : PX_PER_INCH;
    const screenPxPerUnit = pxPerUnit * viewport.zoom;
    // Choose a clean major step in physical units so major labels stay ~65-140px apart
    const steps =
      unit === "mm"
        ? [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]
        : [0.125, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];
    let majorStep = steps[steps.length - 1];
    for (const st of steps) {
      if (st * screenPxPerUnit >= 62) {
        majorStep = st;
        break;
      }
    }
    const minorDivs = unit === "mm" ? 5 : 4;
    const minorStep = majorStep / minorDivs;

    ctx.save();
    // Top ruler strip
    ctx.fillStyle = "#161026";
    ctx.fillRect(RULER_SIZE, 0, cssWidth - RULER_SIZE, RULER_SIZE);
    // Left ruler strip
    ctx.fillRect(0, RULER_SIZE, RULER_SIZE, cssHeight - RULER_SIZE);
    // Borders
    ctx.strokeStyle = "#312452";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(RULER_SIZE, RULER_SIZE - 0.5);
    ctx.lineTo(cssWidth, RULER_SIZE - 0.5);
    ctx.moveTo(RULER_SIZE - 0.5, RULER_SIZE);
    ctx.lineTo(RULER_SIZE - 0.5, cssHeight);
    ctx.stroke();

    ctx.font = "500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillStyle = "#b5aad4";
    ctx.strokeStyle = "rgba(181, 170, 212, 0.42)";

    // Horizontal ticks (top ruler)
    const minUnitX = Math.floor((-viewport.panX / viewport.zoom) / majorStep) * majorStep;
    const maxUnitX = Math.ceil(((cssWidth - viewport.panX) / viewport.zoom) / majorStep) * majorStep;
    ctx.beginPath();
    for (let u = minUnitX; u <= maxUnitX + minorStep * 0.5; u += minorStep) {
      const sx = Math.round(u * pxPerUnit * viewport.zoom + viewport.panX) + 0.5;
      if (sx < RULER_SIZE || sx > cssWidth) continue;
      const isMajor = Math.abs(Math.round(u / majorStep) * majorStep - u) < minorStep * 0.15;
      const tickH = isMajor ? 10 : 5;
      ctx.moveTo(sx, RULER_SIZE);
      ctx.lineTo(sx, RULER_SIZE - tickH);
      if (isMajor) {
        const val = Math.round(u * 1000) / 1000;
        const txt = Object.is(val, -0) ? "0" : String(val);
        ctx.fillText(txt, sx + 3, 10);
      }
    }
    ctx.stroke();

    // Vertical ticks (left ruler)
    const minUnitY = Math.floor((-viewport.panY / viewport.zoom) / majorStep) * majorStep;
    const maxUnitY = Math.ceil(((cssHeight - viewport.panY) / viewport.zoom) / majorStep) * majorStep;
    ctx.beginPath();
    for (let u = minUnitY; u <= maxUnitY + minorStep * 0.5; u += minorStep) {
      const sy = Math.round(u * pxPerUnit * viewport.zoom + viewport.panY) + 0.5;
      if (sy < RULER_SIZE || sy > cssHeight) continue;
      const isMajor = Math.abs(Math.round(u / majorStep) * majorStep - u) < minorStep * 0.15;
      const tickW = isMajor ? 10 : 5;
      ctx.moveTo(RULER_SIZE, sy);
      ctx.lineTo(RULER_SIZE - tickW, sy);
      if (isMajor) {
        const val = Math.round(u * 1000) / 1000;
        const txt = Object.is(val, -0) ? "0" : String(val);
        ctx.save();
        ctx.translate(10, sy + 3);
        ctx.rotate(-Math.PI / 2);
        ctx.textAlign = "right";
        ctx.fillText(txt, 0, 0);
        ctx.restore();
      }
    }
    ctx.stroke();

    // Corner unit badge
    ctx.fillStyle = "#1c1430";
    ctx.fillRect(0, 0, RULER_SIZE, RULER_SIZE);
    ctx.strokeStyle = "#312452";
    ctx.strokeRect(0.5, 0.5, RULER_SIZE - 1, RULER_SIZE - 1);
    ctx.fillStyle = "#2ef2d6";
    ctx.font = "700 8.5px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(unit, RULER_SIZE / 2, 14);
    ctx.restore();
  }

  // Bitmap Move / Manipulate transform box + 8 resize handles + rotation handle
  if (overlay.bitmapTransformBox && overlay.studioMode === "bitmap") {
    drawBitmapTransformBox(ctx, overlay.bitmapTransformBox);
  }

  ctx.restore();
}

function drawBitmapTransformBox(ctx: CanvasRenderingContext2D, box: BitmapTransformBoxOverlay): void {
  const [tl, tr, br, bl] = box.corners;
  const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const topMid = mid(tl, tr);
  ctx.save();
  ctx.setLineDash([]);
  ctx.strokeStyle = "#2ef2d6";
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(tl.x, tl.y);
  ctx.lineTo(tr.x, tr.y);
  ctx.lineTo(br.x, br.y);
  ctx.lineTo(bl.x, bl.y);
  ctx.closePath();
  ctx.stroke();

  // Rotation stem + knob
  ctx.beginPath();
  ctx.moveTo(topMid.x, topMid.y);
  ctx.lineTo(box.rotateHandle.x, box.rotateHandle.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(box.rotateHandle.x, box.rotateHandle.y, 5, 0, Math.PI * 2);
  ctx.fillStyle = "#0f172a";
  ctx.fill();
  ctx.strokeStyle = "#2ef2d6";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const handles = [tl, topMid, tr, mid(tr, br), br, mid(br, bl), bl, mid(bl, tl)];
  for (const pt of handles) {
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#0d9488";
    ctx.lineWidth = 1.5;
    ctx.fillRect(pt.x - 4, pt.y - 4, 8, 8);
    ctx.strokeRect(pt.x - 4, pt.y - 4, 8, 8);
  }
  ctx.restore();
}