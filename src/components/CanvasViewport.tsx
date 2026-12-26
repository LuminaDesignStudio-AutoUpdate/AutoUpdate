import React, { useCallback, useEffect, useRef, useState } from "react";
import type { EditorStore } from "../state/editorStore";
import type {
  AnchorPoint,
  BitmapSelectionMask,
  DraftlineDocument,
  PointerDevice,
  Rect,
  SelectedAnchorRef,
  Vec2,
  VectorPath,
  ViewportState
} from "../types/document";
import {
  clamp,
  dist,
  getPathBounds,
  getSelectionBounds,
  rotatePathAround,
  scalePathAround,
  screenToWorld,
  worldToScreen,
  snapAnchorMoveToGrid,
  snapBoundsMoveToGrid,
  snapPoint,
  translatePath,
  uid
} from "../core/math";
import {
  hitTestDirectSelect,
  hitTestMarquee,
  hitTestPathsTopMost,
  hitTestTransformHandle,
  hitTestOuterCornerRotate,
  type TransformHandleId
} from "../core/hitTest";
import { cloneFillGradient, sampleUnifiedColorAtPoint } from "../core/eyedropper";
import {
  classifyMultiTouchTap,
  CONTEXT_MENU_SUPPRESS_MS,
  getPointerHitMultiplier,
  isPenEraserEvent,
  registerTouchDown,
  registerTouchMove,
  type TouchTapTracker
} from "../core/touchGestures";
import {
  computeResizeTransform,
  computeShapeDrag,
  type Modifiers,
  type ResizeHandleId
} from "../core/transformMath";
import {
  anchorKey,
  anchorsInMarquee,
  beginSegmentBend,
  bendSegment,
  constrainDelta45,
  dragAnchorHandle,
  hasAnchor,
  hitTestSegment,
  insertAnchorOnSegment,
  makeAnchorCorner,
  removeAnchorById,
  pullSymmetricHandles,
  toggleAnchor,
  translateSelectedAnchors,
  unionAnchors,
  type SegmentBendState
} from "../core/pathEdit";
import {
  applyCornerRadii,
  clampCornerRadius,
  cornerRadiusFromDrag,
  getLiveCorners,
  hitTestCornerWidget,
  type CornerInfo
} from "../core/cornerRound";
import { createEllipsePath, createLinePath, createRectPath } from "../core/shapes";
import { fitSmoothBezierAnchors } from "../core/curveFit";
import {
  renderViewport,
  type PenHoverAction,
  type PenPreviewState,
  RULER_SIZE,
  type DraggingGuidePreview,
  type ShapeBuilderOverlayState
} from "../render/canvasRenderer";
import { getEffectiveGridStep } from "../render/canvasRenderer";
import { rgbToHex } from "../core/color";
import { createTextOnPath, createTextPath } from "../core/textOutlines";
import {
  createGradientMesh,
  hitTestMeshNode,
  insertMeshSplitAtPoint,
  moveMeshNode
} from "../core/mesh";
import {
  applyShapeBuilderOperation,
  computeShapeBuilderRegions,
  hitTestShapeBuilderRegion,
  type ShapeBuilderRegion
} from "../core/shapeBuilder";
import { formatUnit } from "../core/units";
import {
  applyRetouchDab,
  combineSelectionMasks,
  compositeFloatingPixels,
  createEllipseSelectionMask,
  createLassoSelectionMask,
  createMagicWandSelectionMask,
  createRectSelectionMask,
  featherSelectionMask,
  loadLayerMaskToCanvas,
  stampCloneDab,
  stampHealDab,
  extractSelectedPixels,
  extractSelectionContourSegments,
  floodFillRgba,
  getActiveLayer,
  getActivePage,
  getBrushPreset,
  hexToRgbaBytes,
  loadLayerToCanvas,
  notebookPixelToWorld,
  paintStrokeSegmentWithSymmetry,
  primeBitmapLayerCache,
  setLiveBitmapLayerOverride,
  subscribeBitmapCacheReady,
  translateLayerRgba,
  translateSelectionMask,
  worldToNotebookPixel,
  applyAffineTransformToBitmap,
  bitmapTextLayerName,
  bitmapTextPixelSize,
  computeLayerNonTransparentBounds,
  computeBitmapResizeTransform,
  computeRotationAngle,
  IDENTITY_BITMAP_TRANSFORM,
  notebookWorldWidth,
  renderBitmapTextToLayer,
  shouldShowBitmapTransformHandles,
  transformBitmapPoint,
  transformSelectionMask,
  type BitmapAffineTransform,
  type BitmapManipulateHandle
} from "../core/bitmapEngine";
import { getFontCssFamily } from "../core/textOutlines";
import { computeMoveSnap, computeResizeSnap, snapPointToTargets, type SmartGuideLine } from "../core/smartGuides";
import {
  createDefaultGradient,
  applyWorldGradientToPaths,
  getSelectionGradientBar,
  gradientPointsToWorld,
  gradientStopPinScreen,
  insertGradientStopAt,
  moveGradientStop,
  projectOntoGradientBar,
  sortGradientStops,
} from "../core/gradient";
import { clonePathsPreservingGroups, expandSelectionToGroups } from "../core/grouping";
import { liveChannel, liveViewportRef } from "../state/liveChannel";
import { shouldEndInlineTextEdit } from "../core/inlineTextEdit";
import { CanvasContextMenu, type ContextMenuEntry } from "./CanvasContextMenu";
import { buildAlignUnits, type AlignOp, type DistributeOp } from "../core/align";

interface CanvasViewportProps {
  store: EditorStore;
  spacePanning: boolean;
  onContainerReady: (el: HTMLDivElement | null) => void;
}

interface LastPointer {
  screen: Vec2;
  rawWorld: Vec2;
  world: Vec2;
}

type DragSession =
  | { kind: "pan"; startScreen: Vec2; startPan: Vec2 }
  | {
      kind: "move";
      startWorld: Vec2;
      lastRawWorld: Vec2;
      beforeDoc: DraftlineDocument;
      movingIds: Set<string>;
      startBounds: Rect | null;
      otherBounds: Rect[];
      clones: VectorPath[] | null;
      wasDuplicate: boolean;
      lastDx: number;
      lastDy: number;
      startScreen?: Vec2;
      moved?: boolean;
      clickedAlreadySelectedId?: string | null;
      wasMultiSelection?: boolean;
    }
  | {
      kind: "artboardResize";
      handle: ResizeHandleId;
      startRect: Rect;
      currentRect: Rect;
    }
  | {
      kind: "artboardDraw";
      startWorld: Vec2;
      currentRect: Rect;
      dragged: boolean;
    }
  | {
      kind: "resize";
      handle: ResizeHandleId;
      startBounds: Rect;
      otherBounds: Rect[];
      beforeDoc: DraftlineDocument;
      last: LastPointer | null;
      lastSx: number;
      lastSy: number;
    }
  | {
      kind: "rotate";
      center: Vec2;
      startAngle: number;
      beforeDoc: DraftlineDocument;
      lastAngle: number;
    }
  | { kind: "marquee"; startWorld: Vec2; currentWorld: Vec2; additive: boolean }
  | {
      kind: "directAnchors";
      anchors: SelectedAnchorRef[];
      startWorld: Vec2;
      lastRawWorld: Vec2;
      startScreen: Vec2;
      beforeDoc: DraftlineDocument;
      moved: boolean;
      /** Shift+Click on an already-selected anchor: deselect it on release if not dragged. */
      deselectOnClick: SelectedAnchorRef | null;
    }
  | {
      kind: "directHandle";
      pathId: string;
      anchorId: string;
      handle: "in" | "out";
      beforeDoc: DraftlineDocument;
      startScreen: Vec2;
      moved: boolean;
      lastWorld: Vec2;
      /** Anchor Point tool / Alt+Pen: always move only this handle. */
      forceIndependent: boolean;
      retract: boolean;
    }
  | {
      kind: "anchorMarquee";
      startWorld: Vec2;
      startScreen: Vec2;
      currentWorld: Vec2;
      additive: boolean;
      base: SelectedAnchorRef[];
      dragged: boolean;
    }
  | {
      kind: "apAnchor";
      pathId: string;
      anchorId: string;
      startScreen: Vec2;
      beforeDoc: DraftlineDocument;
      dragged: boolean;
    }
  | {
      kind: "cornerWidget";
      corner: CornerInfo;
      targets: CornerInfo[];
      startWorld: Vec2;
      beforeDoc: DraftlineDocument;
      radius: number;
      newAnchors: SelectedAnchorRef[];
    }
  | {
      kind: "apSegment";
      hit: { pathId: string; segIndex: number; t: number; point: Vec2; distance: number };
      startScreen: Vec2;
      beforeDoc: DraftlineDocument;
      state: SegmentBendState | null;
      dragged: boolean;
    }
  | {
      kind: "shape";
      tool: "rect" | "ellipse" | "line";
      startWorld: Vec2;
      currentWorld: Vec2;
    }
  | { kind: "pencil"; points: Vec2[] }
  | { kind: "penDrag"; anchorIndex: number; lastRawWorld: Vec2 }
  | { kind: "meshNode"; pathId: string; nodeId: string; beforeDoc: DraftlineDocument }
  | {
      kind: "gradient";
      pathId: string;
      targetIds: Set<string>;
      mode: "start" | "end" | "new";
      bounds: Rect;
      startWorld: Vec2;
      endWorld: Vec2;
      beforeDoc: DraftlineDocument;
    }
  | {
      kind: "gradientStop";
      pathId: string;
      targetIds: Set<string>;
      stopId: string;
      bounds: Rect;
      beforeDoc: DraftlineDocument;
      /** True when this stop was just inserted by clicking the bar in this gesture. */
      inserted: boolean;
      dragged: boolean;
      removing: boolean;
      startScreen: Vec2;
    }
  | {
      kind: "guide";
      guideId: string | null;
      orientation: "horizontal" | "vertical";
      pos: number;
      removing: boolean;
    }
  | {
      kind: "shapeBuilder";
      targetPathIds: Set<string>;
      regions: ShapeBuilderRegion[];
      touchedIds: Set<string>;
      eraseMode: boolean;
      trail: Vec2[];
    }
  | {
      kind: "bitmapPaint";
      notebookId: string;
      pageId: string;
      layerId: string;
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      imgData: ImageData;
      lastPx: Vec2;
      lastPressure: number;
      erase: boolean;
      isMask?: boolean;
    }
  | {
      kind: "bitmapMove";
      notebookId: string;
      pageId: string;
      layerId: string;
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      originalData: Uint8ClampedArray;
      floatingData?: Uint8ClampedArray;
      remainingData?: Uint8ClampedArray;
      selectionMask?: BitmapSelectionMask | null;
      width: number;
      height: number;
      startPx: Vec2;
      lastDx: number;
      lastDy: number;
    }
  | {
      kind: "bitmapManipulate";
      notebookId: string;
      layerId: string;
      handle: BitmapManipulateHandle;
      bounds: Rect;
      canvas: HTMLCanvasElement;
      baseCanvas: HTMLCanvasElement;
      floatingCanvas: HTMLCanvasElement;
      remainingData: Uint8ClampedArray | null;
      selectionMask: BitmapSelectionMask | null;
      width: number;
      height: number;
      startPx: Vec2;
      transform: BitmapAffineTransform;
      moved: boolean;
    }
  | {
      kind: "bitmapLasso";
      notebookId: string;
      width: number;
      height: number;
      points: Vec2[];
      mode: "replace" | "add" | "subtract";
    }
  | {
      kind: "bitmapMarquee";
      notebookId: string;
      width: number;
      height: number;
      startPx: Vec2;
      currentPx: Vec2;
      shape: "rect" | "ellipse";
      feather: number;
      mode: "replace" | "add" | "subtract";
    }
  | {
      kind: "bitmapCrop";
      notebookId: string;
      width: number;
      height: number;
      startPx: Vec2;
      currentPx: Vec2;
    }
  | {
      kind: "bitmapClone";
      notebookId: string;
      pageId: string;
      layerId: string;
      mode: "clone" | "heal";
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      srcSnapshot: Uint8ClampedArray;
      imgData: ImageData;
      srcStart: Vec2;
      dstStart: Vec2;
      lastPx: Vec2;
    }
  | {
      kind: "bitmapRetouch";
      notebookId: string;
      pageId: string;
      layerId: string;
      canvas: HTMLCanvasElement;
      ctx: CanvasRenderingContext2D;
      imgData: ImageData;
      lastPx: Vec2;
    }
  | {
      kind: "bitmapSymmetryCenter";
      notebookId: string;
    };

interface LiveOverlay {
  marquee: Rect | null;
  marqueeAnchors: SelectedAnchorRef[] | null;
  cornerLabel: { screen: Vec2; text: string } | null;
  shapePreview: VectorPath | null;
  pencilPoints: Vec2[] | null;
  smartGuides: SmartGuideLine[] | null;
}

const DRAWING_TOOLS = new Set(["pen", "pencil", "rect", "ellipse", "line"]);
const ANCHOR_HIT_PX = 9;
const HANDLE_HIT_PX = 12;
const SEGMENT_HIT_PX = 7;
const HANDLE_RETRACT_PX = 5;
const DRAG_THRESHOLD_PX = 3;
const WHEEL_COMMIT_DELAY_MS = 140;

/**
 * The canvas is driven imperatively: pointer moves, drags, previews, pan and zoom
 * mutate refs and schedule ONE requestAnimationFrame redraw. React state (and the
 * surrounding UI) is only updated when a gesture finishes.
 */
export const CanvasViewport: React.FC<CanvasViewportProps> = ({
  store,
  spacePanning,
  onContainerReady
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const storeRef = useRef(store);
  storeRef.current = store;
  const spaceRef = useRef(spacePanning);
  spaceRef.current = spacePanning;

  // Latest committed props, mirrored for the imperative draw loop.
  const committedRef = useRef({
    doc: store.doc,
    viewport: store.viewport,
    activeTool: store.activeTool,
    selectedPathIds: store.selectedPathIds,
    selectedAnchor: store.selectedAnchor,
    selectedAnchors: store.selectedAnchors,
    selectedHandle: store.selectedHandle,
    selectedSegment: store.selectedSegment,
    selectedMeshNodes: store.selectedMeshNodes,
    selectedGradientStopId: store.selectedGradientStopId,
    showGrid: store.showGrid,
    showRulers: store.showRulers,
    showUserGuides: store.showUserGuides,
    selectedGuideId: store.selectedGuideId,
    alignTarget: store.alignTarget,
    keyObjectId: store.keyObjectId,
    gridSize: store.gridSize,
    outlineView: store.outlineView,
    offsetPreviewPaths: store.offsetPreviewPaths,
    studioMode: store.studioMode,
    activeBitmapNotebook: store.activeBitmapNotebook,
    activeBitmapNotebookPath: store.activeBitmapNotebookPath,
    bitmapSymmetry: store.bitmapSymmetry,
    bitmapSelection: store.bitmapSelection,
    activeBitmapTool: store.activeBitmapTool,
    bitmapCropRect: store.bitmapCropRect,
    bitmapCloneSource: store.bitmapCloneSource
  });
  committedRef.current = {
    doc: store.doc,
    viewport: store.viewport,
    activeTool: store.activeTool,
    selectedPathIds: store.selectedPathIds,
    selectedAnchor: store.selectedAnchor,
    selectedAnchors: store.selectedAnchors,
    selectedHandle: store.selectedHandle,
    selectedSegment: store.selectedSegment,
    selectedMeshNodes: store.selectedMeshNodes,
    selectedGradientStopId: store.selectedGradientStopId,
    showGrid: store.showGrid,
    showRulers: store.showRulers,
    showUserGuides: store.showUserGuides,
    selectedGuideId: store.selectedGuideId,
    alignTarget: store.alignTarget,
    keyObjectId: store.keyObjectId,
    gridSize: store.gridSize,
    outlineView: store.outlineView,
    offsetPreviewPaths: store.offsetPreviewPaths,
    studioMode: store.studioMode,
    activeBitmapNotebook: store.activeBitmapNotebook,
    activeBitmapNotebookPath: store.activeBitmapNotebookPath,
    bitmapSymmetry: store.bitmapSymmetry,
    bitmapSelection: store.bitmapSelection,
    activeBitmapTool: store.activeBitmapTool,
    bitmapCropRect: store.bitmapCropRect,
    bitmapCloneSource: store.bitmapCloneSource
  };

  const sizeRef = useRef({ width: 0, height: 0, dpr: 1 });
  const rectRef = useRef<{ left: number; top: number }>({ left: 0, top: 0 });
  const rafRef = useRef<number | null>(null);
  const drawFnRef = useRef<() => void>(() => {});

  const dragRef = useRef<DragSession | null>(null);
  const touchPointsRef = useRef<Map<number, Vec2>>(new Map());
  const touchTapRef = useRef<TouchTapTracker | null>(null);
  const suppressContextMenuUntilRef = useRef<number>(0);
  const penEraserActiveRef = useRef<boolean>(false);
  const draggingGuideRef = useRef<DraggingGuidePreview | null>(null);
  const pinchRef = useRef<{
    startDist: number;
    startCenter: Vec2;
    startZoom: number;
    startPan: Vec2;
  } | null>(null);
  const wheelCommitTimer = useRef<number | null>(null);

  const liveDocRef = useRef<DraftlineDocument | null>(null);
  const overlayRef = useRef<LiveOverlay>({
    marquee: null,
    marqueeAnchors: null,
    cornerLabel: null,
    shapePreview: null,
    pencilPoints: null,
    smartGuides: null
  });
  const hoverAnchorRef = useRef<SelectedAnchorRef | null>(null);
  const penHoverRef = useRef<PenHoverAction | null>(null);
  const typeHoverPathIdRef = useRef<string | null>(null);
  const gradientHoverRef = useRef<
    { kind: "add"; point: Vec2 } | { kind: "stop" | "endpoint" } | null
  >(null);
  const gradientCursorRef = useRef<string | null>(null);
  const hoverCursorRef = useRef<"nwse" | "nesw" | "ns" | "ew" | "rotate" | null>(null);

  const setDynamicCursor = useCallback((kind: "nwse" | "nesw" | "ns" | "ew" | "rotate" | null) => {
    if (hoverCursorRef.current === kind) return;
    hoverCursorRef.current = kind;
    const el = canvasRef.current;
    if (!el) return;
    el.classList.remove("cursor-nwse", "cursor-nesw", "cursor-ns", "cursor-ew", "cursor-rotate");
    if (kind) el.classList.add(`cursor-${kind}`);
  }, []);

  const cursorForHandle = (handle: TransformHandleId | null): "nwse" | "nesw" | "ns" | "ew" | "rotate" | null => {
    if (!handle) return null;
    if (handle === "rotate") return "rotate";
    if (handle === "nw" || handle === "se") return "nwse";
    if (handle === "ne" || handle === "sw") return "nesw";
    if (handle === "n" || handle === "s") return "ns";
    return "ew";
  };
  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inlineEditRef = useRef<{
    pathId: string;
    isNew: boolean;
    selStart: number;
    selEnd: number;
    caretVisible: boolean;
  } | null>(null);
  const shapeBuilderCacheRef = useRef<{
    docRef: DraftlineDocument | null;
    selRef: Set<string> | null;
    targetPathIds: Set<string>;
    regions: ShapeBuilderRegion[];
  }>({ docRef: null, selRef: null, targetPathIds: new Set(), regions: [] });
  const shapeBuilderOverlayRef = useRef<ShapeBuilderOverlayState | null>(null);
  const artboardDraftRectRef = useRef<Rect | null>(null);

  const getShapeBuilderData = () => {
    const s = storeRef.current;
    const cache = shapeBuilderCacheRef.current;
    if (cache.docRef === s.doc && cache.selRef === s.selectedPathIds) {
      return cache;
    }
    const selectedClosed = s.doc.paths.filter(
      (p) => s.selectedPathIds.has(p.id) && p.visible && !p.locked && p.closed && p.kind !== "text"
    );
    const participants =
      selectedClosed.length >= 2
        ? selectedClosed
        : s.doc.paths.filter((p) => p.visible && !p.locked && p.closed && p.kind !== "text");
    const targetPathIds = new Set(participants.map((p) => p.id));
    const regions = computeShapeBuilderRegions(participants);
    cache.docRef = s.doc;
    cache.selRef = s.selectedPathIds;
    cache.targetPathIds = targetPathIds;
    cache.regions = regions;
    return cache;
  };
  const penSpaceRef = useRef(false);
  const lastWidgetClickRef = useRef<{ time: number; pathId: string; anchorId: string } | null>(null);
  const penStateRef = useRef<PenPreviewState | null>(null);
  const modsRef = useRef<Modifiers>({ shift: false, alt: false });
  const [altHeld, setAltHeld] = useState(false);
  const [bitmapCursor, setBitmapCursor] = useState<{
    x: number;
    y: number;
    visible: boolean;
    sampledHex: string;
    sampledAlpha: number;
  }>({ x: 0, y: 0, visible: false, sampledHex: "#000000", sampledAlpha: 0 });
  const antsOffsetRef = useRef(0);
  // Bitmap Move / Manipulate: cached non-transparent bounds of the active layer.
  const layerBoundsCacheRef = useRef<{ key: string; bounds: Rect | null } | null>(null);
  const manipulatePreviewRef = useRef<{
    bounds: Rect;
    transform: BitmapAffineTransform;
  } | null>(null);
  // Bitmap Type tool inline editor.
  const [bitmapTextEdit, setBitmapTextEdit] = useState<{
    notebookId: string;
    px: Vec2;
    screen: Vec2;
    value: string;
  } | null>(null);
  const bitmapTextEditRef = useRef(bitmapTextEdit);
  bitmapTextEditRef.current = bitmapTextEdit;
  const bitmapTextAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const commitBitmapTextRef = useRef<(() => void) | null>(null);

  const cancelBitmapText = () => setBitmapTextEdit(null);

  const commitBitmapText = () => {
    const edit = bitmapTextEditRef.current;
    if (!edit) return;
    setBitmapTextEdit(null);
    const s = storeRef.current;
    const text = edit.value.replace(/\s+$/g, "");
    if (!text.trim()) return;
    const nb = s.doc.bitmapNotebooks?.[edit.notebookId];
    const nbPath = s.doc.paths.find(
      (p) => p.kind === "bitmap-notebook" && p.bitmapNotebookId === edit.notebookId
    );
    if (!nb || !nbPath) return;
    const page = getActivePage(nb);
    const layer = getActiveLayer(nb);
    if (!page.visible || !layer.visible) {
      // still allowed: text goes on a new layer
    }
    const ts = s.bitmapTypeSettings;
    const fontSizePx = bitmapTextPixelSize(ts.fontSize, nb.pixelWidth, notebookWorldWidth(nbPath));
    const canvas = renderBitmapTextToLayer(nb.pixelWidth, nb.pixelHeight, text, edit.px.x, edit.px.y, {
      fontFamilyCss: getFontCssFamily(ts.fontFamily),
      fontSizePx,
      fontWeight: ts.fontWeight,
      fontStyle: ts.fontStyle,
      align: ts.align,
      color: s.bitmapForegroundColor || "#111827"
    });
    const name = bitmapTextLayerName(text);
    s.addBitmapLayerWithImage(nb.id, name, canvas.toDataURL("image/png"), `Added raster text layer "${name}"`);
  };
  commitBitmapTextRef.current = commitBitmapText;
  const cachedContourRef = useRef<{ mask: BitmapSelectionMask | null; segs: number[] }>({
    mask: null,
    segs: []
  });


  /** Bounds used by Move / Manipulate: active pixel selection, else active layer's non-transparent pixels. */
  type BitmapViewState = Pick<
    EditorStore,
    | "activeBitmapNotebook"
    | "activeBitmapNotebookPath"
    | "bitmapSelection"
    | "studioMode"
    | "activeBitmapTool"
  >;

  const getBitmapManipulateBounds = (s: BitmapViewState): Rect | null => {
    const nb = s.activeBitmapNotebook;
    if (!nb) return null;
    const sel = s.bitmapSelection;
    if (sel && sel.bounds && sel.width === nb.pixelWidth && sel.height === nb.pixelHeight) {
      return sel.bounds;
    }
    const layer = getActiveLayer(nb);
    const key = `${nb.id}|${layer.id}|${layer.imageDataUrl.length}|${layer.imageDataUrl.slice(-32)}`;
    const cached = layerBoundsCacheRef.current;
    if (cached && cached.key === key) return cached.bounds;
    if (!layer.imageDataUrl) {
      layerBoundsCacheRef.current = { key, bounds: null };
      return null;
    }
    void loadLayerToCanvas(nb, layer).then((canvas) => {
      layerBoundsCacheRef.current = { key, bounds: computeLayerNonTransparentBounds(canvas) };
      scheduleDraw();
    });
    return null;
  };

  const bitmapPixelToScreen = (s: BitmapViewState, p: Vec2, vp: ViewportState): Vec2 => {
    const nb = s.activeBitmapNotebook!;
    const nbPath = s.activeBitmapNotebookPath!;
    return worldToScreen(notebookPixelToWorld(nbPath, nb, p), vp);
  };

  const getBitmapTransformBoxScreen = (
    s: BitmapViewState,
    vp: ViewportState
  ): { corners: [Vec2, Vec2, Vec2, Vec2]; rotateHandle: Vec2; pixelCorners: Vec2[] } | null => {
    if (!shouldShowBitmapTransformHandles(s.studioMode, s.activeBitmapTool)) return null;
    if (!s.activeBitmapNotebook || !s.activeBitmapNotebookPath) return null;
    const preview = manipulatePreviewRef.current;
    const bounds = preview ? preview.bounds : getBitmapManipulateBounds(s);
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
    const t = preview ? preview.transform : IDENTITY_BITMAP_TRANSFORM;
    const pts: Vec2[] = [
      { x: bounds.x, y: bounds.y },
      { x: bounds.x + bounds.width, y: bounds.y },
      { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
      { x: bounds.x, y: bounds.y + bounds.height }
    ].map((p) => transformBitmapPoint(p, t));
    const topMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    const center = { x: (pts[0].x + pts[2].x) / 2, y: (pts[0].y + pts[2].y) / 2 };
    const topMidScreen = bitmapPixelToScreen(s, topMid, vp);
    const centerScreen = bitmapPixelToScreen(s, center, vp);
    let ox = topMidScreen.x - centerScreen.x;
    let oy = topMidScreen.y - centerScreen.y;
    const len = Math.hypot(ox, oy) || 1;
    ox = (ox / len) * 26;
    oy = (oy / len) * 26;
    const corners = pts.map((p) => bitmapPixelToScreen(s, p, vp)) as [Vec2, Vec2, Vec2, Vec2];
    return {
      corners,
      rotateHandle: { x: topMidScreen.x + ox, y: topMidScreen.y + oy },
      pixelCorners: pts
    };
  };

  const hitBitmapManipulateHandle = (
    s: BitmapViewState,
    screen: Vec2,
    vp: ViewportState
  ): BitmapManipulateHandle | null => {
    const box = getBitmapTransformBoxScreen(s, vp);
    if (!box) return null;
    if (Math.hypot(screen.x - box.rotateHandle.x, screen.y - box.rotateHandle.y) <= 9) return "rotate";
    const [tl, tr, br, bl] = box.corners;
    const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const handles: [BitmapManipulateHandle, Vec2][] = [
      ["nw", tl],
      ["n", mid(tl, tr)],
      ["ne", tr],
      ["e", mid(tr, br)],
      ["se", br],
      ["s", mid(br, bl)],
      ["sw", bl],
      ["w", mid(bl, tl)]
    ];
    for (const [id, pt] of handles) {
      if (Math.abs(screen.x - pt.x) <= 7 && Math.abs(screen.y - pt.y) <= 7) return id;
    }
    return null;
  };

  // ---------------------------------------------------------------- drawing
  drawFnRef.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, dpr } = sizeRef.current;
    if (width <= 0 || height <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const c = committedRef.current;
    const o = overlayRef.current;
    renderViewport(
      ctx,
      width,
      height,
      dpr,
      liveDocRef.current ?? c.doc,
      liveViewportRef.current ?? c.viewport,
      {
        activeTool: c.activeTool,
        selectedPathIds: c.selectedPathIds,
        selectedAnchor: c.selectedAnchor,
        selectedAnchors: c.selectedAnchors,
        selectedHandle: c.selectedHandle,
        selectedSegment: c.selectedSegment,
        selectedMeshNodes: c.selectedMeshNodes,
        selectedGradientStopId: c.selectedGradientStopId,
        gradientHover: c.activeTool === "gradient" ? gradientHoverRef.current : null,
        gradientStopRemovingId:
          dragRef.current?.kind === "gradientStop" && dragRef.current.removing
            ? dragRef.current.stopId
            : null,
        shapeBuilderOverlay:
          c.activeTool === "shapeBuilder" ? shapeBuilderOverlayRef.current : null,
        hoverAnchor: hoverAnchorRef.current,
        marqueeAnchors: o.marqueeAnchors,
        cornerLabel: o.cornerLabel,
        marquee: o.marquee,
        shapePreview: o.shapePreview,
        penPreview: penStateRef.current,
        pencilPoints: o.pencilPoints,
        showGrid: c.showGrid,
        showRulers: c.showRulers,
        showUserGuides: c.showUserGuides,
        selectedGuideId: c.selectedGuideId,
        alignTarget: c.alignTarget,
        keyObjectId: c.keyObjectId,
        draggingGuide: draggingGuideRef.current,
        gridSize: c.gridSize,
        outlineView: c.outlineView,
        offsetPreviewPaths: c.offsetPreviewPaths,
        artboardDraftRect: c.activeTool === "artboard" ? artboardDraftRectRef.current : null,
        smartGuides: o.smartGuides,
        penHover: penHoverRef.current,
        typeHoverPathId: c.activeTool === "type" ? typeHoverPathIdRef.current : null,
        inlineTextEdit: inlineEditRef.current,
        studioMode: c.studioMode,
        activeBitmapNotebookId: c.activeBitmapNotebook?.id ?? null,
        bitmapTransformBox: (() => {
          const box = getBitmapTransformBoxScreen(c, liveViewportRef.current ?? c.viewport);
          return box ? { corners: box.corners, rotateHandle: box.rotateHandle } : null;
        })()
      }
    );

    // Phase 2 QoL overlays: Symmetry guide, Marching-Ants selection outline, Live Lasso loop
    if (c.studioMode === "bitmap" && c.activeBitmapNotebook && c.activeBitmapNotebookPath) {
      const vp = liveViewportRef.current ?? c.viewport;
      const nb = c.activeBitmapNotebook;
      const nbPath = c.activeBitmapNotebookPath;
      const sym = c.bitmapSymmetry;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1) Symmetry axis guide & draggable center handle
      if (sym.mode !== "off") {
        const cxPx = sym.centerX * nb.pixelWidth;
        const cyPx = sym.centerY * nb.pixelHeight;
        const centerScr = worldToScreen(notebookPixelToWorld(nbPath, nb, { x: cxPx, y: cyPx }), vp);
        ctx.save();
        ctx.strokeStyle = "rgba(46, 242, 214, 0.85)";
        ctx.lineWidth = 1.25;
        ctx.setLineDash([6, 4]);

        const drawAxisPx = (ax0: Vec2, ax1: Vec2) => {
          const s0 = worldToScreen(notebookPixelToWorld(nbPath, nb, ax0), vp);
          const s1 = worldToScreen(notebookPixelToWorld(nbPath, nb, ax1), vp);
          ctx.beginPath();
          ctx.moveTo(s0.x, s0.y);
          ctx.lineTo(s1.x, s1.y);
          ctx.stroke();
        };

        if (sym.mode === "vertical" || sym.mode === "quad") {
          drawAxisPx({ x: cxPx, y: 0 }, { x: cxPx, y: nb.pixelHeight });
        }
        if (sym.mode === "horizontal" || sym.mode === "quad") {
          drawAxisPx({ x: 0, y: cyPx }, { x: nb.pixelWidth, y: cyPx });
        }
        if (sym.mode === "radial") {
          const spokes = Math.max(3, Math.min(12, Math.round(sym.radialSpokes)));
          const rayLen = Math.hypot(nb.pixelWidth, nb.pixelHeight);
          for (let i = 0; i < spokes; i++) {
            const theta = (i * 2 * Math.PI) / spokes;
            drawAxisPx(
              { x: cxPx, y: cyPx },
              { x: cxPx + Math.cos(theta) * rayLen, y: cyPx + Math.sin(theta) * rayLen }
            );
          }
        }

        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(centerScr.x, centerScr.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#2ef2d6";
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(centerScr.x, centerScr.y, 2, 0, Math.PI * 2);
        ctx.fillStyle = "#2ef2d6";
        ctx.fill();
        ctx.restore();
      }

      // 2) Marching-ants raster selection outline
      const selMask = c.bitmapSelection;
      if (selMask && selMask.bounds && selMask.width === nb.pixelWidth && selMask.height === nb.pixelHeight) {
        if (cachedContourRef.current.mask !== selMask) {
          cachedContourRef.current = {
            mask: selMask,
            segs: extractSelectionContourSegments(selMask)
          };
        }
        const segs = cachedContourRef.current.segs;
        if (segs.length > 0) {
          ctx.save();
          ctx.beginPath();
          for (let i = 0; i < segs.length; i += 4) {
            const s0 = worldToScreen(notebookPixelToWorld(nbPath, nb, { x: segs[i], y: segs[i + 1] }), vp);
            const s1 = worldToScreen(notebookPixelToWorld(nbPath, nb, { x: segs[i + 2], y: segs[i + 3] }), vp);
            ctx.moveTo(s0.x, s0.y);
            ctx.lineTo(s1.x, s1.y);
          }
          ctx.lineWidth = 1.25;
          ctx.strokeStyle = "rgba(15, 23, 42, 0.9)";
          ctx.setLineDash([]);
          ctx.stroke();
          ctx.strokeStyle = "#ffffff";
          ctx.setLineDash([4, 4]);
          ctx.lineDashOffset = -antsOffsetRef.current;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 3) Live Lasso loop preview
      const activeDrag = dragRef.current;
      if (activeDrag && activeDrag.kind === "bitmapLasso" && activeDrag.points.length >= 2) {
        ctx.save();
        ctx.beginPath();
        const firstScr = worldToScreen(notebookPixelToWorld(nbPath, nb, activeDrag.points[0]), vp);
        ctx.moveTo(firstScr.x, firstScr.y);
        for (let i = 1; i < activeDrag.points.length; i++) {
          const pScr = worldToScreen(notebookPixelToWorld(nbPath, nb, activeDrag.points[i]), vp);
          ctx.lineTo(pScr.x, pScr.y);
        }
        ctx.closePath();
        ctx.fillStyle = "rgba(46, 242, 214, 0.12)";
        ctx.fill();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = "#2ef2d6";
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.restore();
      }

      // Live Marquee selection preview (Rect / Ellipse)
      if (activeDrag && activeDrag.kind === "bitmapMarquee" && activeDrag.notebookId === nb.id) {
        const s0 = worldToScreen(notebookPixelToWorld(nbPath, nb, activeDrag.startPx), vp);
        const s1 = worldToScreen(notebookPixelToWorld(nbPath, nb, activeDrag.currentPx), vp);
        const rx = Math.min(s0.x, s1.x);
        const ry = Math.min(s0.y, s1.y);
        const rw = Math.abs(s1.x - s0.x);
        const rh = Math.abs(s1.y - s0.y);
        ctx.save();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = "#2ef2d6";
        ctx.fillStyle = "rgba(46, 242, 214, 0.08)";
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        if (activeDrag.shape === "ellipse") {
          ctx.ellipse(rx + rw / 2, ry + rh / 2, rw / 2, rh / 2, 0, 0, Math.PI * 2);
        } else {
          ctx.rect(rx, ry, rw, rh);
        }
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // Live Crop overlay (darkened outside crop + rule-of-thirds grid)
      const cropRectPx: Rect | null =
        activeDrag && activeDrag.kind === "bitmapCrop" && activeDrag.notebookId === nb.id
          ? {
              x: Math.max(0, Math.min(activeDrag.startPx.x, activeDrag.currentPx.x)),
              y: Math.max(0, Math.min(activeDrag.startPx.y, activeDrag.currentPx.y)),
              width: Math.abs(activeDrag.currentPx.x - activeDrag.startPx.x),
              height: Math.abs(activeDrag.currentPx.y - activeDrag.startPx.y)
            }
          : c.activeBitmapTool === "bitmap-crop"
            ? c.bitmapCropRect
            : null;
      if (cropRectPx && cropRectPx.width >= 1 && cropRectPx.height >= 1) {
        const nbTL = worldToScreen(notebookPixelToWorld(nbPath, nb, { x: 0, y: 0 }), vp);
        const nbBR = worldToScreen(notebookPixelToWorld(nbPath, nb, { x: nb.pixelWidth, y: nb.pixelHeight }), vp);
        const cTL = worldToScreen(notebookPixelToWorld(nbPath, nb, { x: cropRectPx.x, y: cropRectPx.y }), vp);
        const cBR = worldToScreen(
          notebookPixelToWorld(nbPath, nb, {
            x: cropRectPx.x + cropRectPx.width,
            y: cropRectPx.y + cropRectPx.height
          }),
          vp
        );
        ctx.save();
        ctx.fillStyle = "rgba(8, 12, 20, 0.58)";
        ctx.beginPath();
        ctx.rect(nbTL.x, nbTL.y, nbBR.x - nbTL.x, nbBR.y - nbTL.y);
        ctx.rect(cTL.x, cTL.y, cBR.x - cTL.x, cBR.y - cTL.y);
        ctx.fill("evenodd");
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cTL.x, cTL.y, cBR.x - cTL.x, cBR.y - cTL.y);
        // Rule of thirds lines
        ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
        ctx.lineWidth = 1;
        const cw = cBR.x - cTL.x;
        const ch = cBR.y - cTL.y;
        ctx.beginPath();
        ctx.moveTo(cTL.x + cw / 3, cTL.y);
        ctx.lineTo(cTL.x + cw / 3, cBR.y);
        ctx.moveTo(cTL.x + (cw * 2) / 3, cTL.y);
        ctx.lineTo(cTL.x + (cw * 2) / 3, cBR.y);
        ctx.moveTo(cTL.x, cTL.y + ch / 3);
        ctx.lineTo(cBR.x, cTL.y + ch / 3);
        ctx.moveTo(cTL.x, cTL.y + (ch * 2) / 3);
        ctx.lineTo(cBR.x, cTL.y + (ch * 2) / 3);
        ctx.stroke();
        ctx.restore();
      }

      // Clone / Heal source crosshair
      if (
        (c.activeBitmapTool === "bitmap-clone" || c.activeBitmapTool === "bitmap-heal") &&
        c.bitmapCloneSource
      ) {
        const srcScr = worldToScreen(notebookPixelToWorld(nbPath, nb, c.bitmapCloneSource), vp);
        ctx.save();
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(srcScr.x, srcScr.y, 7, 0, Math.PI * 2);
        ctx.moveTo(srcScr.x - 11, srcScr.y);
        ctx.lineTo(srcScr.x + 11, srcScr.y);
        ctx.moveTo(srcScr.x, srcScr.y - 11);
        ctx.lineTo(srcScr.x, srcScr.y + 11);
        ctx.stroke();
        ctx.strokeStyle = "#2ef2d6";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(srcScr.x, srcScr.y, 7, 0, Math.PI * 2);
        ctx.moveTo(srcScr.x - 11, srcScr.y);
        ctx.lineTo(srcScr.x + 11, srcScr.y);
        ctx.moveTo(srcScr.x, srcScr.y - 11);
        ctx.lineTo(srcScr.x, srcScr.y + 11);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }
  };

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      drawFnRef.current();
    });
  }, []);

  const finishInlineTextEdit = useCallback(() => {
    const active = inlineEditRef.current;
    const s = storeRef.current;
    if (active && active.isNew) {
      const target = s.doc.paths.find((p) => p.id === active.pathId && p.kind === "text" && p.text);
      if (target && target.text && target.text.content.trim().length === 0) {
        s.commitDoc((prev) => ({
          ...prev,
          paths: prev.paths.filter((p) => p.id !== active.pathId)
        }));
        s.setSelectedPathIds(new Set());
      }
    }
    inlineEditRef.current = null;
    if (s.editingTextId) {
      s.setEditingTextId(null);
    }
    blurInlineCatcher();
    scheduleDraw();
  }, [scheduleDraw]);

  // Release focus from the always-mounted catcher once editing ends so single-key
  // tool shortcuts (V, T, ...) work normally again.
  function blurInlineCatcher() {
    const ta = inlineTextareaRef.current;
    if (ta && document.activeElement === ta) ta.blur();
  }

  // Synchronously focus the always-mounted inline text catcher inside the user gesture
  // (pointerdown / dblclick). React state updates land later, so the content and
  // selection are applied directly to the DOM element here.
  const focusInlineCatcherNow = useCallback((content: string, selStart: number, selEnd: number) => {
    const ta = inlineTextareaRef.current;
    if (!ta) return;
    if (ta.value !== content) ta.value = content;
    try {
      ta.focus({ preventScroll: true });
    } catch {
      ta.focus();
    }
    try {
      ta.setSelectionRange(selStart, selEnd);
    } catch {
      // Ignore if not supported
    }
  }, []);

  // Re-confirm catcher focus after mouse release / next frame, unless the user
  // explicitly focused another input, select, or textarea (e.g. Inspector controls).
  const reconfirmInlineCatcherFocus = useCallback(() => {
    const run = () => {
      const edit = inlineEditRef.current;
      if (!edit) return;
      const active = document.activeElement as HTMLElement | null;
      const ta = inlineTextareaRef.current;
      if (!ta) return;
      if (active === ta) return;
      if (active && active !== document.body && active.tagName !== "CANVAS") {
        const tag = active.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || active.isContentEditable) {
          return;
        }
      }
      const s = storeRef.current;
      const target = s.doc.paths.find((p) => p.id === edit.pathId && p.kind === "text" && p.text);
      const content = target?.text?.content ?? ta.value;
      focusInlineCatcherNow(content, edit.selStart, edit.selEnd);
    };
    run();
    requestAnimationFrame(run);
  }, [focusInlineCatcherNow]);

  // Manage invisible offscreen keystroke catcher focus & 530ms canvas-only blinking caret
  useEffect(() => {
    const editId = store.editingTextId;
    if (!editId) {
      if (inlineEditRef.current) {
        const prev = inlineEditRef.current;
        if (prev.isNew) {
          const s = storeRef.current;
          const target = s.doc.paths.find((p) => p.id === prev.pathId && p.kind === "text" && p.text);
          if (target && target.text && target.text.content.trim().length === 0) {
            s.commitDoc((d) => ({
              ...d,
              paths: d.paths.filter((p) => p.id !== prev.pathId)
            }));
            s.setSelectedPathIds(new Set());
          }
        }
        inlineEditRef.current = null;
        scheduleDraw();
      }
      blurInlineCatcher();
      return;
    }

    const s = storeRef.current;
    const target = s.doc.paths.find((p) => p.id === editId && p.kind === "text" && p.text);
    const len = target?.text?.content.length ?? 0;

    if (!inlineEditRef.current || inlineEditRef.current.pathId !== editId) {
      inlineEditRef.current = {
        pathId: editId,
        isNew: false,
        selStart: len,
        selEnd: len,
        caretVisible: true
      };
    }

    const ta = inlineTextareaRef.current;
    if (ta) {
      ta.focus({ preventScroll: true });
      const { selStart, selEnd } = inlineEditRef.current;
      try {
        ta.setSelectionRange(selStart, selEnd);
      } catch {
        // Ignore if not supported
      }
    }
    scheduleDraw();

    const interval = window.setInterval(() => {
      if (!inlineEditRef.current) return;
      inlineEditRef.current.caretVisible = !inlineEditRef.current.caretVisible;
      scheduleDraw();
    }, 530);

    return () => {
      window.clearInterval(interval);
    };
  }, [store.editingTextId, scheduleDraw]);

  // End inline text editing (and stop the blinking caret) as soon as the edited text is
  // deselected, removed, hidden/locked, converted to outlines, or the tool changes.
  const prevToolForEditRef = useRef(store.activeTool);
  useEffect(() => {
    const toolChanged = prevToolForEditRef.current !== store.activeTool;
    prevToolForEditRef.current = store.activeTool;
    const editId = store.editingTextId;
    if (!editId) return;
    if (
      shouldEndInlineTextEdit({
        editingTextId: editId,
        selectedPathIds: store.selectedPathIds,
        paths: store.doc.paths,
        toolChanged
      })
    ) {
      finishInlineTextEdit();
    }
  }, [
    store.editingTextId,
    store.selectedPathIds,
    store.activeTool,
    store.doc.paths,
    finishInlineTextEdit
  ]);

  // Clear Type-on-Path & transform hover cursors when switching tools
  useEffect(() => {
    setDynamicCursor(null);
    if (store.activeTool !== "type" && typeHoverPathIdRef.current) {
      typeHoverPathIdRef.current = null;
      canvasRef.current?.classList.remove("cursor-type-on-path");
      scheduleDraw();
    }
  }, [store.activeTool, scheduleDraw, setDynamicCursor]);

  // Redraw when committed React state changes (still coalesced through rAF).
  useEffect(() => {
    scheduleDraw();
  }, [
    store.doc,
    store.viewport,
    store.activeTool,
    store.selectedPathIds,
    store.selectedAnchor,
    store.selectedAnchors,
    store.selectedHandle,
    store.selectedSegment,
    store.selectedMeshNodes,
    store.showGrid,
    store.showUserGuides,
    store.selectedGuideId,
    store.alignTarget,
    store.keyObjectId,
    store.gridSize,
    store.outlineView,
    store.offsetPreviewPaths,
    store.studioMode,
    store.activeBitmapNotebook,
    store.bitmapSymmetry,
    store.bitmapSelection,
    scheduleDraw
  ]);

  useEffect(() => {
    if (store.studioMode !== "bitmap" || !store.bitmapSelection?.bounds) return;
    const timer = window.setInterval(() => {
      antsOffsetRef.current = (antsOffsetRef.current + 1) % 8;
      scheduleDraw();
    }, 120);
    return () => window.clearInterval(timer);
  }, [store.studioMode, store.bitmapSelection, scheduleDraw]);

  useEffect(() => {
    if (store.studioMode !== "bitmap") {
      setBitmapCursor((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    }
  }, [store.studioMode]);

  useEffect(() => {
    return subscribeBitmapCacheReady(() => {
      scheduleDraw();
    });
  }, [scheduleDraw]);

  useEffect(() => {
    if (store.activeTool === "shapeBuilder") {
      const { regions } = getShapeBuilderData();
      shapeBuilderOverlayRef.current = {
        regions,
        hoveredRegionId: null,
        touchedRegionIds: new Set(),
        eraseMode: modsRef.current.alt,
        trail: []
      };
      if (regions.length === 0) {
        store.setStatusMessage("Shape Builder: Draw or select 2+ overlapping closed shapes to merge or erase");
      }
      scheduleDraw();
    } else if (shapeBuilderOverlayRef.current) {
      shapeBuilderOverlayRef.current = null;
      scheduleDraw();
    }
  }, [store.activeTool, store.doc, store.selectedPathIds, scheduleDraw]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, []);

  // ------------------------------------------------------ sizing / rect cache
  const refreshRect = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const r = canvas.getBoundingClientRect();
    rectRef.current = { left: r.left, top: r.top };
  }, []);

  const hasFittedRef = useRef(false);
  useEffect(() => {
    const el = containerRef.current;
    onContainerReady(el);
    if (!el) return;

    const applySize = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const w = Math.max(1, Math.floor(el.clientWidth));
      const h = Math.max(1, Math.floor(el.clientHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      sizeRef.current = { width: w, height: h, dpr };
      // Only touch the backing store when the pixel size actually changes
      // (assigning canvas.width clears the canvas and reallocates GPU memory).
      const bw = Math.max(1, Math.floor(w * dpr));
      const bh = Math.max(1, Math.floor(h * dpr));
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      refreshRect();
      scheduleDraw();
    };

    const observer = new ResizeObserver(() => {
      applySize();
      if (!hasFittedRef.current && el.clientWidth > 50 && el.clientHeight > 50) {
        hasFittedRef.current = true;
        storeRef.current.fitArtboardToView(el.clientWidth, el.clientHeight);
      }
    });
    observer.observe(el);
    applySize();

    const onScrollOrResize = () => refreshRect();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);

    // devicePixelRatio changes (moving between monitors / OS scaling)
    let mql: MediaQueryList | null = null;
    const onDprChange = () => applySize();
    try {
      mql = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mql.addEventListener?.("change", onDprChange);
    } catch {
      mql = null;
    }

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      mql?.removeEventListener?.("change", onDprChange);
    };
  }, [onContainerReady, refreshRect, scheduleDraw]);

  // ------------------------------------------------------------ helpers
  const currentViewport = (): ViewportState =>
    liveViewportRef.current ?? storeRef.current.viewport;

  const toLocal = (clientX: number, clientY: number): Vec2 => ({
    x: clientX - rectRef.current.left,
    y: clientY - rectRef.current.top
  });

  const effectiveGridStep = (vp?: ViewportState): number => {
    const s = storeRef.current;
    return getEffectiveGridStep(s.gridSize, (vp ?? currentViewport()).zoom);
  };

  const maybeSnap = (pt: Vec2): Vec2 => {
    const s = storeRef.current;
    return s.snapToGrid ? snapPoint(pt, effectiveGridStep()) : pt;
  };

  const snapCreationPoint = (rawPt: Vec2, vp: ViewportState): Vec2 => {
    const s = storeRef.current;
    if (s.snapToGrid) {
      overlayRef.current.smartGuides = null;
      return snapPoint(rawPt, effectiveGridStep(vp));
    }
    if (s.smartGuides) {
      const snap = snapPointToTargets(rawPt, s.doc.paths, s.doc.artboard, 7 / vp.zoom);
      overlayRef.current.smartGuides = snap.guides.length > 0 ? snap.guides : null;
      if (snap.snappedX || snap.snappedY) {
        return snap.point;
      }
    } else {
      overlayRef.current.smartGuides = null;
    }
    return rawPt;
  };

  const buildShape = (
    tool: "rect" | "ellipse" | "line",
    start: Vec2,
    end: Vec2,
    mods: Modifiers
  ): VectorPath => {
    const style = storeRef.current.defaultStyle;
    const defGrad = storeRef.current.defaultFillGradient;
    const g = computeShapeDrag(tool, start, end, mods);
    if (tool === "line") return createLinePath(g.start, g.end, style);
    const shape =
      tool === "rect"
        ? createRectPath(g.x, g.y, g.width, g.height, style)
        : createEllipsePath(g.x, g.y, g.width, g.height, style);
    return defGrad ? { ...shape, fillGradient: cloneFillGradient(defGrad) } : shape;
  };

  const setLiveViewport = (vp: ViewportState) => {
    liveViewportRef.current = vp;
    liveChannel.publishZoom(vp.zoom);
    scheduleDraw();
  };

  const commitLiveViewport = useCallback(() => {
    if (wheelCommitTimer.current !== null) {
      window.clearTimeout(wheelCommitTimer.current);
      wheelCommitTimer.current = null;
    }
    const vp = liveViewportRef.current;
    if (!vp) return;
    liveViewportRef.current = null;
    storeRef.current.setViewport(vp);
  }, []);

  // ------------------------------------------------------------- pen tool
  const finishPenPath = useCallback(
    (closed: boolean) => {
      const current = penStateRef.current;
      if (!current) return;
      const s = storeRef.current;
      if (current.anchors.length >= 2) {
        const newPath: VectorPath = {
          id: uid("path"),
          name: "Pen Path",
          kind: "path",
          anchors: current.anchors,
          closed,
          style: {
            ...s.defaultStyle,
            fill: closed ? s.defaultStyle.fill : null,
            // Open pen paths need a visible stroke; closed pen shapes keep the default (no stroke).
            stroke: closed ? s.defaultStyle.stroke : s.defaultStyle.stroke ?? s.defaultStyle.fill ?? "#0f172a"
          },
          visible: true,
          locked: false
        };
        s.addPath(newPath, true);
      }
      penStateRef.current = null;
      dragRef.current = null;
      scheduleDraw();
    },
    [scheduleDraw]
  );

  // Finish open pen path if user switches away from Pen tool
  useEffect(() => {
    if (store.activeTool !== "pen" && penStateRef.current) {
      finishPenPath(false);
    }
  }, [store.activeTool, finishPenPath]);

  // -------------------------------------------------- live preview recompute
  const getOtherObjectBounds = (paths: VectorPath[], excludeIds: Set<string>): Rect[] => {
    const out: Rect[] = [];
    for (const p of paths) {
      if (!p.visible || excludeIds.has(p.id)) continue;
      const b = getPathBounds(p);
      if (b) out.push(b);
    }
    return out;
  };

  const detectPenHover = (rawWorld: Vec2, paths: VectorPath[], zoom: number): PenHoverAction | null => {
    const anchorTol = ANCHOR_HIT_PX / zoom;
    for (let i = paths.length - 1; i >= 0; i--) {
      const p = paths[i];
      if (!p.visible || p.locked) continue;
      for (const a of p.anchors) {
        if (dist(rawWorld, a) <= anchorTol) {
          return { kind: "delete", pathId: p.id, anchorId: a.id, point: { x: a.x, y: a.y } };
        }
      }
    }
    const segHit = hitTestSegment(rawWorld, paths, SEGMENT_HIT_PX / zoom);
    if (segHit) {
      return {
        kind: "add",
        pathId: segHit.pathId,
        segIndex: segHit.segIndex,
        t: segHit.t,
        point: segHit.point
      };
    }
    return null;
  };

  const applyMove = (drag: Extract<DragSession, { kind: "move" }>, rawWorld: Vec2) => {
    const s = storeRef.current;
    let dx = rawWorld.x - drag.startWorld.x;
    let dy = rawWorld.y - drag.startWorld.y;
    if (modsRef.current.shift) {
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      if (ax > ay * 2) dy = 0;
      else if (ay > ax * 2) dx = 0;
      else {
        const m = Math.max(ax, ay);
        dx = Math.sign(dx) * m;
        dy = Math.sign(dy) * m;
      }
    }
    if (s.snapToGrid) {
      const step = effectiveGridStep();
      if (drag.startBounds) {
        const snapped = snapBoundsMoveToGrid(drag.startBounds, dx, dy, step);
        dx = snapped.dx;
        dy = snapped.dy;
      } else {
        dx = Math.round(dx / step) * step;
        dy = Math.round(dy / step) * step;
      }
      overlayRef.current.smartGuides = null;
    } else if (s.smartGuides && drag.startBounds) {
      const proposed: Rect = {
        x: drag.startBounds.x + dx,
        y: drag.startBounds.y + dy,
        width: drag.startBounds.width,
        height: drag.startBounds.height
      };
      const snap = computeMoveSnap(
        proposed,
        drag.otherBounds,
        drag.beforeDoc.artboard,
        6 / currentViewport().zoom,
        s.showUserGuides ? drag.beforeDoc.guides : undefined
      );
      dx += snap.dx;
      dy += snap.dy;
      overlayRef.current.smartGuides = snap.guides;
    } else {
      overlayRef.current.smartGuides = null;
    }

    drag.lastDx = dx;
    drag.lastDy = dy;
    const isDup = modsRef.current.alt;
    drag.wasDuplicate = isDup;

    if (isDup) {
      if (!drag.clones) {
        const originals = drag.beforeDoc.paths.filter(
          (p) => drag.movingIds.has(p.id) && !p.locked
        );
        drag.clones = clonePathsPreservingGroups(originals, 0, 0);
      }
      const movedClones = drag.clones.map((c) => translatePath(c, dx, dy));
      liveDocRef.current = {
        ...drag.beforeDoc,
        paths: [...drag.beforeDoc.paths, ...movedClones]
      };
    } else {
      liveDocRef.current = {
        ...drag.beforeDoc,
        paths: drag.beforeDoc.paths.map((p) =>
          drag.movingIds.has(p.id) && !p.locked ? translatePath(p, dx, dy) : p
        )
      };
    }
    scheduleDraw();
  };

  const applyResize = (drag: Extract<DragSession, { kind: "resize" }>, p: LastPointer) => {
    const s = storeRef.current;
    const mods = modsRef.current;
    let worldPt = p.world;

    if (s.snapToGrid) {
      worldPt = snapPoint(worldPt, effectiveGridStep());
      overlayRef.current.smartGuides = null;
    } else if (s.smartGuides) {
      const h = drag.handle;
      const dragsX = h === "e" || h === "w" || h === "ne" || h === "nw" || h === "se" || h === "sw";
      const dragsY = h === "n" || h === "s" || h === "ne" || h === "nw" || h === "se" || h === "sw";
      const snap = computeResizeSnap(
        {
          x: dragsX ? worldPt.x : undefined,
          y: dragsY ? worldPt.y : undefined,
          spanY: [drag.startBounds.y, drag.startBounds.y + drag.startBounds.height],
          spanX: [drag.startBounds.x, drag.startBounds.x + drag.startBounds.width]
        },
        drag.otherBounds,
        drag.beforeDoc.artboard,
        6 / currentViewport().zoom
      );
      worldPt = {
        x: snap.snapX ?? worldPt.x,
        y: snap.snapY ?? worldPt.y
      };
      overlayRef.current.smartGuides = snap.guides;
    } else {
      overlayRef.current.smartGuides = null;
    }

    const t = computeResizeTransform(drag.startBounds, drag.handle, worldPt, mods);
    drag.lastSx = t.sx;
    drag.lastSy = t.sy;
    const selected = s.selectedPathIds;
    liveDocRef.current = {
      ...drag.beforeDoc,
      paths: drag.beforeDoc.paths.map((path) =>
        selected.has(path.id) && !path.locked ? scalePathAround(path, t.origin, t.sx, t.sy) : path
      )
    };
    scheduleDraw();
  };

  const applyShape = (drag: Extract<DragSession, { kind: "shape" }>) => {
    overlayRef.current.shapePreview = buildShape(
      drag.tool,
      drag.startWorld,
      drag.currentWorld,
      modsRef.current
    );
    scheduleDraw();
  };

  // Modifier keys: track Shift/Alt globally, keep Windows/Edge from focusing the
  // menu bar on Alt, and refresh the live preview immediately on key changes.
  useEffect(() => {
    const refresh = () => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.kind === "move") applyMove(drag, drag.lastRawWorld);
      else if (drag.kind === "resize" && drag.last) applyResize(drag, drag.last);
      else if (drag.kind === "shape") applyShape(drag);
      else if (drag.kind === "directHandle" && drag.moved) applyHandleDrag(drag);
      else if (drag.kind === "directAnchors" && drag.moved) applyDirectAnchors(drag, drag.lastRawWorld);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (storeRef.current.activeTool === "pen" && penStateRef.current) {
        if (e.key === "Enter") {
          e.preventDefault();
          finishPenPath(false);
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          if (penStateRef.current.anchors.length >= 2) {
            finishPenPath(false);
          } else {
            penStateRef.current = null;
            scheduleDraw();
          }
          return;
        }
      }

      if (e.code === "Space") {
        penSpaceRef.current = true;
      }

      if (e.key === "Alt") {
        const drag = dragRef.current;
        const sNow = storeRef.current;
        if (
          (drag && drag.kind !== "pan") ||
          (sNow.studioMode === "bitmap" &&
            (sNow.activeBitmapTool === "bitmap-brush" || sNow.activeBitmapTool === "bitmap-fill"))
        ) {
          e.preventDefault();
        }
        if (!modsRef.current.alt) {
          modsRef.current = { ...modsRef.current, alt: true };
          setAltHeld(true);
          refresh();
        }
      } else if (e.key === "Shift") {
        if (!modsRef.current.shift) {
          modsRef.current = { ...modsRef.current, shift: true };
          refresh();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        penSpaceRef.current = false;
      }
      if (e.key === "Alt") {
        const drag = dragRef.current;
        const sNow = storeRef.current;
        if (
          (drag && drag.kind !== "pan") ||
          (sNow.studioMode === "bitmap" &&
            (sNow.activeBitmapTool === "bitmap-brush" || sNow.activeBitmapTool === "bitmap-fill"))
        ) {
          e.preventDefault();
        }
        if (modsRef.current.alt) {
          modsRef.current = { ...modsRef.current, alt: false };
          setAltHeld(false);
          refresh();
        }
      } else if (e.key === "Shift") {
        if (modsRef.current.shift) {
          modsRef.current = { ...modsRef.current, shift: false };
          refresh();
        }
      }
    };

    const onBlur = () => {
      penSpaceRef.current = false;
      if (modsRef.current.alt || modsRef.current.shift) {
        modsRef.current = { shift: false, alt: false };
        setAltHeld(false);
        refresh();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishPenPath, scheduleDraw]);

  // ------------------------------------------------------------- wheel zoom
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      refreshRect();
      const screen = toLocal(e.clientX, e.clientY);
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1;
      const factor = Math.exp(-e.deltaY * unit * 0.0015);
      const vp = currentViewport();
      const nextZoom = clamp(vp.zoom * factor, 0.002, 16);
      const worldBefore = screenToWorld(screen, vp);
      setLiveViewport({
        zoom: nextZoom,
        panX: screen.x - worldBefore.x * nextZoom,
        panY: screen.y - worldBefore.y * nextZoom
      });
      liveChannel.publishCursor(worldBefore);
      // Commit to React once the wheel burst settles.
      if (wheelCommitTimer.current !== null) window.clearTimeout(wheelCommitTimer.current);
      wheelCommitTimer.current = window.setTimeout(() => {
        wheelCommitTimer.current = null;
        if (!dragRef.current && !pinchRef.current) commitLiveViewport();
      }, WHEEL_COMMIT_DELAY_MS);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commitLiveViewport, refreshRect]);


  const isLiveDocDrag = (kind: DragSession["kind"]) =>
    kind === "move" ||
    kind === "resize" ||
    kind === "rotate" ||
    kind === "directAnchors" ||
    kind === "directHandle" ||
    kind === "apAnchor" ||
    kind === "apSegment" ||
    kind === "cornerWidget";

  /** Anchors whose Bezier handles are currently drawn (and therefore grabbable). */
  const displayedHandleKeys = (includeHover: boolean): Set<string> => {
    const c = committedRef.current;
    const keys = new Set<string>();
    for (const r of c.selectedAnchors) keys.add(anchorKey(r.pathId, r.anchorId));
    if (c.selectedHandle) keys.add(anchorKey(c.selectedHandle.pathId, c.selectedHandle.anchorId));
    const seg = c.selectedSegment;
    if (seg) {
      const p = c.doc.paths.find((pp) => pp.id === seg.pathId);
      if (p && p.anchors.length > 1) {
        const a0 = p.anchors[seg.segIndex];
        const a1 = p.anchors[(seg.segIndex + 1) % p.anchors.length];
        if (a0) keys.add(anchorKey(p.id, a0.id));
        if (a1) keys.add(anchorKey(p.id, a1.id));
      }
    }
    const h = hoverAnchorRef.current;
    if (includeHover && h) keys.add(anchorKey(h.pathId, h.anchorId));
    return keys;
  };

  const selectPathsForAnchors = (refs: SelectedAnchorRef[], additive = false) => {
    const s = storeRef.current;
    const ids = new Set(refs.map((r) => r.pathId));
    if (additive) {
      s.setSelectedPathIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.add(id);
        return next;
      });
    } else {
      s.setSelectedPathIds(ids);
    }
  };

  const applyDirectAnchors = (
    drag: Extract<DragSession, { kind: "directAnchors" }>,
    rawWorld: Vec2
  ) => {
    const s = storeRef.current;
    let dx = rawWorld.x - drag.startWorld.x;
    let dy = rawWorld.y - drag.startWorld.y;
    if (modsRef.current.shift) {
      const c = constrainDelta45(dx, dy);
      dx = c.x;
      dy = c.y;
    }
    if (s.snapToGrid) {
      const step = effectiveGridStep();
      const firstRef = drag.anchors[0];
      const origPath = firstRef ? drag.beforeDoc.paths.find((p) => p.id === firstRef.pathId) : null;
      const origAnchor = origPath && firstRef ? origPath.anchors.find((a) => a.id === firstRef.anchorId) : null;
      if (origAnchor) {
        const snapped = snapAnchorMoveToGrid({ x: origAnchor.x, y: origAnchor.y }, dx, dy, step);
        dx = snapped.dx;
        dy = snapped.dy;
      } else {
        dx = Math.round(dx / step) * step;
        dy = Math.round(dy / step) * step;
      }
    }
    liveDocRef.current = translateSelectedAnchors(drag.beforeDoc, drag.anchors, dx, dy);
    scheduleDraw();
  };

  const applyHandleDrag = (drag: Extract<DragSession, { kind: "directHandle" }>) => {
    const zoom = currentViewport().zoom;
    liveDocRef.current = dragAnchorHandle(
      drag.beforeDoc,
      drag.pathId,
      drag.anchorId,
      drag.handle,
      drag.lastWorld,
      {
        alt: modsRef.current.alt,
        shift: modsRef.current.shift,
        retractDist: drag.retract ? HANDLE_RETRACT_PX / zoom : 0,
        forceIndependent: drag.forceIndependent
      }
    );
    scheduleDraw();
  };

  const handleDirectSelectDown = (
    rawWorld: Vec2,
    screen: Vec2,
    shift: boolean,
    zoom: number,
    pointerType = "mouse"
  ) => {
    const s = storeRef.current;
    const hitMult = getPointerHitMultiplier(pointerType);
    const anchorTol = (ANCHOR_HIT_PX * hitMult) / zoom;
    const handleTol = (HANDLE_HIT_PX * hitMult) / zoom;

    // 0. Live corner widgets (same priority tier as handles)
    const corners = getLiveCorners(s.doc, s.selectedPathIds, s.selectedAnchors);
    const widget = corners.length > 0 ? hitTestCornerWidget(rawWorld, corners, zoom) : null;
    if (widget) {
      const now = performance.now();
      const last = lastWidgetClickRef.current;
      if (
        last &&
        now - last.time < 350 &&
        last.pathId === widget.pathId &&
        last.anchorId === widget.anchorId
      ) {
        // Double-click on a sharp corner widget keeps it sharp (radius 0).
        lastWidgetClickRef.current = null;
        return;
      }
      lastWidgetClickRef.current = { time: now, pathId: widget.pathId, anchorId: widget.anchorId };
      dragRef.current = {
        kind: "cornerWidget",
        corner: widget,
        targets: corners,
        startWorld: rawWorld,
        beforeDoc: s.doc,
        radius: 0,
        newAnchors: []
      };
      return;
    }

    const hit = hitTestDirectSelect(rawWorld, s.doc.paths, s.selectedPathIds, anchorTol, {
      handleAnchorKeys: displayedHandleKeys(true),
      handleTolerance: handleTol
    });

    // 1. Handle tips
    if (hit && hit.kind === "handle") {
      s.setSelectedHandle({ pathId: hit.pathId, anchorId: hit.anchorId, handle: hit.handle });
      s.setSelectedSegment(null);
      dragRef.current = {
        kind: "directHandle",
        pathId: hit.pathId,
        anchorId: hit.anchorId,
        handle: hit.handle,
        beforeDoc: s.doc,
        startScreen: screen,
        moved: false,
        lastWorld: rawWorld,
        forceIndependent: false,
        retract: true
      };
      return;
    }

    // 2. Anchors
    if (hit && hit.kind === "anchor") {
      const ref: SelectedAnchorRef = { pathId: hit.pathId, anchorId: hit.anchorId };
      const already = hasAnchor(s.selectedAnchors, ref);
      let anchors: SelectedAnchorRef[];
      let deselectOnClick: SelectedAnchorRef | null = null;
      if (shift) {
        if (already) {
          anchors = s.selectedAnchors;
          deselectOnClick = ref;
        } else {
          anchors = [...s.selectedAnchors, ref];
        }
      } else {
        anchors = already ? s.selectedAnchors : [ref];
      }
      s.setSelectedAnchors(anchors);
      s.setSelectedSegment(null);
      selectPathsForAnchors(anchors);
      dragRef.current = {
        kind: "directAnchors",
        anchors,
        startWorld: rawWorld,
        lastRawWorld: rawWorld,
        startScreen: screen,
        beforeDoc: s.doc,
        moved: false,
        deselectOnClick
      };
      return;
    }

    // 3. Path segment / fill: select the path/segment AND allow dragging the whole object
    if (hit && hit.kind === "path") {
      let nextSelected: Set<string>;
      let deselected = false;
      if (shift) {
        nextSelected = new Set(s.selectedPathIds);
        if (nextSelected.has(hit.pathId)) {
          nextSelected.delete(hit.pathId);
          deselected = true;
        } else {
          nextSelected.add(hit.pathId);
        }
        s.setSelectedPathIds(nextSelected);
      } else if (s.selectedPathIds.has(hit.pathId)) {
        nextSelected = new Set(s.selectedPathIds);
      } else {
        nextSelected = new Set([hit.pathId]);
        s.setSelectedPathIds(nextSelected);
      }
      s.setSelectedAnchors([]);
      const segHit = hitTestSegment(rawWorld, s.doc.paths, SEGMENT_HIT_PX / zoom, new Set([hit.pathId]));
      s.setSelectedSegment(
        segHit && segHit.pathId === hit.pathId
          ? { pathId: segHit.pathId, segIndex: segHit.segIndex }
          : null
      );
      // Start whole-object move drag (individual path(s), not group-expanded) with click-vs-drag threshold
      if (!deselected && nextSelected.size > 0) {
        const movingPaths = s.doc.paths.filter((p) => nextSelected.has(p.id) && p.visible && !p.locked);
        if (movingPaths.length > 0) {
          const movingIds = new Set(movingPaths.map((p) => p.id));
          dragRef.current = {
            kind: "move",
            startWorld: rawWorld,
            startScreen: screen,
            moved: false,
            lastRawWorld: rawWorld,
            beforeDoc: s.doc,
            movingIds,
            startBounds: getSelectionBounds(movingPaths),
            otherBounds: getOtherObjectBounds(s.doc.paths, movingIds),
            clones: null,
            wasDuplicate: false,
            lastDx: 0,
            lastDy: 0
          };
        }
      }
      return;
    }

    // 4. Empty canvas: marquee multi-anchor selection
    dragRef.current = {
      kind: "anchorMarquee",
      startWorld: rawWorld,
      startScreen: screen,
      currentWorld: rawWorld,
      additive: shift,
      base: shift ? s.selectedAnchors : [],
      dragged: false
    };
    if (!shift) {
      s.setSelectedAnchors([]);
      s.setSelectedSegment(null);
      s.setSelectedPathIds(new Set());
    }
  };

  /**
   * Anchor Point tool (also Pen + Alt). Returns true if something was hit.
   * onlyIfHit: when true (Pen + Alt) an empty click falls through to the Pen.
   */
  const handleAnchorPointDown = (
    rawWorld: Vec2,
    screen: Vec2,
    zoom: number,
    onlyIfHit: boolean,
    pointerType = "mouse"
  ): boolean => {
    const s = storeRef.current;
    const hitMult = getPointerHitMultiplier(pointerType);
    const anchorTol = (ANCHOR_HIT_PX * hitMult) / zoom;
    const handleTol = (HANDLE_HIT_PX * hitMult) / zoom;

    // Handles: any visible handle on selected paths, plus hovered anchors' handles.
    const keys = displayedHandleKeys(true);
    for (const p of s.doc.paths) {
      if (s.selectedPathIds.has(p.id)) for (const a of p.anchors) keys.add(anchorKey(p.id, a.id));
    }
    // Also consider handles of the anchor nearest the pointer on any path.
    const near = hitTestDirectSelect(rawWorld, s.doc.paths, s.selectedPathIds, handleTol * 2);
    if (near && near.kind === "anchor") keys.add(anchorKey(near.pathId, near.anchorId));

    const hit = hitTestDirectSelect(rawWorld, s.doc.paths, s.selectedPathIds, anchorTol, {
      handleAnchorKeys: keys,
      handleTolerance: handleTol
    });

    if (hit && hit.kind === "handle") {
      s.setSelectedSegment(null);
      dragRef.current = {
        kind: "directHandle",
        pathId: hit.pathId,
        anchorId: hit.anchorId,
        handle: hit.handle,
        beforeDoc: s.doc,
        startScreen: screen,
        moved: false,
        lastWorld: rawWorld,
        forceIndependent: true,
        retract: false
      };
      return true;
    }

    if (hit && hit.kind === "anchor") {
      s.setSelectedPathIds(new Set([hit.pathId]));
      s.setSelectedAnchors([{ pathId: hit.pathId, anchorId: hit.anchorId }]);
      s.setSelectedSegment(null);
      dragRef.current = {
        kind: "apAnchor",
        pathId: hit.pathId,
        anchorId: hit.anchorId,
        startScreen: screen,
        beforeDoc: s.doc,
        dragged: false
      };
      return true;
    }

    const segHit = hitTestSegment(
      rawWorld,
      s.doc.paths,
      SEGMENT_HIT_PX / zoom + 2 / zoom,
      s.selectedPathIds
    );
    if (segHit) {
      s.setSelectedPathIds(new Set([segHit.pathId]));
      s.setSelectedAnchors([]);
      s.setSelectedSegment({ pathId: segHit.pathId, segIndex: segHit.segIndex });
      dragRef.current = {
        kind: "apSegment",
        hit: segHit,
        startScreen: screen,
        beforeDoc: s.doc,
        state: null,
        dragged: false
      };
      return true;
    }

    if (onlyIfHit) return false;
    s.setSelectedAnchors([]);
    s.setSelectedSegment(null);
    return false;
  };

  // ------------------------------------------------------------- pointer down
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Type tool clicks skip pointer capture + default focus behavior so the browser's
    // native mouseup/click handling on <canvas> cannot steal focus from the text catcher.
    const isTypeClick =
      storeRef.current.activeTool === "type" &&
      e.button === 0 &&
      !spaceRef.current
    if (isTypeClick) {
      e.preventDefault();
    } else {
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    }
    refreshRect();
    // Only trust positive modifier flags from pointer events; key state is tracked
    // via keydown/keyup (some synthetic/pen event paths omit modifier flags).
    modsRef.current = {
      shift: modsRef.current.shift || e.shiftKey,
      alt: modsRef.current.alt || e.altKey
    };

    const s = storeRef.current;
    const device: PointerDevice =
      e.pointerType === "pen" ? "pen" : e.pointerType === "touch" ? "touch" : "mouse";
    liveChannel.publishDevice(device);
    if (device === "pen" && !s.stylusDetected) {
      s.setStylusDetected(true);
    }

    const screen = toLocal(e.clientX, e.clientY);

    // Multi-touch pinch-zoom, two-finger pan, and 2/3-finger tap Undo/Redo
    if (device === "touch") {
      touchPointsRef.current.set(e.pointerId, screen);
      const count = touchPointsRef.current.size;
      touchTapRef.current = registerTouchDown(
        touchTapRef.current,
        e.pointerId,
        screen,
        touchPointsRef.current,
        performance.now()
      );
      if (count >= 2) {
        if (count >= 3) {
          pinchRef.current = null;
          dragRef.current = null;
          return;
        }
        const pts = Array.from(touchPointsRef.current.values());
        const vp = currentViewport();
        pinchRef.current = {
          startDist: Math.max(10, dist(pts[0], pts[1])),
          startCenter: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
          startZoom: vp.zoom,
          startPan: { x: vp.panX, y: vp.panY }
        };
        // Cancel any stray single-finger action
        const drag = dragRef.current;
        if (drag && (drag.kind === "move" || drag.kind === "resize" || drag.kind === "rotate" ||
          isLiveDocDrag(drag.kind))) {
          liveDocRef.current = null;
        }
        dragRef.current = null;
        overlayRef.current = {
          marquee: null,
          marqueeAnchors: null,
          cornerLabel: null,
          shapePreview: null,
          pencilPoints: null,
          smartGuides: null
        };
        scheduleDraw();
        return;
      }

      // Surface Pro 4 Palm Rejection: ignore single-finger touch when Pen-Only Draw or Stylus detected
      if (
        (s.penOnlyDraw || s.stylusDetected) &&
        (s.studioMode === "bitmap" || DRAWING_TOOLS.has(s.activeTool))
      ) {
        return;
      }
    }

    // Ruler drag-out guides (top ruler -> horizontal guide, left ruler -> vertical guide)
    if (e.button === 0 && s.showRulers) {
      const vpNow = currentViewport();
      if (screen.y <= RULER_SIZE && screen.x > RULER_SIZE) {
        const pos = screenToWorld(screen, vpNow).y;
        dragRef.current = { kind: "guide", guideId: null, orientation: "horizontal", pos, removing: true };
        draggingGuideRef.current = { orientation: "horizontal", pos, removing: true };
        scheduleDraw();
        return;
      }
      if (screen.x <= RULER_SIZE && screen.y > RULER_SIZE) {
        const pos = screenToWorld(screen, vpNow).x;
        dragRef.current = { kind: "guide", guideId: null, orientation: "vertical", pos, removing: true };
        draggingGuideRef.current = { orientation: "vertical", pos, removing: true };
        scheduleDraw();
        return;
      }
    }

    // Grab existing user guide to move or drag back onto ruler to delete (Select tool)
    if (e.button === 0 && s.activeTool === "select" && s.showUserGuides && (s.doc.guides?.length ?? 0) > 0) {
      const vpNow = currentViewport();
      const guideHit = (s.doc.guides ?? []).find((g) => {
        if (g.orientation === "horizontal") {
          return Math.abs(g.pos * vpNow.zoom + vpNow.panY - screen.y) <= 5;
        }
        return Math.abs(g.pos * vpNow.zoom + vpNow.panX - screen.x) <= 5;
      });
      if (guideHit) {
        s.setSelectedGuideId(guideHit.id);
        s.setSelectedPathIds(new Set());
        s.setSelectedAnchor(null);
        dragRef.current = {
          kind: "guide",
          guideId: guideHit.id,
          orientation: guideHit.orientation,
          pos: guideHit.pos,
          removing: false
        };
        draggingGuideRef.current = {
          orientation: guideHit.orientation,
          pos: guideHit.pos,
          removing: false
        };
        scheduleDraw();
        return;
      }
    }

    // Middle-click, Hand tool, or Space+drag pans viewport
    if (e.button === 1 || s.activeTool === "hand" || spaceRef.current) {
      const vp = currentViewport();
      dragRef.current = {
        kind: "pan",
        startScreen: screen,
        startPan: { x: vp.panX, y: vp.panY }
      };
      return;
    }

    const isPenEraser = isPenEraserEvent(e);
    penEraserActiveRef.current = isPenEraser;
    if (e.button !== 0 && !isPenEraser) return;

    const vp = currentViewport();
    const rawWorld = screenToWorld(screen, vp);
    const world = maybeSnap(rawWorld);
    liveChannel.publishCursor(rawWorld);

    // Phase 2: Bitmap Design Studio tools (Brush, Eraser, Fill, Lasso, Magic Wand, Move, Eyedropper)
    if (s.studioMode === "bitmap") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (!nb || !nbPath) {
        s.setStatusMessage("No active Bitmap Notebook — click + New Notebook");
        return;
      }
      const page = getActivePage(nb);
      const layer = getActiveLayer(nb);
      const pxPt = worldToNotebookPixel(nbPath, nb, rawWorld);

      // Drag Symmetry center pivot handle if clicked within 12 screen px
      if (s.bitmapSymmetry.mode !== "off") {
        const centerWorld = notebookPixelToWorld(nbPath, nb, {
          x: s.bitmapSymmetry.centerX * nb.pixelWidth,
          y: s.bitmapSymmetry.centerY * nb.pixelHeight
        });
        const centerScreen = worldToScreen(centerWorld, vp);
        if (Math.hypot(screen.x - centerScreen.x, screen.y - centerScreen.y) <= 12) {
          dragRef.current = { kind: "bitmapSymmetryCenter", notebookId: nb.id };
          return;
        }
      }

      // Eyedropper (I) or Alt-hold temporary Eyedropper on Brush / Fill (Unified: vectors, gradients & bitmaps)
      const isAltTempEyedropper =
        !isPenEraser &&
        (e.altKey || modsRef.current.alt) &&
        (s.activeBitmapTool === "bitmap-brush" || s.activeBitmapTool === "bitmap-fill");
      if (!isPenEraser && (s.activeBitmapTool === "bitmap-eyedropper" || isAltTempEyedropper)) {
        const activeOnly = s.bitmapEyedropperScope === "notebook" || e.shiftKey;
        const sampled = sampleUnifiedColorAtPoint(s.doc, rawWorld, {
          activeNotebookOnly: activeOnly,
          activeNotebookId: nb.id
        });
        if (sampled && sampled.alpha > 0) {
          s.setBitmapForegroundColor(sampled.hex);
          const srcLabel =
            sampled.source === "bitmap"
              ? "bitmap"
              : sampled.source === "vector-gradient"
                ? "gradient"
                : sampled.source === "vector-mesh"
                  ? "mesh"
                  : sampled.source === "artboard"
                    ? "artboard"
                    : "vector";
          s.setStatusMessage(`Sampled ${sampled.hex.toUpperCase()} from ${srcLabel}`);
          s.showBitmapHud(`Sampled ${sampled.hex.toUpperCase()}`);
        } else {
          s.setStatusMessage("Sampled transparent pixel");
        }
        return;
      }

      // Marquee Select (M)
      if (!isPenEraser && s.activeBitmapTool === "bitmap-marquee") {
        const mode: "replace" | "add" | "subtract" = e.shiftKey
          ? "add"
          : e.altKey
            ? "subtract"
            : "replace";
        dragRef.current = {
          kind: "bitmapMarquee",
          notebookId: nb.id,
          width: nb.pixelWidth,
          height: nb.pixelHeight,
          startPx: pxPt,
          currentPx: pxPt,
          shape: s.bitmapMarquee.shape,
          feather: s.bitmapMarquee.feather,
          mode
        };
        scheduleDraw();
        return;
      }

      // Crop Tool (C)
      if (!isPenEraser && s.activeBitmapTool === "bitmap-crop") {
        dragRef.current = {
          kind: "bitmapCrop",
          notebookId: nb.id,
          width: nb.pixelWidth,
          height: nb.pixelHeight,
          startPx: pxPt,
          currentPx: pxPt
        };
        scheduleDraw();
        return;
      }

      // Lasso Select (L)
      if (!isPenEraser && s.activeBitmapTool === "bitmap-lasso") {
        const mode: "replace" | "add" | "subtract" = e.shiftKey
          ? "add"
          : e.altKey
            ? "subtract"
            : "replace";
        dragRef.current = {
          kind: "bitmapLasso",
          notebookId: nb.id,
          width: nb.pixelWidth,
          height: nb.pixelHeight,
          points: [pxPt],
          mode
        };
        scheduleDraw();
        return;
      }

      // Magic Wand Select (W)
      if (!isPenEraser && s.activeBitmapTool === "bitmap-wand") {
        const mode: "replace" | "add" | "subtract" = e.shiftKey
          ? "add"
          : e.altKey
            ? "subtract"
            : "replace";
        void loadLayerToCanvas(nb, layer).then((workCanvas) => {
          const wctx = workCanvas.getContext("2d");
          if (!wctx) return;
          const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
          const wandMask = createMagicWandSelectionMask(
            imgData.data,
            workCanvas.width,
            workCanvas.height,
            pxPt.x,
            pxPt.y,
            s.bitmapWand.tolerance
          );
          const combined = combineSelectionMasks(s.bitmapSelection, wandMask, mode);
          s.setBitmapSelection(combined.bounds ? combined : null);
          s.showBitmapHud(
            combined.bounds
              ? `Selected ${combined.bounds.width}×${combined.bounds.height} px`
              : "Selection empty"
          );
        });
        return;
      }

      if (!page.visible || !layer.visible) {
        s.setStatusMessage("Active raster layer or page is hidden — unhide it to edit");
        return;
      }
      if (layer.locked) {
        s.setStatusMessage(`Layer "${layer.name}" is locked — unlock it in Layers to edit`);
        return;
      }

      const pointerPressure = device === "pen" ? (e.pressure > 0 ? e.pressure : 0.5) : 1;
      const activeColorHex = s.bitmapForegroundColor || "#111827";

      if (!isPenEraser && s.activeBitmapTool === "bitmap-fill") {
        void loadLayerToCanvas(nb, layer).then((workCanvas) => {
          const wctx = workCanvas.getContext("2d");
          if (!wctx) return;
          const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
          const fillRgba = hexToRgbaBytes(activeColorHex, 1);
          const changed = floodFillRgba(
            imgData.data,
            workCanvas.width,
            workCanvas.height,
            pxPt.x,
            pxPt.y,
            fillRgba,
            s.bitmapFill.tolerance,
            s.bitmapSelection
          );
          if (changed) {
            wctx.putImageData(imgData, 0, 0);
            s.commitBitmapLayerImage(nb.id, layer.id, workCanvas.toDataURL("image/png"), "Applied Fill Bucket");
          }
        });
        return;
      }

      // Bitmap Type (T): open inline text editor at the clicked notebook pixel.
      if (!isPenEraser && s.activeBitmapTool === "bitmap-type") {
        const inside =
          pxPt.x >= 0 && pxPt.y >= 0 && pxPt.x <= nb.pixelWidth && pxPt.y <= nb.pixelHeight;
        if (!inside) {
          s.setStatusMessage("Click inside the active Bitmap Notebook to place text");
          return;
        }
        const prev = bitmapTextEditRef.current;
        if (prev && prev.value.trim().length > 0) {
          commitBitmapTextRef.current?.();
        }
        setBitmapTextEdit({ notebookId: nb.id, px: pxPt, screen, value: "" });
        requestAnimationFrame(() => bitmapTextAreaRef.current?.focus());
        return;
      }

      if (!isPenEraser && s.activeBitmapTool === "bitmap-move") {
        const handle = hitBitmapManipulateHandle(s, screen, vp);
        if (handle) {
          if (!page.visible || !layer.visible) {
            s.setStatusMessage("Active raster layer or page is hidden — unhide it to edit");
            return;
          }
          if (layer.locked) {
            s.setStatusMessage(`Layer "${layer.name}" is locked — unlock it in Layers to edit`);
            return;
          }
          const bounds = getBitmapManipulateBounds(s);
          if (bounds) {
            const activeMask =
              s.bitmapSelection &&
              s.bitmapSelection.bounds &&
              s.bitmapSelection.width === nb.pixelWidth &&
              s.bitmapSelection.height === nb.pixelHeight
                ? s.bitmapSelection
                : null;
            void loadLayerToCanvas(nb, layer).then((workCanvas) => {
              const wctx = workCanvas.getContext("2d");
              if (!wctx) return;
              const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
              const originalData = new Uint8ClampedArray(imgData.data);
              let floatingCanvas = document.createElement("canvas");
              floatingCanvas.width = workCanvas.width;
              floatingCanvas.height = workCanvas.height;
              floatingCanvas.getContext("2d")?.drawImage(workCanvas, 0, 0);
              let remainingData: Uint8ClampedArray | null = null;
              const baseCanvas = document.createElement("canvas");
              baseCanvas.width = workCanvas.width;
              baseCanvas.height = workCanvas.height;
              if (activeMask) {
                const lifted = extractSelectedPixels(originalData, workCanvas.width, workCanvas.height, activeMask);
                floatingCanvas = document.createElement("canvas");
                floatingCanvas.width = workCanvas.width;
                floatingCanvas.height = workCanvas.height;
                floatingCanvas.getContext("2d")?.putImageData(
                  new ImageData(new Uint8ClampedArray(lifted.floating), workCanvas.width, workCanvas.height),
                  0,
                  0
                );
                remainingData = lifted.remaining;
                baseCanvas.getContext("2d")?.putImageData(
                  new ImageData(new Uint8ClampedArray(lifted.remaining), workCanvas.width, workCanvas.height),
                  0,
                  0
                );
              }
              setLiveBitmapLayerOverride({
                notebookId: nb.id,
                pageId: page.id,
                layerId: layer.id,
                canvas: workCanvas
              });
              manipulatePreviewRef.current = { bounds, transform: IDENTITY_BITMAP_TRANSFORM };
              dragRef.current = {
                kind: "bitmapManipulate",
                notebookId: nb.id,
                layerId: layer.id,
                handle,
                bounds,
                canvas: workCanvas,
                baseCanvas,
                floatingCanvas,
                remainingData,
                selectionMask: activeMask,
                width: workCanvas.width,
                height: workCanvas.height,
                startPx: pxPt,
                transform: IDENTITY_BITMAP_TRANSFORM,
                moved: false
              };
              scheduleDraw();
            });
            return;
          }
        }
        const activeMask =
          s.bitmapSelection &&
          s.bitmapSelection.bounds &&
          s.bitmapSelection.width === nb.pixelWidth &&
          s.bitmapSelection.height === nb.pixelHeight
            ? s.bitmapSelection
            : null;
        void loadLayerToCanvas(nb, layer).then((workCanvas) => {
          const wctx = workCanvas.getContext("2d");
          if (!wctx) return;
          const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
          const originalData = new Uint8ClampedArray(imgData.data);
          let floatingData: Uint8ClampedArray | undefined;
          let remainingData: Uint8ClampedArray | undefined;
          if (activeMask) {
            const lifted = extractSelectedPixels(originalData, workCanvas.width, workCanvas.height, activeMask);
            floatingData = lifted.floating;
            remainingData = lifted.remaining;
          }
          setLiveBitmapLayerOverride({
            notebookId: nb.id,
            pageId: page.id,
            layerId: layer.id,
            canvas: workCanvas
          });
          dragRef.current = {
            kind: "bitmapMove",
            notebookId: nb.id,
            pageId: page.id,
            layerId: layer.id,
            canvas: workCanvas,
            ctx: wctx,
            originalData,
            floatingData,
            remainingData,
            selectionMask: activeMask,
            width: workCanvas.width,
            height: workCanvas.height,
            startPx: pxPt,
            lastDx: 0,
            lastDy: 0
          };
          scheduleDraw();
        });
        return;
      }

      // Clone Stamp (S) & Healing Brush (J)
      if (!isPenEraser && (s.activeBitmapTool === "bitmap-clone" || s.activeBitmapTool === "bitmap-heal")) {
        if (e.altKey) {
          s.setBitmapCloneSource({ x: pxPt.x, y: pxPt.y });
          s.showBitmapHud(`Clone source set (${Math.round(pxPt.x)}, ${Math.round(pxPt.y)})`);
          scheduleDraw();
          return;
        }
        const srcStart = s.bitmapCloneSource;
        if (!srcStart) {
          s.showBitmapHud("Alt+Click on canvas to set clone source");
          return;
        }
        const mode: "clone" | "heal" = s.activeBitmapTool === "bitmap-heal" ? "heal" : "clone";
        void loadLayerToCanvas(nb, layer).then((workCanvas) => {
          const wctx = workCanvas.getContext("2d");
          if (!wctx) return;
          const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
          const srcSnapshot = new Uint8ClampedArray(imgData.data);
          const cfg = s.bitmapClone;
          const radius = cfg.size / 2;
          if (mode === "heal") {
            stampHealDab(
              imgData.data,
              srcSnapshot,
              workCanvas.width,
              workCanvas.height,
              pxPt.x,
              pxPt.y,
              srcStart.x,
              srcStart.y,
              { radius, hardness: cfg.hardness, opacity: cfg.opacity, selectionMask: s.bitmapSelection }
            );
          } else {
            stampCloneDab(
              imgData.data,
              srcSnapshot,
              workCanvas.width,
              workCanvas.height,
              pxPt.x,
              pxPt.y,
              srcStart.x,
              srcStart.y,
              { radius, hardness: cfg.hardness, opacity: cfg.opacity, selectionMask: s.bitmapSelection }
            );
          }
          wctx.putImageData(imgData, 0, 0);
          setLiveBitmapLayerOverride({
            notebookId: nb.id,
            pageId: page.id,
            layerId: layer.id,
            canvas: workCanvas
          });
          dragRef.current = {
            kind: "bitmapClone",
            notebookId: nb.id,
            pageId: page.id,
            layerId: layer.id,
            mode,
            canvas: workCanvas,
            ctx: wctx,
            srcSnapshot,
            imgData,
            srcStart,
            dstStart: pxPt,
            lastPx: pxPt
          };
          scheduleDraw();
        });
        return;
      }

      // Retouch Tool (R): Smudge / Blur / Sharpen / Dodge / Burn
      if (!isPenEraser && s.activeBitmapTool === "bitmap-retouch") {
        void loadLayerToCanvas(nb, layer).then((workCanvas) => {
          const wctx = workCanvas.getContext("2d");
          if (!wctx) return;
          const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
          const cfg = s.bitmapRetouch;
          applyRetouchDab(
            imgData.data,
            workCanvas.width,
            workCanvas.height,
            pxPt.x,
            pxPt.y,
            pxPt.x,
            pxPt.y,
            cfg.mode,
            { radius: cfg.size / 2, hardness: cfg.hardness, strength: cfg.strength, selectionMask: s.bitmapSelection }
          );
          wctx.putImageData(imgData, 0, 0);
          setLiveBitmapLayerOverride({
            notebookId: nb.id,
            pageId: page.id,
            layerId: layer.id,
            canvas: workCanvas
          });
          dragRef.current = {
            kind: "bitmapRetouch",
            notebookId: nb.id,
            pageId: page.id,
            layerId: layer.id,
            canvas: workCanvas,
            ctx: wctx,
            imgData,
            lastPx: pxPt
          };
          scheduleDraw();
        });
        return;
      }

      // Brush (B) or Eraser (E) — also activated automatically by Surface Pen inverted eraser end!
      const isErase = s.activeBitmapTool === "bitmap-eraser" || isPenEraser;
      const isMaskEdit = s.editingBitmapMaskLayerId === layer.id && layer.maskDataUrl !== undefined;
      const loader = isMaskEdit ? loadLayerMaskToCanvas(nb, layer) : loadLayerToCanvas(nb, layer);
      void loader.then((workCanvas) => {
        const wctx = workCanvas.getContext("2d");
        if (!wctx) return;
        const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
        const toolCfg = isErase ? s.bitmapEraser : s.bitmapBrush;
        const radius = toolCfg.size / 2;
        const effectiveErase = isMaskEdit ? false : isErase;
        const rgba: [number, number, number, number] = isMaskEdit
          ? isErase
            ? [0, 0, 0, Math.round(toolCfg.opacity * 255)]
            : (() => {
                const c = hexToRgbaBytes(activeColorHex, toolCfg.opacity);
                const lum = Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
                return [lum, lum, lum, c[3]];
              })()
          : isErase
            ? [0, 0, 0, Math.round(toolCfg.opacity * 255)]
            : hexToRgbaBytes(activeColorHex, toolCfg.opacity);
        paintStrokeSegmentWithSymmetry(
          imgData.data,
          workCanvas.width,
          workCanvas.height,
          pxPt.x,
          pxPt.y,
          pxPt.x,
          pxPt.y,
          {
            radius,
            rgba,
            hardness: toolCfg.hardness,
            erase: effectiveErase,
            presetId: toolCfg.presetId,
            angleDeg: toolCfg.angle,
            pressure0: pointerPressure,
            pressure1: pointerPressure,
            isPen: device === "pen",
            pressureSize: toolCfg.pressureSize,
            pressureOpacity: toolCfg.pressureOpacity,
            pressureCurve: toolCfg.pressureCurve,
            minSizeRatio: toolCfg.minSizeRatio,
            selectionMask: s.bitmapSelection
          },
          s.bitmapSymmetry
        );
        wctx.putImageData(imgData, 0, 0);
        setLiveBitmapLayerOverride({
          notebookId: nb.id,
          pageId: page.id,
          layerId: layer.id,
          canvas: workCanvas,
          isMask: isMaskEdit
        });
        dragRef.current = {
          kind: "bitmapPaint",
          notebookId: nb.id,
          pageId: page.id,
          layerId: layer.id,
          canvas: workCanvas,
          ctx: wctx,
          imgData,
          lastPx: pxPt,
          lastPressure: pointerPressure,
          erase: isErase,
          isMask: isMaskEdit
        };
        scheduleDraw();
      });
      return;
    }

    const hitTol = 8 / vp.zoom;

    // 1. SELECT TOOL (V)
    if (s.activeTool === "select") {
      const selectedPaths = s.doc.paths.filter(
        (p) => p.visible && !p.locked && s.selectedPathIds.has(p.id)
      );
      const selBounds = getSelectionBounds(selectedPaths);

      if (selBounds) {
        const handle = hitTestTransformHandle(rawWorld, selBounds, vp.zoom);
        const outerCorner = !handle ? hitTestOuterCornerRotate(rawWorld, selBounds, vp.zoom) : null;
        if (handle === "rotate" || outerCorner) {
          const center = {
            x: selBounds.x + selBounds.width / 2,
            y: selBounds.y + selBounds.height / 2
          };
          setDynamicCursor("rotate");
          dragRef.current = {
            kind: "rotate",
            center,
            startAngle: Math.atan2(rawWorld.y - center.y, rawWorld.x - center.x),
            beforeDoc: s.doc,
            lastAngle: 0
          };
          return;
        }
        if (handle) {
          setDynamicCursor(cursorForHandle(handle));
          dragRef.current = {
            kind: "resize",
            handle: handle as Exclude<TransformHandleId, "rotate">,
            startBounds: selBounds,
            otherBounds: getOtherObjectBounds(s.doc.paths, s.selectedPathIds),
            beforeDoc: s.doc,
            last: null,
            lastSx: 1,
            lastSy: 1
          };
          return;
        }
      }

      s.setSelectedGuideId(null);
      const hit = hitTestPathsTopMost(rawWorld, s.doc.paths, hitTol);
      if (hit) {
        const hitGroupIds = expandSelectionToGroups(s.doc.paths, [hit.id]);
        const wasAlreadySelected = !e.shiftKey && s.selectedPathIds.has(hit.id);
        let nextSel: Set<string>;
        if (e.shiftKey) {
          nextSel = new Set(s.selectedPathIds);
          const allSelected = [...hitGroupIds].every((id) => nextSel.has(id));
          for (const id of hitGroupIds) {
            if (allSelected) nextSel.delete(id);
            else nextSel.add(id);
          }
          s.setSelectedPathIds(nextSel);
        } else if (!s.selectedPathIds.has(hit.id)) {
          nextSel = hitGroupIds;
          s.setSelectedPathIds(nextSel);
        } else {
          nextSel = expandSelectionToGroups(s.doc.paths, s.selectedPathIds);
          if (nextSel.size !== s.selectedPathIds.size) {
            s.setSelectedPathIds(nextSel);
          }
        }
        const multiUnitsCount = wasAlreadySelected ? buildAlignUnits(s.doc.paths, nextSel).length : 0;
        s.setSelectedAnchor(null);
        const movingPaths = s.doc.paths.filter((p) => p.visible && !p.locked && nextSel.has(p.id));
        dragRef.current = {
          kind: "move",
          startWorld: rawWorld,
          lastRawWorld: rawWorld,
          beforeDoc: s.doc,
          movingIds: nextSel,
          startBounds: getSelectionBounds(movingPaths),
          otherBounds: getOtherObjectBounds(s.doc.paths, nextSel),
          clones: null,
          wasDuplicate: false,
          lastDx: 0,
          lastDy: 0,
          clickedAlreadySelectedId: wasAlreadySelected ? hit.id : null,
          wasMultiSelection: multiUnitsCount >= 2
        };
      } else {
        if (!e.shiftKey) {
          s.setSelectedPathIds(new Set());
        }
        s.setSelectedAnchor(null);
        dragRef.current = {
          kind: "marquee",
          startWorld: rawWorld,
          currentWorld: rawWorld,
          additive: e.shiftKey
        };
        overlayRef.current.marquee = { x: rawWorld.x, y: rawWorld.y, width: 0, height: 0 };
        scheduleDraw();
      }
      return;
    }

    // 2. DIRECT SELECT TOOL (A)
    if (s.activeTool === "directSelect") {
      handleDirectSelectDown(rawWorld, screen, e.shiftKey || modsRef.current.shift, vp.zoom, e.pointerType);
      return;
    }

    // 2b. ANCHOR POINT TOOL (Shift+C)
    if (s.activeTool === "anchorPoint") {
      handleAnchorPointDown(rawWorld, screen, vp.zoom, false, e.pointerType);
      return;
    }

    // 3. PEN TOOL (P)
    if (s.activeTool === "pen") {
      if ((e.altKey || modsRef.current.alt) && !penStateRef.current) {
        if (handleAnchorPointDown(rawWorld, screen, vp.zoom, true, e.pointerType)) return;
      }
      if (!penStateRef.current && !(e.altKey || modsRef.current.alt)) {
        const hoverAction = detectPenHover(rawWorld, s.doc.paths, vp.zoom);
        if (hoverAction?.kind === "delete") {
          const beforeDoc = s.doc;
          const afterDoc = removeAnchorById(beforeDoc, hoverAction.pathId, hoverAction.anchorId);
          if (afterDoc !== beforeDoc) {
            s.previewDoc(() => afterDoc);
            s.pushSnapshot(beforeDoc, afterDoc);
          }
          penHoverRef.current = null;
          scheduleDraw();
          return;
        }
        if (hoverAction?.kind === "add") {
          const beforeDoc = s.doc;
          const res = insertAnchorOnSegment(
            beforeDoc,
            hoverAction.pathId,
            hoverAction.segIndex,
            hoverAction.t
          );
          if (res) {
            s.previewDoc(() => res.doc);
            s.pushSnapshot(beforeDoc, res.doc);
            s.setSelectedPathIds(new Set([hoverAction.pathId]));
            s.setSelectedAnchor({ pathId: hoverAction.pathId, anchorId: res.newAnchorId });
          }
          penHoverRef.current = null;
          scheduleDraw();
          return;
        }
      }
      const current = penStateRef.current;
      if (current && current.anchors.length >= 2) {
        const first = current.anchors[0];
        if (dist(rawWorld, first) <= 10 / vp.zoom) {
          finishPenPath(true);
          return;
        }
      }

      const penPt = snapCreationPoint(rawWorld, vp);
      const newAnchor: AnchorPoint = {
        id: uid("pt"),
        x: penPt.x,
        y: penPt.y,
        inHandle: null,
        outHandle: null,
        mode: "corner"
      };

      const nextAnchors = current ? [...current.anchors, newAnchor] : [newAnchor];
      penStateRef.current = {
        anchors: nextAnchors,
        cursor: penPt,
        draggingHandle: null,
        snapClose: false
      };
      penHoverRef.current = null;
      dragRef.current = { kind: "penDrag", anchorIndex: nextAnchors.length - 1, lastRawWorld: rawWorld };
      scheduleDraw();
      return;
    }

    if (s.editingTextId) {
      finishInlineTextEdit();
    }

    // 4a. TYPE TOOL (T) — Inline direct-on-canvas editing + Auto-Hover Type on Path
    if (s.activeTool === "type") {
      const hit = hitTestPathsTopMost(rawWorld, s.doc.paths, 9 / vp.zoom);
      if (hit && hit.kind === "text") {
        const len = hit.text?.content.length ?? 0;
        s.setSelectedPathIds(new Set([hit.id]));
        inlineEditRef.current = {
          pathId: hit.id,
          isNew: false,
          selStart: len,
          selEnd: len,
          caretVisible: true
        };
        s.setEditingTextId(hit.id);
        focusInlineCatcherNow(hit.text?.content ?? "", len, len);
        return;
      }

      if (hit && hit.kind !== "text") {
        const created = createTextOnPath(hit, s.defaultStyle, {
          fontFamily: s.defaultTextData.fontFamily,
          fontSize: s.defaultTextData.fontSize,
          fontWeight: s.defaultTextData.fontWeight,
          fontStyle: s.defaultTextData.fontStyle,
          tracking: s.defaultTextData.tracking,
          kerning: s.defaultTextData.kerning
        });
        typeHoverPathIdRef.current = null;
        canvasRef.current?.classList.remove("cursor-type-on-path");
        s.addPath(created, true);
        inlineEditRef.current = {
          pathId: created.id,
          isNew: true,
          selStart: 0,
          selEnd: created.text?.content.length ?? 0,
          caretVisible: true
        };
        s.setEditingTextId(created.id);
        s.setStatusMessage("Type on Path — start typing to replace Lorem ipsum, Esc when done");
        focusInlineCatcherNow(created.text?.content ?? "", 0, created.text?.content.length ?? 0);
        return;
      }

      const created = createTextPath(world.x, world.y, s.defaultStyle, {
        fontFamily: s.defaultTextData.fontFamily,
        fontSize: s.defaultTextData.fontSize,
        fontWeight: s.defaultTextData.fontWeight,
        fontStyle: s.defaultTextData.fontStyle,
        tracking: s.defaultTextData.tracking,
        kerning: s.defaultTextData.kerning
      });
      s.addPath(created, true);
      inlineEditRef.current = {
        pathId: created.id,
        isNew: true,
        selStart: 0,
        selEnd: created.text?.content.length ?? 0,
        caretVisible: true
      };
      s.setEditingTextId(created.id);
      s.setStatusMessage("Type directly on canvas — start typing to replace Lorem ipsum, Esc when done");
      focusInlineCatcherNow(created.text?.content ?? "", 0, created.text?.content.length ?? 0);
      return;
    }

    // 4b. EYEDROPPER TOOL (I)
    if (s.activeTool === "eyedropper") {
      if (!e.shiftKey) {
        // Normal click: copy complete appearance (fill/gradient, stroke, strokeWidth, cap, join, opacity)
        const hit = hitTestPathsTopMost(rawWorld, s.doc.paths, 6 / vp.zoom, true);
        if (hit) {
          s.sampleAppearanceFromPath(hit);
          return;
        }
      }
      // Shift+click (or click on empty canvas): sample single pixel color into active Fill / Stroke / Mesh slot
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          const { dpr } = sizeRef.current;
          const px = Math.max(0, Math.min(canvas.width - 1, Math.round(screen.x * dpr)));
          const py = Math.max(0, Math.min(canvas.height - 1, Math.round(screen.y * dpr)));
          const data = ctx.getImageData(px, py, 1, 1).data;
          const hex = rgbToHex(data[0], data[1], data[2]);
          s.applySwatchColor(hex);
          s.setStatusMessage(`Eyedropper sampled color ${hex.toUpperCase()}`);
        }
      }
      return;
    }

    // 4c. GRADIENT MESH TOOL (U)
    if (s.activeTool === "mesh") {
      const nodeTol = 11 / vp.zoom;
      // 1. Check existing mesh nodes first (top-most path first)
      for (let i = s.doc.paths.length - 1; i >= 0; i--) {
        const p = s.doc.paths[i];
        if (!p.visible || p.locked || !p.mesh) continue;
        const hitNode = hitTestMeshNode(rawWorld, p, nodeTol);
        if (hitNode) {
          s.setSelectedPathIds(new Set([p.id]));
          if (e.shiftKey) {
            s.setSelectedMeshNodes((prev) => {
              const exists = prev.some((r) => r.pathId === p.id && r.nodeId === hitNode.id);
              return exists
                ? prev.filter((r) => !(r.pathId === p.id && r.nodeId === hitNode.id))
                : [...prev, { pathId: p.id, nodeId: hitNode.id }];
            });
          } else {
            s.setSelectedMeshNodes([{ pathId: p.id, nodeId: hitNode.id }]);
          }
          dragRef.current = {
            kind: "meshNode",
            pathId: p.id,
            nodeId: hitNode.id,
            beforeDoc: s.doc
          };
          return;
        }
      }

      // 2. Otherwise check if clicking a closed non-text path
      const hit = hitTestPathsTopMost(rawWorld, s.doc.paths, 8 / vp.zoom);
      if (hit && hit.closed && hit.kind !== "text") {
        s.setSelectedPathIds(new Set([hit.id]));
        if (!hit.mesh) {
          const mesh = createGradientMesh(hit, 3, 3, rawWorld, "#c084fc");
          s.commitDoc((prev) => ({
            ...prev,
            paths: prev.paths.map((p) => (p.id === hit.id ? { ...p, mesh } : p))
          }));
          // Select the node closest to the click so user can immediately recolor it
          let nearest = mesh.nodes[0];
          let bestD = Infinity;
          for (const n of mesh.nodes) {
            const d = dist(rawWorld, n);
            if (d < bestD) {
              bestD = d;
              nearest = n;
            }
          }
          if (nearest) s.setSelectedMeshNodes([{ pathId: hit.id, nodeId: nearest.id }]);
          s.setStatusMessage("Created 3 × 3 Gradient Mesh — click any node and pick a color or drag to warp");
        } else {
          // Insert a row & column split at clicked interior point
          const nextMesh = insertMeshSplitAtPoint(hit.mesh, rawWorld);
          s.commitDoc((prev) => ({
            ...prev,
            paths: prev.paths.map((p) => (p.id === hit.id ? { ...p, mesh: nextMesh } : p))
          }));
          s.setStatusMessage(`Subdivided Gradient Mesh to ${nextMesh.rows} × ${nextMesh.cols}`);
        }
      }
      return;
    }

    // 4c-1b. GRADIENT TOOL (G) — spans single path, groups, and multi-selections
    if (s.activeTool === "gradient") {
      let targets = s.doc.paths.filter(
        (p) => p.visible && !p.locked && p.kind !== "text" && p.anchors.length >= 2 && s.selectedPathIds.has(p.id)
      );
      if (targets.length === 0) {
        const hit = hitTestPathsTopMost(
          rawWorld,
          s.doc.paths.filter((p) => p.visible && !p.locked && p.kind !== "text"),
          8 / vp.zoom
        );
        if (hit) {
          const groupIds = expandSelectionToGroups(s.doc.paths, [hit.id]);
          s.setSelectedPathIds(groupIds);
          targets = s.doc.paths.filter(
            (p) => p.visible && !p.locked && p.kind !== "text" && p.anchors.length >= 2 && groupIds.has(p.id)
          );
        }
      }
      if (targets.length === 0) return;

      const targetIds = new Set(targets.map((p) => p.id));
      const target = targets.find((p) => p.fillGradient) ?? targets[0];
      const bounds = getPathBounds(target);
      const beforeDoc = s.doc;

      // Existing gradient: hit-test stop pins, direction endpoints, then the bar itself.
      const existingBar = getSelectionGradientBar(s.doc.paths, targetIds);
      if (existingBar) {
        const g = existingBar.gradient;
        const pts = { start: existingBar.start, end: existingBar.end };
        const sScr = worldToScreen(pts.start, vp);
        const eScr = worldToScreen(pts.end, vp);
        const sorted = sortGradientStops(g.stops);

        // 1. Color stop pins (offset perpendicular to the bar)
        let hitStop: string | null = null;
        let hitStopDist = Infinity;
        for (const st of sorted) {
          const pin = gradientStopPinScreen(sScr, eScr, st.offset);
          const d = dist(screen, pin);
          if (d <= 11 && d < hitStopDist) {
            hitStopDist = d;
            hitStop = st.id;
          }
        }
        if (hitStop) {
          s.selectGradientStop(hitStop, true);
          dragRef.current = {
            kind: "gradientStop",
            pathId: existingBar.primary.id,
            targetIds,
            stopId: hitStop,
            bounds: getPathBounds(existingBar.primary),
            beforeDoc,
            inserted: false,
            dragged: false,
            removing: false,
            startScreen: screen
          };
          scheduleDraw();
          return;
        }

        // 2. Start / End direction handles (diamonds on the bar)
        const dStart = dist(screen, sScr);
        const dEnd = dist(screen, eScr);
        if (Math.min(dStart, dEnd) <= 11) {
          const mode: "start" | "end" = dStart <= dEnd ? "start" : "end";
          dragRef.current = {
            kind: "gradient",
            pathId: existingBar.primary.id,
            targetIds,
            mode,
            bounds: getPathBounds(existingBar.primary),
            startWorld: mode === "start" ? rawWorld : pts.start,
            endWorld: mode === "end" ? rawWorld : pts.end,
            beforeDoc
          };
          scheduleDraw();
          return;
        }

        // 3. Click on the bar line -> insert a new interpolated stop across all targets
        const proj = projectOntoGradientBar(screen, sScr, eScr);
        if (proj.distToSegment <= 10 && proj.along >= -0.02 && proj.along <= 1.02) {
          const { gradient, stop } = insertGradientStopAt(g, proj.t);
          liveDocRef.current = {
            ...beforeDoc,
            paths: beforeDoc.paths.map((p) => {
              if (!targetIds.has(p.id) || p.locked || p.kind === "text" || !p.fillGradient) return p;
              return {
                ...p,
                fillGradient: {
                  ...p.fillGradient,
                  stops: gradient.stops.map((st) => ({ ...st }))
                }
              };
            })
          };
          s.selectGradientStop(stop.id, true);
          s.setStatusMessage(
            "Added gradient color stop at " + Math.round(stop.offset * 100) + "% — pick a color from Swatches or the Gradient panel"
          );
          dragRef.current = {
            kind: "gradientStop",
            pathId: existingBar.primary.id,
            targetIds,
            stopId: stop.id,
            bounds: getPathBounds(existingBar.primary),
            beforeDoc,
            inserted: true,
            dragged: false,
            removing: false,
            startScreen: screen
          };
          gradientHoverRef.current = null;
          scheduleDraw();
          return;
        }
      }

      const baseGrad = target.fillGradient ?? createDefaultGradient(target.style.fill, "linear");
      const pts = gradientPointsToWorld(baseGrad, bounds);

      let mode: "start" | "end" | "new" = "new";
      let startWorld = rawWorld;
      let endWorld = rawWorld;

      if (target.fillGradient && dist(rawWorld, pts.start) <= 12 / vp.zoom) {
        mode = "start";
        startWorld = rawWorld;
        endWorld = pts.end;
      } else if (target.fillGradient && dist(rawWorld, pts.end) <= 12 / vp.zoom) {
        mode = "end";
        startWorld = pts.start;
        endWorld = rawWorld;
      } else {
        mode = "new";
        startWorld = rawWorld;
        endWorld = { x: rawWorld.x + 1, y: rawWorld.y };
      }

      liveDocRef.current = {
        ...beforeDoc,
        paths: applyWorldGradientToPaths(beforeDoc.paths, targetIds, baseGrad, startWorld, endWorld)
      };
      dragRef.current = {
        kind: "gradient",
        pathId: target.id,
        targetIds,
        mode,
        bounds,
        startWorld,
        endWorld,
        beforeDoc
      };
      scheduleDraw();
      return;
    }

    // 4c-2. ARTBOARD ADJUSTMENT TOOL (Shift+O)
    if (s.activeTool === "artboard") {
      const abRect: Rect = { x: 0, y: 0, width: s.doc.artboard.width, height: s.doc.artboard.height };
      const handlePts: { id: ResizeHandleId; pt: Vec2 }[] = [
        { id: "nw", pt: { x: abRect.x, y: abRect.y } },
        { id: "n", pt: { x: abRect.x + abRect.width / 2, y: abRect.y } },
        { id: "ne", pt: { x: abRect.x + abRect.width, y: abRect.y } },
        { id: "e", pt: { x: abRect.x + abRect.width, y: abRect.y + abRect.height / 2 } },
        { id: "se", pt: { x: abRect.x + abRect.width, y: abRect.y + abRect.height } },
        { id: "s", pt: { x: abRect.x + abRect.width / 2, y: abRect.y + abRect.height } },
        { id: "sw", pt: { x: abRect.x, y: abRect.y + abRect.height } },
        { id: "w", pt: { x: abRect.x, y: abRect.y + abRect.height / 2 } }
      ];
      const tol = 11 / vp.zoom;
      const hitHandle = handlePts.find((h) => dist(rawWorld, h.pt) <= tol);
      if (hitHandle) {
        setDynamicCursor(cursorForHandle(hitHandle.id));
        dragRef.current = {
          kind: "artboardResize",
          handle: hitHandle.id,
          startRect: abRect,
          currentRect: abRect
        };
        artboardDraftRectRef.current = abRect;
        scheduleDraw();
        return;
      }
      const abPt = snapCreationPoint(rawWorld, vp);
      const startRect: Rect = { x: abPt.x, y: abPt.y, width: 0, height: 0 };
      dragRef.current = {
        kind: "artboardDraw",
        startWorld: abPt,
        currentRect: startRect,
        dragged: false
      };
      artboardDraftRectRef.current = startRect;
      scheduleDraw();
      return;
    }

    // 4d. SHAPE BUILDER TOOL (Shift+M)
    if (s.activeTool === "shapeBuilder") {
      const { targetPathIds, regions } = getShapeBuilderData();
      const hitRegion = hitTestShapeBuilderRegion(rawWorld, regions);
      if (!hitRegion) return;
      const touched = new Set<string>([hitRegion.id]);
      const eraseMode = e.altKey;
      dragRef.current = {
        kind: "shapeBuilder",
        targetPathIds,
        regions,
        touchedIds: touched,
        eraseMode,
        trail: [rawWorld]
      };
      shapeBuilderOverlayRef.current = {
        regions,
        hoveredRegionId: hitRegion.id,
        touchedRegionIds: touched,
        eraseMode,
        trail: [rawWorld]
      };
      scheduleDraw();
      return;
    }

    // 4. PENCIL TOOL (N)
    if (s.activeTool === "pencil") {
      dragRef.current = { kind: "pencil", points: [rawWorld] };
      overlayRef.current.pencilPoints = [rawWorld];
      scheduleDraw();
      return;
    }

    // 5. SHAPE TOOLS (M, L, \)
    if (s.activeTool === "rect" || s.activeTool === "ellipse" || s.activeTool === "line") {
      const snappedStart = snapCreationPoint(rawWorld, vp);
      const drag: DragSession = {
        kind: "shape",
        tool: s.activeTool,
        startWorld: snappedStart,
        currentWorld: snappedStart
      };
      dragRef.current = drag;
      applyShape(drag);
    }
  };

  // ------------------------------------------------------------ pointer move
  const processMove = (
    clientX: number,
    clientY: number,
    pointerType: string,
    pointerId: number,
    mods: Modifiers,
    coalesced: PointerEvent[] | null,
    pressure = 1
  ) => {
    const s = storeRef.current;
    modsRef.current = mods;
    const screen = toLocal(clientX, clientY);
    const vp = currentViewport();
    const rawWorld = screenToWorld(screen, vp);
    const world = maybeSnap(rawWorld);
    liveChannel.publishCursor(rawWorld);

    // Handle active two-finger pinch/pan
    if (pointerType === "touch" && touchPointsRef.current.has(pointerId)) {
      touchPointsRef.current.set(pointerId, screen);
      registerTouchMove(touchTapRef.current, pointerId, screen, touchPointsRef.current);
      if (touchPointsRef.current.size === 2 && pinchRef.current) {
        const pts = Array.from(touchPointsRef.current.values());
        const curDist = Math.max(10, dist(pts[0], pts[1]));
        const curCenter = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const scaleRatio = curDist / pinchRef.current.startDist;
        const nextZoom = clamp(pinchRef.current.startZoom * scaleRatio, 0.002, 16);
        const worldAtStartCenter = screenToWorld(pinchRef.current.startCenter, {
          panX: pinchRef.current.startPan.x,
          panY: pinchRef.current.startPan.y,
          zoom: pinchRef.current.startZoom
        });
        setLiveViewport({
          zoom: nextZoom,
          panX: curCenter.x - worldAtStartCenter.x * nextZoom,
          panY: curCenter.y - worldAtStartCenter.y * nextZoom
        });
        return;
      }
    }

    // Move / Manipulate hover cursors over transform handles
    if (
      s.studioMode === "bitmap" &&
      s.activeBitmapTool === "bitmap-move" &&
      !spaceRef.current &&
      !dragRef.current
    ) {
      const h = hitBitmapManipulateHandle(s, screen, vp);
      if (h === "rotate") setDynamicCursor("rotate");
      else if (h === "nw" || h === "se") setDynamicCursor("nwse");
      else if (h === "ne" || h === "sw") setDynamicCursor("nesw");
      else if (h === "n" || h === "s") setDynamicCursor("ns");
      else if (h === "e" || h === "w") setDynamicCursor("ew");
    }

    // Live Bitmap custom cursor & Eyedropper loupe sampling
    if (s.studioMode === "bitmap" && !spaceRef.current) {
      let sampledHex = bitmapCursor.sampledHex;
      let sampledAlpha = 0;
      const isLoupe =
        s.activeBitmapTool === "bitmap-eyedropper" ||
        (mods.alt && (s.activeBitmapTool === "bitmap-brush" || s.activeBitmapTool === "bitmap-fill"));
      if (isLoupe && s.activeBitmapNotebook) {
        const sampled = sampleUnifiedColorAtPoint(s.doc, rawWorld, {
          activeNotebookOnly: s.bitmapEyedropperScope === "notebook" || mods.shift,
          activeNotebookId: s.activeBitmapNotebook.id
        });
        if (sampled) {
          sampledHex = sampled.hex;
          sampledAlpha = sampled.alpha;
        }
      }
      setBitmapCursor({ x: screen.x, y: screen.y, visible: true, sampledHex, sampledAlpha });
    }

    // Pen hover preview when not dragging a handle
    if (s.activeTool === "pen" && !dragRef.current && penStateRef.current) {
      const prev = penStateRef.current;
      const first = prev.anchors[0];
      const snapClose = prev.anchors.length >= 2 && dist(rawWorld, first) <= 10 / vp.zoom;
      penStateRef.current = { ...prev, cursor: world, snapClose };
      scheduleDraw();
      return;
    }

    const drag = dragRef.current;
    if (!drag) {
      const tool = s.activeTool;

      // Dynamic directional resize & outer-corner rotation hover cursors (ref-only, 0 React re-renders)
      if (spaceRef.current || tool === "hand") {
        setDynamicCursor(null);
      } else if (tool === "select") {
        const selectedPaths = s.doc.paths.filter(
          (p) => p.visible && !p.locked && s.selectedPathIds.has(p.id)
        );
        const selBounds = getSelectionBounds(selectedPaths);
        if (selBounds) {
          const handle = hitTestTransformHandle(rawWorld, selBounds, vp.zoom);
          if (handle) {
            setDynamicCursor(cursorForHandle(handle));
          } else if (hitTestOuterCornerRotate(rawWorld, selBounds, vp.zoom)) {
            setDynamicCursor("rotate");
          } else {
            setDynamicCursor(null);
          }
        } else {
          setDynamicCursor(null);
        }
      } else if (tool === "artboard") {
        const abRect: Rect = { x: 0, y: 0, width: s.doc.artboard.width, height: s.doc.artboard.height };
        const abHandles: { id: ResizeHandleId; pt: Vec2 }[] = [
          { id: "nw", pt: { x: abRect.x, y: abRect.y } },
          { id: "n", pt: { x: abRect.x + abRect.width / 2, y: abRect.y } },
          { id: "ne", pt: { x: abRect.x + abRect.width, y: abRect.y } },
          { id: "e", pt: { x: abRect.x + abRect.width, y: abRect.y + abRect.height / 2 } },
          { id: "se", pt: { x: abRect.x + abRect.width, y: abRect.y + abRect.height } },
          { id: "s", pt: { x: abRect.x + abRect.width / 2, y: abRect.y + abRect.height } },
          { id: "sw", pt: { x: abRect.x, y: abRect.y + abRect.height } },
          { id: "w", pt: { x: abRect.x, y: abRect.y + abRect.height / 2 } }
        ];
        const tol = 11 / vp.zoom;
        const hitAb = abHandles.find((h) => dist(rawWorld, h.pt) <= tol);
        setDynamicCursor(hitAb ? cursorForHandle(hitAb.id) : null);
      } else {
        setDynamicCursor(null);
      }

      // Gradient Tool (G) hover feedback: grab over stop pins / direction handles,
      // "+" preview where clicking the bar adds a new color stop.
      {
        let nextHover: typeof gradientHoverRef.current = null;
        let nextCursor: string | null = null;
        if (tool === "gradient" && !spaceRef.current) {
          const gt = s.doc.paths.find(
            (p) =>
              p.visible && !p.locked && p.kind !== "text" && p.anchors.length >= 2 &&
              s.selectedPathIds.has(p.id) && p.fillGradient && p.fillGradient.stops.length >= 2
          );
          if (gt && gt.fillGradient) {
            const pts = gradientPointsToWorld(gt.fillGradient, getPathBounds(gt));
            const sScr = worldToScreen(pts.start, vp);
            const eScr = worldToScreen(pts.end, vp);
            const onStop = sortGradientStops(gt.fillGradient.stops).some(
              (st) => dist(screen, gradientStopPinScreen(sScr, eScr, st.offset)) <= 11
            );
            if (onStop) {
              nextHover = { kind: "stop" };
              nextCursor = "grab";
            } else if (Math.min(dist(screen, sScr), dist(screen, eScr)) <= 11) {
              nextHover = { kind: "endpoint" };
              nextCursor = "move";
            } else {
              const proj = projectOntoGradientBar(screen, sScr, eScr);
              if (proj.distToSegment <= 10 && proj.along >= -0.02 && proj.along <= 1.02) {
                const t = proj.t;
                nextHover = {
                  kind: "add",
                  point: { x: sScr.x + (eScr.x - sScr.x) * t, y: sScr.y + (eScr.y - sScr.y) * t }
                };
                nextCursor = "copy";
              }
            }
          }
        }
        const canvasEl = canvasRef.current;
        if (canvasEl && gradientCursorRef.current !== nextCursor) {
          gradientCursorRef.current = nextCursor;
          canvasEl.style.cursor = nextCursor ?? "";
        }
        const prevHover = gradientHoverRef.current;
        const changed =
          (prevHover?.kind ?? null) !== (nextHover?.kind ?? null) ||
          (prevHover?.kind === "add" &&
            nextHover?.kind === "add" &&
            (Math.abs(prevHover.point.x - nextHover.point.x) > 0.5 ||
              Math.abs(prevHover.point.y - nextHover.point.y) > 0.5));
        if (changed) {
          gradientHoverRef.current = nextHover;
          scheduleDraw();
        }
      }

      // Hover highlight for anchors (reveals their Bezier handles) — ref only, no React updates.
      const altPen = tool === "pen" && mods.alt && !penStateRef.current;
      if (tool === "directSelect" || tool === "anchorPoint" || altPen) {
        const hit = hitTestDirectSelect(
          rawWorld,
          s.doc.paths,
          s.selectedPathIds,
          (ANCHOR_HIT_PX + 3) / vp.zoom,
          { handleAnchorKeys: new Set(), handleTolerance: 0 }
        );
        const next = hit && hit.kind === "anchor" ? { pathId: hit.pathId, anchorId: hit.anchorId } : null;
        const prev = hoverAnchorRef.current;
        if ((prev?.pathId ?? null) !== (next?.pathId ?? null) || (prev?.anchorId ?? null) !== (next?.anchorId ?? null)) {
          hoverAnchorRef.current = next;
          scheduleDraw();
        }
      } else if (hoverAnchorRef.current) {
        hoverAnchorRef.current = null;
        scheduleDraw();
      }

      // Shape Builder live region hover preview (ref only, 0 React updates)
      if (tool === "shapeBuilder") {
        const { regions } = getShapeBuilderData();
        const hit = hitTestShapeBuilderRegion(rawWorld, regions);
        const nextId = hit?.id ?? null;
        const prev = shapeBuilderOverlayRef.current;
        if (
          !prev ||
          prev.hoveredRegionId !== nextId ||
          prev.eraseMode !== mods.alt ||
          prev.regions !== regions
        ) {
          shapeBuilderOverlayRef.current = {
            regions,
            hoveredRegionId: nextId,
            touchedRegionIds: new Set(),
            eraseMode: mods.alt,
            trail: []
          };
          scheduleDraw();
        }
        return;
      }

      // Smart Pen hover (+) on segments / (-) on anchors when not mid-drawing
      if (tool === "pen" && !penStateRef.current && !mods.alt) {
        const nextHover = detectPenHover(rawWorld, s.doc.paths, vp.zoom);
        const prevHover = penHoverRef.current;
        const changed =
          (prevHover?.kind ?? null) !== (nextHover?.kind ?? null) ||
          (prevHover?.pathId ?? null) !== (nextHover?.pathId ?? null) ||
          (prevHover && nextHover && dist(prevHover.point, nextHover.point) > 0.5 / vp.zoom);
        if (changed) {
          penHoverRef.current = nextHover;
          scheduleDraw();
        }
      } else if (penHoverRef.current) {
        penHoverRef.current = null;
        scheduleDraw();
      }

      // Auto-Hover Type on Path when Type tool hovers an existing non-text path (ref only, 0 React updates)
      if (tool === "type") {
        const nonTextPaths = s.doc.paths.filter((p) => p.kind !== "text");
        const hoverHit = hitTestPathsTopMost(rawWorld, nonTextPaths, 9 / vp.zoom);
        const nextId = hoverHit ? hoverHit.id : null;
        if (typeHoverPathIdRef.current !== nextId) {
          typeHoverPathIdRef.current = nextId;
          canvasRef.current?.classList.toggle("cursor-type-on-path", Boolean(nextId));
          scheduleDraw();
        }
      } else if (typeHoverPathIdRef.current) {
        typeHoverPathIdRef.current = null;
        canvasRef.current?.classList.remove("cursor-type-on-path");
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "guide") {
      const pos = drag.orientation === "horizontal" ? rawWorld.y : rawWorld.x;
      const removing =
        s.showRulers &&
        (drag.orientation === "horizontal" ? screen.y <= RULER_SIZE : screen.x <= RULER_SIZE);
      drag.pos = pos;
      drag.removing = removing;
      draggingGuideRef.current = { orientation: drag.orientation, pos, removing };
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapSymmetryCenter") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        const pxPt = worldToNotebookPixel(nbPath, nb, rawWorld);
        s.setBitmapSymmetry((sym) => ({
          ...sym,
          centerX: clamp(pxPt.x / nb.pixelWidth, 0, 1),
          centerY: clamp(pxPt.y / nb.pixelHeight, 0, 1)
        }));
      }
      return;
    }

    if (drag.kind === "bitmapMarquee") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        drag.currentPx = worldToNotebookPixel(nbPath, nb, rawWorld);
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "bitmapCrop") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        const px = worldToNotebookPixel(nbPath, nb, rawWorld);
        drag.currentPx = {
          x: clamp(px.x, 0, nb.pixelWidth),
          y: clamp(px.y, 0, nb.pixelHeight)
        };
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "bitmapClone") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        const pxPt = worldToNotebookPixel(nbPath, nb, rawWorld);
        const cfg = s.bitmapClone;
        const radius = cfg.size / 2;
        const step = Math.max(1, radius * 0.35);
        const distPx = Math.hypot(pxPt.x - drag.lastPx.x, pxPt.y - drag.lastPx.y);
        const steps = Math.max(1, Math.ceil(distPx / step));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const x = drag.lastPx.x + (pxPt.x - drag.lastPx.x) * t;
          const y = drag.lastPx.y + (pxPt.y - drag.lastPx.y) * t;
          const sx = drag.srcStart.x + (x - drag.dstStart.x);
          const sy = drag.srcStart.y + (y - drag.dstStart.y);
          if (drag.mode === "heal") {
            stampHealDab(
              drag.imgData.data,
              drag.srcSnapshot,
              drag.canvas.width,
              drag.canvas.height,
              x,
              y,
              sx,
              sy,
              { radius, hardness: cfg.hardness, opacity: cfg.opacity, selectionMask: s.bitmapSelection }
            );
          } else {
            stampCloneDab(
              drag.imgData.data,
              drag.srcSnapshot,
              drag.canvas.width,
              drag.canvas.height,
              x,
              y,
              sx,
              sy,
              { radius, hardness: cfg.hardness, opacity: cfg.opacity, selectionMask: s.bitmapSelection }
            );
          }
        }
        drag.ctx.putImageData(drag.imgData, 0, 0);
        drag.lastPx = pxPt;
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "bitmapRetouch") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        const pxPt = worldToNotebookPixel(nbPath, nb, rawWorld);
        const cfg = s.bitmapRetouch;
        const radius = cfg.size / 2;
        const step = Math.max(1, radius * 0.35);
        const distPx = Math.hypot(pxPt.x - drag.lastPx.x, pxPt.y - drag.lastPx.y);
        const steps = Math.max(1, Math.ceil(distPx / step));
        let prevX = drag.lastPx.x;
        let prevY = drag.lastPx.y;
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const x = drag.lastPx.x + (pxPt.x - drag.lastPx.x) * t;
          const y = drag.lastPx.y + (pxPt.y - drag.lastPx.y) * t;
          applyRetouchDab(
            drag.imgData.data,
            drag.canvas.width,
            drag.canvas.height,
            x,
            y,
            prevX,
            prevY,
            cfg.mode,
            { radius, hardness: cfg.hardness, strength: cfg.strength, selectionMask: s.bitmapSelection }
          );
          prevX = x;
          prevY = y;
        }
        drag.ctx.putImageData(drag.imgData, 0, 0);
        drag.lastPx = pxPt;
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "bitmapLasso") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        const pxPt = worldToNotebookPixel(nbPath, nb, rawWorld);
        const last = drag.points[drag.points.length - 1];
        if (!last || Math.hypot(pxPt.x - last.x, pxPt.y - last.y) >= 1.5) {
          drag.points.push(pxPt);
          scheduleDraw();
        }
      }
      return;
    }

    if (drag.kind === "bitmapPaint") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        const pxPt = worldToNotebookPixel(nbPath, nb, rawWorld);
        const toolCfg = drag.erase ? s.bitmapEraser : s.bitmapBrush;
        const radius = toolCfg.size / 2;
        const activeColorHex = s.bitmapForegroundColor || "#111827";
        const rgba: [number, number, number, number] = drag.isMask
          ? drag.erase
            ? [0, 0, 0, Math.round(toolCfg.opacity * 255)]
            : (() => {
                const c = hexToRgbaBytes(activeColorHex, toolCfg.opacity);
                const lum = Math.round(0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]);
                return [lum, lum, lum, c[3]];
              })()
          : drag.erase
            ? [0, 0, 0, Math.round(toolCfg.opacity * 255)]
            : hexToRgbaBytes(activeColorHex, toolCfg.opacity);
        paintStrokeSegmentWithSymmetry(
          drag.imgData.data,
          drag.canvas.width,
          drag.canvas.height,
          drag.lastPx.x,
          drag.lastPx.y,
          pxPt.x,
          pxPt.y,
          {
            radius,
            rgba,
            hardness: toolCfg.hardness,
            erase: drag.isMask ? false : drag.erase,
            presetId: toolCfg.presetId,
            angleDeg: toolCfg.angle,
            pressure0: drag.lastPressure,
            pressure1: pressure,
            isPen: pointerType === "pen",
            pressureSize: toolCfg.pressureSize,
            pressureOpacity: toolCfg.pressureOpacity,
            pressureCurve: toolCfg.pressureCurve,
            minSizeRatio: toolCfg.minSizeRatio,
            selectionMask: s.bitmapSelection
          },
          s.bitmapSymmetry
        );
        drag.ctx.putImageData(drag.imgData, 0, 0);
        drag.lastPx = pxPt;
        drag.lastPressure = pressure;
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "bitmapManipulate") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        const pxPt = worldToNotebookPixel(nbPath, nb, rawWorld);
        let t: BitmapAffineTransform;
        if (drag.handle === "rotate") {
          const pivot = {
            x: drag.bounds.x + drag.bounds.width / 2,
            y: drag.bounds.y + drag.bounds.height / 2
          };
          const angle = computeRotationAngle(pivot, drag.startPx, pxPt, mods.shift);
          t = { ...IDENTITY_BITMAP_TRANSFORM, rotationRad: angle, pivotX: pivot.x, pivotY: pivot.y };
        } else {
          t = computeBitmapResizeTransform(drag.bounds, drag.handle, drag.startPx, pxPt, mods.shift);
        }
        drag.transform = t;
        drag.moved = true;
        const transformed = applyAffineTransformToBitmap(drag.floatingCanvas, drag.width, drag.height, t);
        const ctx2 = drag.canvas.getContext("2d");
        if (ctx2) {
          ctx2.clearRect(0, 0, drag.width, drag.height);
          if (drag.remainingData) ctx2.drawImage(drag.baseCanvas, 0, 0);
          ctx2.drawImage(transformed, 0, 0);
        }
        manipulatePreviewRef.current = { bounds: drag.bounds, transform: t };
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "bitmapMove") {
      const nb = s.activeBitmapNotebook;
      const nbPath = s.activeBitmapNotebookPath;
      if (nb && nbPath && nb.id === drag.notebookId) {
        const pxPt = worldToNotebookPixel(nbPath, nb, rawWorld);
        const dx = Math.round(pxPt.x - drag.startPx.x);
        const dy = Math.round(pxPt.y - drag.startPx.y);
        if (dx !== drag.lastDx || dy !== drag.lastDy) {
          const shifted =
            drag.floatingData && drag.remainingData
              ? compositeFloatingPixels(drag.remainingData, drag.floatingData, drag.width, drag.height, dx, dy)
              : translateLayerRgba(drag.originalData, drag.width, drag.height, dx, dy);
          const nextImg = new ImageData(new Uint8ClampedArray(shifted), drag.width, drag.height);
          drag.ctx.putImageData(nextImg, 0, 0);
          drag.lastDx = dx;
          drag.lastDy = dy;
          scheduleDraw();
        }
      }
      return;
    }

    if (drag.kind === "pan") {
      const dx = screen.x - drag.startScreen.x;
      const dy = screen.y - drag.startScreen.y;
      const base = currentViewport();
      setLiveViewport({ ...base, panX: drag.startPan.x + dx, panY: drag.startPan.y + dy });
      return;
    }

    if (drag.kind === "move") {
      if (drag.startScreen && !drag.moved) {
        if (dist(screen, drag.startScreen) < 3) return;
        drag.moved = true;
      }
      drag.lastRawWorld = rawWorld;
      applyMove(drag, rawWorld);
      return;
    }

    if (drag.kind === "artboardResize") {
      const r = { ...drag.startRect };
      const h = drag.handle;
      let left = r.x;
      let right = r.x + r.width;
      let top = r.y;
      let bottom = r.y + r.height;
      const abPt = snapCreationPoint(rawWorld, vp);
      if (h.includes("w")) left = Math.min(right - 24, abPt.x);
      if (h.includes("e")) right = Math.max(left + 24, abPt.x);
      if (h.includes("n")) top = Math.min(bottom - 24, abPt.y);
      if (h.includes("s")) bottom = Math.max(top + 24, abPt.y);
      drag.currentRect = { x: left, y: top, width: right - left, height: bottom - top };
      artboardDraftRectRef.current = drag.currentRect;
      scheduleDraw();
      return;
    }

    if (drag.kind === "artboardDraw") {
      const abPt = snapCreationPoint(rawWorld, vp);
      let dx = abPt.x - drag.startWorld.x;
      let dy = abPt.y - drag.startWorld.y;
      if (mods.shift) {
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        dx = (dx >= 0 ? 1 : -1) * side;
        dy = (dy >= 0 ? 1 : -1) * side;
      }
      const x = dx >= 0 ? drag.startWorld.x : drag.startWorld.x + dx;
      const y = dy >= 0 ? drag.startWorld.y : drag.startWorld.y + dy;
      const w = Math.abs(dx);
      const h = Math.abs(dy);
      if (w >= 6 / vp.zoom || h >= 6 / vp.zoom) drag.dragged = true;
      drag.currentRect = { x, y, width: w, height: h };
      artboardDraftRectRef.current = drag.currentRect;
      scheduleDraw();
      return;
    }

    if (drag.kind === "resize") {
      drag.last = { screen, rawWorld, world };
      applyResize(drag, drag.last);
      return;
    }

    if (drag.kind === "rotate") {
      let delta = Math.atan2(rawWorld.y - drag.center.y, rawWorld.x - drag.center.x) - drag.startAngle;
      if (mods.shift) {
        const step = Math.PI / 12; // 15 degrees
        delta = Math.round(delta / step) * step;
      }
      drag.lastAngle = delta;
      const selected = s.selectedPathIds;
      liveDocRef.current = {
        ...drag.beforeDoc,
        paths: drag.beforeDoc.paths.map((p) =>
          selected.has(p.id) && !p.locked ? rotatePathAround(p, drag.center, delta) : p
        )
      };
      scheduleDraw();
      return;
    }

    if (drag.kind === "marquee") {
      drag.currentWorld = rawWorld;
      overlayRef.current.marquee = {
        x: drag.startWorld.x,
        y: drag.startWorld.y,
        width: rawWorld.x - drag.startWorld.x,
        height: rawWorld.y - drag.startWorld.y
      };
      scheduleDraw();
      return;
    }

    if (drag.kind === "directAnchors") {
      if (!drag.moved) {
        if (Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) < DRAG_THRESHOLD_PX)
          return;
        drag.moved = true;
      }
      drag.lastRawWorld = rawWorld;
      applyDirectAnchors(drag, rawWorld);
      return;
    }

    if (drag.kind === "directHandle") {
      if (!drag.moved) {
        if (Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) < DRAG_THRESHOLD_PX)
          return;
        drag.moved = true;
      }
      drag.lastWorld = rawWorld;
      applyHandleDrag(drag);
      return;
    }

    if (drag.kind === "anchorMarquee") {
      if (!drag.dragged) {
        if (Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) < DRAG_THRESHOLD_PX)
          return;
        drag.dragged = true;
      }
      drag.currentWorld = rawWorld;
      const box: Rect = {
        x: drag.startWorld.x,
        y: drag.startWorld.y,
        width: rawWorld.x - drag.startWorld.x,
        height: rawWorld.y - drag.startWorld.y
      };
      overlayRef.current.marquee = box;
      const inside = anchorsInMarquee(box, s.doc.paths);
      overlayRef.current.marqueeAnchors = drag.additive ? unionAnchors(drag.base, inside) : inside;
      scheduleDraw();
      return;
    }

    if (drag.kind === "apAnchor") {
      if (!drag.dragged) {
        if (Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) < DRAG_THRESHOLD_PX)
          return;
        drag.dragged = true;
      }
      liveDocRef.current = pullSymmetricHandles(drag.beforeDoc, drag.pathId, drag.anchorId, rawWorld);
      scheduleDraw();
      return;
    }

    if (drag.kind === "apSegment") {
      if (!drag.dragged) {
        if (Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) < DRAG_THRESHOLD_PX)
          return;
        const begun = beginSegmentBend(drag.beforeDoc, drag.hit);
        if (!begun) return;
        drag.state = begun.state;
        drag.dragged = true;
      }
      if (drag.state) {
        liveDocRef.current = bendSegment(drag.state, rawWorld);
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "cornerWidget") {
      const raw = cornerRadiusFromDrag(drag.corner, drag.startWorld, rawWorld);
      // Use the dragged corner's own clamp for the shared radius readout.
      const r = clampCornerRadius(drag.corner, raw);
      const targets = drag.targets.map((c) => ({
        pathId: c.pathId,
        anchorId: c.anchorId,
        radius: r <= 0 ? 0 : Math.min(r, c.maxR)
      }));
      const result = applyCornerRadii(drag.beforeDoc, targets);
      drag.radius = r;
      drag.newAnchors = result.newAnchors;
      liveDocRef.current = result.doc === drag.beforeDoc && r <= 0 ? null : result.doc;
      if (r <= 0) liveDocRef.current = null;
      overlayRef.current.cornerLabel = {
        screen: { x: screen.x + 16, y: screen.y + 18 },
        text: "R: " + formatUnit(r, s.doc.artboard.unit)
      };
      scheduleDraw();
      return;
    }

    if (drag.kind === "penDrag") {
      overlayRef.current.smartGuides = null;
      const prev = penStateRef.current;
      if (!prev) return;
      const anchors = prev.anchors.slice();
      const a = anchors[drag.anchorIndex];
      if (!a) return;

      if (penSpaceRef.current) {
        const mdx = rawWorld.x - drag.lastRawWorld.x;
        const mdy = rawWorld.y - drag.lastRawWorld.y;
        anchors[drag.anchorIndex] = {
          ...a,
          x: a.x + mdx,
          y: a.y + mdy,
          inHandle: a.inHandle ? { x: a.inHandle.x + mdx, y: a.inHandle.y + mdy } : null,
          outHandle: a.outHandle ? { x: a.outHandle.x + mdx, y: a.outHandle.y + mdy } : null
        };
        drag.lastRawWorld = rawWorld;
        penStateRef.current = {
          ...prev,
          anchors,
          cursor: { x: a.x + mdx, y: a.y + mdy },
          draggingHandle: anchors[drag.anchorIndex].outHandle
        };
        scheduleDraw();
        return;
      }

      drag.lastRawWorld = rawWorld;
      const dx = world.x - a.x;
      const dy = world.y - a.y;
      if (Math.hypot(dx, dy) > 3 / vp.zoom) {
        anchors[drag.anchorIndex] = {
          ...a,
          mode: "symmetric",
          outHandle: { x: a.x + dx, y: a.y + dy },
          inHandle: { x: a.x - dx, y: a.y - dy }
        };
      }
      penStateRef.current = { ...prev, anchors, cursor: world, draggingHandle: world };
      scheduleDraw();
      return;
    }

    if (drag.kind === "pencil") {
      // Use coalesced events on Surface Pen / high-rate mice for ultra-smooth strokes
      const events = coalesced && coalesced.length > 0 ? coalesced : [{ clientX, clientY }];
      const zoom = vp.zoom;
      for (const ce of events) {
        const pt = screenToWorld(toLocal(ce.clientX, ce.clientY), vp);
        const last = drag.points[drag.points.length - 1];
        if (!last || dist(last, pt) >= 1.5 / zoom) {
          drag.points.push(pt);
        }
      }
      overlayRef.current.pencilPoints = drag.points;
      scheduleDraw();
      return;
    }

    if (drag.kind === "meshNode") {
      const base = liveDocRef.current ?? drag.beforeDoc;
      liveDocRef.current = {
        ...base,
        paths: base.paths.map((p) =>
          p.id === drag.pathId && p.mesh
            ? { ...p, mesh: moveMeshNode(p.mesh, drag.nodeId, world.x, world.y) }
            : p
        )
      };
      scheduleDraw();
      return;
    }

    if (drag.kind === "shapeBuilder") {
      drag.eraseMode = mods.alt;
      drag.trail.push(rawWorld);
      const hit = hitTestShapeBuilderRegion(rawWorld, drag.regions);
      if (hit) drag.touchedIds.add(hit.id);
      shapeBuilderOverlayRef.current = {
        regions: drag.regions,
        hoveredRegionId: hit?.id ?? null,
        touchedRegionIds: drag.touchedIds,
        eraseMode: drag.eraseMode,
        trail: drag.trail
      };
      scheduleDraw();
      return;
    }

    if (drag.kind === "gradientStop") {
      if (!drag.dragged && dist(screen, drag.startScreen) < 3) return;
      drag.dragged = true;
      const base = drag.beforeDoc;
      const srcPath = base.paths.find((p) => p.id === drag.pathId);
      const srcGrad =
        (liveDocRef.current ?? base).paths.find((p) => p.id === drag.pathId)?.fillGradient ??
        srcPath?.fillGradient ??
        null;
      if (!srcGrad) return;
      const pts = gradientPointsToWorld(srcGrad, drag.bounds);
      const sScr = worldToScreen(pts.start, vp);
      const eScr = worldToScreen(pts.end, vp);
      const proj = projectOntoGradientBar(screen, sScr, eScr);
      const stopCount = srcGrad.stops.length;
      drag.removing = stopCount > 2 && proj.perp > 38;
      // Move relative to the gradient as it was at gesture start (plus the inserted stop).
      const gestureGrad =
        (liveDocRef.current ?? base).paths.find((p) => p.id === drag.pathId)?.fillGradient ?? srcGrad;
      const moved = moveGradientStop(
        { ...gestureGrad, stops: gestureGrad.stops },
        drag.stopId,
        proj.t
      );
      const nextStops = moved.stops.map((st) => {
        const cur = gestureGrad.stops.find((c) => c.id === st.id);
        return cur ? { ...st, color: cur.color, opacity: cur.opacity } : st;
      });
      liveDocRef.current = {
        ...(liveDocRef.current ?? base),
        paths: (liveDocRef.current ?? base).paths.map((p) =>
          drag.targetIds.has(p.id) && p.fillGradient
            ? { ...p, fillGradient: { ...p.fillGradient, stops: nextStops.map((st) => ({ ...st })) } }
            : p
        )
      };
      scheduleDraw();
      return;
    }

    if (drag.kind === "gradient") {
      if (drag.mode === "start") {
        drag.startWorld = rawWorld;
      } else {
        drag.endWorld = rawWorld;
      }
      const base = liveDocRef.current ?? drag.beforeDoc;
      const primary = base.paths.find((p) => p.id === drag.pathId);
      const baseGrad = primary?.fillGradient ?? createDefaultGradient(primary?.style.fill, "linear");
      liveDocRef.current = {
        ...base,
        paths: applyWorldGradientToPaths(base.paths, drag.targetIds, baseGrad, drag.startWorld, drag.endWorld)
      };
      scheduleDraw();
      return;
    }

    if (drag.kind === "shape") {
      drag.currentWorld = snapCreationPoint(rawWorld, vp);
      applyShape(drag);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mods = {
      shift: modsRef.current.shift || e.shiftKey,
      alt: modsRef.current.alt || e.altKey
    };
    // Pencil benefits from coalesced samples; other tools only need the latest point.
    // React may pool/reuse synthetic events, but nativeEvent stays valid during dispatch.
    let coalesced: PointerEvent[] | null = null;
    const drag = dragRef.current;
    if (drag && drag.kind === "pencil") {
      const native = e.nativeEvent as PointerEvent;
      coalesced =
        typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : null;
    }
    processMove(e.clientX, e.clientY, e.pointerType, e.pointerId, mods, coalesced, e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 1);
  };

  // -------------------------------------------------------------- pointer up
  const commitLiveDoc = (beforeDoc: DraftlineDocument) => {
    const live = liveDocRef.current;
    liveDocRef.current = null;
    if (live && live !== beforeDoc) {
      const s = storeRef.current;
      s.previewDoc(() => live);
      s.pushSnapshot(beforeDoc, live);
    }
    scheduleDraw();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = storeRef.current;
    if (inlineEditRef.current && e.button === 0) {
      reconfirmInlineCatcherFocus();
    }
    modsRef.current = {
      shift: modsRef.current.shift || e.shiftKey,
      alt: modsRef.current.alt || e.altKey
    };

    if (e.pointerType === "touch") {
      const wasPinching = pinchRef.current !== null;
      touchPointsRef.current.delete(e.pointerId);
      if (touchPointsRef.current.size < 2) {
        pinchRef.current = null;
      }
      if (touchPointsRef.current.size === 0 && touchTapRef.current) {
        const tap = touchTapRef.current;
        touchTapRef.current = null;
        const now = performance.now();
        if (tap.maxCount >= 2) {
          suppressContextMenuUntilRef.current = now + CONTEXT_MENU_SUPPRESS_MS;
        }
        const action = classifyMultiTouchTap(tap, now, s.twoFingerTapUndo);
        if (action === "undo") {
          s.undo();
          s.setStatusMessage("Undo (two-finger tap)");
          return;
        }
        if (action === "redo") {
          s.redo();
          s.setStatusMessage("Redo (three-finger tap)");
          return;
        }
      }
      if (wasPinching) {
        if (!pinchRef.current) commitLiveViewport();
        return;
      }
    }

    penEraserActiveRef.current = false;
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) {
      if (liveViewportRef.current && wheelCommitTimer.current === null) commitLiveViewport();
      return;
    }

    if (drag.kind === "bitmapPaint") {
      const dataUrl = drag.canvas.toDataURL("image/png");
      primeBitmapLayerCache(dataUrl, drag.canvas, drag.isMask ? drag.layerId + ":mask" : drag.layerId);
      setLiveBitmapLayerOverride(null);
      if (drag.isMask) {
        s.commitBitmapLayerMask(drag.notebookId, drag.layerId, dataUrl, "Painted layer mask");
      } else {
        s.commitBitmapLayerImage(
          drag.notebookId,
          drag.layerId,
          dataUrl,
          drag.erase ? "Erased raster stroke" : "Painted raster stroke"
        );
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapMarquee") {
      const rx = Math.min(drag.startPx.x, drag.currentPx.x);
      const ry = Math.min(drag.startPx.y, drag.currentPx.y);
      const rw = Math.abs(drag.currentPx.x - drag.startPx.x);
      const rh = Math.abs(drag.currentPx.y - drag.startPx.y);
      if (rw >= 2 && rh >= 2) {
        let m =
          drag.shape === "ellipse"
            ? createEllipseSelectionMask(drag.width, drag.height, { x: rx, y: ry, width: rw, height: rh })
            : createRectSelectionMask(drag.width, drag.height, { x: rx, y: ry, width: rw, height: rh });
        if (drag.feather > 0) {
          m = featherSelectionMask(m, drag.feather);
        }
        const combined = combineSelectionMasks(s.bitmapSelection, m, drag.mode);
        s.setBitmapSelection(combined.bounds ? combined : null);
        s.showBitmapHud(
          combined.bounds
            ? `Selected ${combined.bounds.width}×${combined.bounds.height} px`
            : "Selection empty"
        );
      } else if (drag.mode === "replace") {
        s.clearBitmapSelection();
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapCrop") {
      const rx = Math.round(Math.min(drag.startPx.x, drag.currentPx.x));
      const ry = Math.round(Math.min(drag.startPx.y, drag.currentPx.y));
      const rw = Math.round(Math.abs(drag.currentPx.x - drag.startPx.x));
      const rh = Math.round(Math.abs(drag.currentPx.y - drag.startPx.y));
      if (rw >= 4 && rh >= 4) {
        s.setBitmapCropRect({ x: rx, y: ry, width: rw, height: rh });
        s.showBitmapHud(`Crop ${rw}×${rh} px — Press Enter to Apply or Esc to Cancel`);
      } else {
        s.setBitmapCropRect(null);
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapClone") {
      const dataUrl = drag.canvas.toDataURL("image/png");
      primeBitmapLayerCache(dataUrl, drag.canvas, drag.layerId);
      setLiveBitmapLayerOverride(null);
      s.commitBitmapLayerImage(
        drag.notebookId,
        drag.layerId,
        dataUrl,
        drag.mode === "heal" ? "Healing brush stroke" : "Clone stamp stroke"
      );
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapRetouch") {
      const dataUrl = drag.canvas.toDataURL("image/png");
      primeBitmapLayerCache(dataUrl, drag.canvas, drag.layerId);
      setLiveBitmapLayerOverride(null);
      s.commitBitmapLayerImage(
        drag.notebookId,
        drag.layerId,
        dataUrl,
        `Retouch (${s.bitmapRetouch.mode})`
      );
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapSymmetryCenter") {
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapLasso") {
      if (drag.points.length >= 3) {
        const lassoMask = createLassoSelectionMask(drag.width, drag.height, drag.points);
        const combined = combineSelectionMasks(s.bitmapSelection, lassoMask, drag.mode);
        s.setBitmapSelection(combined.bounds ? combined : null);
        s.showBitmapHud(
          combined.bounds
            ? `Selected ${combined.bounds.width}×${combined.bounds.height} px`
            : "Selection empty"
        );
      } else if (drag.mode === "replace") {
        s.clearBitmapSelection();
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapManipulate") {
      const t = drag.transform;
      const changed =
        drag.moved &&
        (Math.abs(t.tx) > 1e-6 ||
          Math.abs(t.ty) > 1e-6 ||
          Math.abs(t.scaleX - 1) > 1e-6 ||
          Math.abs(t.scaleY - 1) > 1e-6 ||
          Math.abs(t.rotationRad) > 1e-9);
      const manipDataUrl = changed ? drag.canvas.toDataURL("image/png") : "";
      if (changed && manipDataUrl) {
        primeBitmapLayerCache(manipDataUrl, drag.canvas, drag.layerId);
      }
      setLiveBitmapLayerOverride(null);
      manipulatePreviewRef.current = null;
      if (changed) {
        s.commitBitmapLayerImage(
          drag.notebookId,
          drag.layerId,
          manipDataUrl,
          drag.handle === "rotate"
            ? `Rotated ${drag.selectionMask ? "selected pixels" : "raster layer"} ${Math.round((t.rotationRad * 180) / Math.PI)}°`
            : `Resized ${drag.selectionMask ? "selected pixels" : "raster layer"}`
        );
        if (drag.selectionMask) {
          const nextMask = transformSelectionMask(drag.selectionMask, drag.width, drag.height, t);
          s.setBitmapSelection(nextMask.bounds ? nextMask : null);
        }
        layerBoundsCacheRef.current = null;
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "bitmapMove") {
      const dataUrl = drag.canvas.toDataURL("image/png");
      if (drag.lastDx !== 0 || drag.lastDy !== 0) {
        primeBitmapLayerCache(dataUrl, drag.canvas, drag.layerId);
      }
      setLiveBitmapLayerOverride(null);
      if (drag.lastDx !== 0 || drag.lastDy !== 0) {
        s.commitBitmapLayerImage(
          drag.notebookId,
          drag.layerId,
          dataUrl,
          drag.selectionMask
            ? `Moved selected pixels (${drag.lastDx}, ${drag.lastDy} px)`
            : `Moved raster layer (${drag.lastDx}, ${drag.lastDy} px)`
        );
        if (drag.selectionMask) {
          const shiftedMask = translateSelectionMask(drag.selectionMask, drag.lastDx, drag.lastDy);
          s.setBitmapSelection(shiftedMask.bounds ? shiftedMask : null);
        }
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "guide") {
      draggingGuideRef.current = null;
      if (drag.removing) {
        if (drag.guideId) s.removeGuide(drag.guideId);
      } else if (drag.guideId) {
        s.moveGuide(drag.guideId, drag.pos, true);
      } else {
        s.addGuide(drag.orientation, drag.pos);
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "pan") {
      commitLiveViewport();
      return;
    }

    if (drag.kind === "artboardResize" || drag.kind === "artboardDraw") {
      overlayRef.current.smartGuides = null;
      artboardDraftRectRef.current = null;
      const r = drag.currentRect;
      const valid = drag.kind === "artboardResize" ? (r.width >= 24 && r.height >= 24) : (drag.dragged && r.width >= 12 && r.height >= 12);
      if (valid) {
        const vpNow = currentViewport();
        s.applyArtboardRect(r);
        // Keep viewport visually anchored so shifting artboard origin doesn't jump on screen
        if (Math.abs(r.x) > 1e-4 || Math.abs(r.y) > 1e-4) {
          s.setViewport((prev) => ({
            ...prev,
            panX: prev.panX + r.x * vpNow.zoom,
            panY: prev.panY + r.y * vpNow.zoom
          }));
        }
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "move") {
      overlayRef.current.smartGuides = null;
      const live = liveDocRef.current;
      commitLiveDoc(drag.beforeDoc);
      const didMove =
        Boolean(live && live !== drag.beforeDoc) &&
        (Math.abs(drag.lastDx) > 1e-4 || Math.abs(drag.lastDy) > 1e-4);
      if (live && live !== drag.beforeDoc) {
        if (drag.wasDuplicate && drag.clones && drag.clones.length > 0) {
          s.setSelectedPathIds(new Set(drag.clones.map((c) => c.id)));
        }
        if (Math.abs(drag.lastDx) > 1e-4 || Math.abs(drag.lastDy) > 1e-4) {
          s.setLastTransform({
            kind: "move",
            dx: drag.lastDx,
            dy: drag.lastDy,
            duplicate: drag.wasDuplicate
          });
        }
      }
      if (!didMove && drag.clickedAlreadySelectedId && drag.wasMultiSelection) {
        s.promoteKeyObject(drag.clickedAlreadySelectedId);
      }
      return;
    }

    if (drag.kind === "resize") {
      overlayRef.current.smartGuides = null;
      const live = liveDocRef.current;
      commitLiveDoc(drag.beforeDoc);
      if (
        live &&
        live !== drag.beforeDoc &&
        (Math.abs(drag.lastSx - 1) > 1e-4 || Math.abs(drag.lastSy - 1) > 1e-4)
      ) {
        s.setLastTransform({
          kind: "scale",
          sx: drag.lastSx,
          sy: drag.lastSy,
          duplicate: false
        });
      }
      return;
    }

    if (drag.kind === "rotate") {
      const live = liveDocRef.current;
      commitLiveDoc(drag.beforeDoc);
      if (live && live !== drag.beforeDoc && Math.abs(drag.lastAngle) > 1e-4) {
        s.setLastTransform({ kind: "rotate", angle: drag.lastAngle, duplicate: false });
      }
      return;
    }

    if (drag.kind === "directAnchors") {
      commitLiveDoc(drag.beforeDoc);
      if (!drag.moved && drag.deselectOnClick) {
        const next = toggleAnchor(s.selectedAnchors, drag.deselectOnClick);
        s.setSelectedAnchors(next);
        selectPathsForAnchors(next);
      }
      return;
    }

    if (drag.kind === "directHandle") {
      commitLiveDoc(drag.beforeDoc);
      return;
    }

    if (drag.kind === "apAnchor") {
      if (drag.dragged) {
        commitLiveDoc(drag.beforeDoc);
      } else {
        // Click without drag: convert to a sharp corner.
        liveDocRef.current = null;
        const next = makeAnchorCorner(drag.beforeDoc, drag.pathId, drag.anchorId);
        if (next !== drag.beforeDoc) {
          s.previewDoc(() => next);
          s.pushSnapshot(drag.beforeDoc, next);
        }
        scheduleDraw();
      }
      return;
    }

    if (drag.kind === "apSegment") {
      if (drag.dragged) commitLiveDoc(drag.beforeDoc);
      return;
    }

    if (drag.kind === "cornerWidget") {
      overlayRef.current.cornerLabel = null;
      const live = liveDocRef.current;
      liveDocRef.current = null;
      if (live && drag.radius > 0) {
        s.previewDoc(() => live);
        s.pushSnapshot(drag.beforeDoc, live);
        if (drag.newAnchors.length > 0) s.setSelectedAnchors(drag.newAnchors);
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "anchorMarquee") {
      overlayRef.current.marquee = null;
      overlayRef.current.marqueeAnchors = null;
      if (drag.dragged) {
        const box: Rect = {
          x: drag.startWorld.x,
          y: drag.startWorld.y,
          width: drag.currentWorld.x - drag.startWorld.x,
          height: drag.currentWorld.y - drag.startWorld.y
        };
        const inside = anchorsInMarquee(box, s.doc.paths);
        const next = drag.additive ? unionAnchors(drag.base, inside) : inside;
        s.setSelectedAnchors(next);
        s.setSelectedSegment(null);
        selectPathsForAnchors(next, drag.additive);
      } else if (!drag.additive) {
        s.setSelectedAnchors([]);
        s.setSelectedSegment(null);
        s.setSelectedPathIds(new Set());
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "marquee") {
      const box: Rect = {
        x: drag.startWorld.x,
        y: drag.startWorld.y,
        width: drag.currentWorld.x - drag.startWorld.x,
        height: drag.currentWorld.y - drag.startWorld.y
      };
      if (Math.abs(box.width) > 2 || Math.abs(box.height) > 2) {
        const hits = expandSelectionToGroups(s.doc.paths, hitTestMarquee(box, s.doc.paths, { outlineView: s.outlineView }));
        if (drag.additive) {
          s.setSelectedPathIds((prev) => {
            const next = new Set(prev);
            for (const id of hits) next.add(id);
            return next;
          });
        } else {
          s.setSelectedPathIds(hits);
        }
      }
      overlayRef.current.marquee = null;
      scheduleDraw();
      return;
    }

    if (drag.kind === "pencil") {
      const pts = drag.points;
      overlayRef.current.pencilPoints = null;
      if (pts.length >= 2) {
        const closeThreshold = 16 / currentViewport().zoom;
        const { anchors, closed } = fitSmoothBezierAnchors(pts, s.pencilSmoothing, closeThreshold);
        if (anchors.length >= 2) {
          const path: VectorPath = {
            id: uid("path"),
            name: "Pencil Stroke",
            kind: "path",
            anchors,
            closed,
            style: {
              ...s.defaultStyle,
              fill: closed ? s.defaultStyle.fill : null,
              stroke: s.defaultStyle.stroke ?? s.defaultStyle.fill ?? "#0f172a",
              strokeWidth: Math.max(1.5, s.defaultStyle.strokeWidth)
            },
            visible: true,
            locked: false
          };
          s.addPath(path, true);
        }
      }
      scheduleDraw();
      return;
    }

    if (drag.kind === "penDrag") {
      const prev = penStateRef.current;
      if (prev) penStateRef.current = { ...prev, draggingHandle: null };
      scheduleDraw();
      return;
    }

    if (drag.kind === "gradientStop") {
      const live = liveDocRef.current;
      if (drag.removing && live) {
        const p = live.paths.find((pp) => pp.id === drag.pathId);
        if (p?.fillGradient && p.fillGradient.stops.length > 2) {
          const remaining = p.fillGradient.stops.filter((st) => st.id !== drag.stopId);
          liveDocRef.current = {
            ...live,
            paths: live.paths.map((pp) =>
              drag.targetIds.has(pp.id) && pp.fillGradient
                ? { ...pp, fillGradient: { ...pp.fillGradient, stops: remaining.map((st) => ({ ...st })) } }
                : pp
            )
          };
          s.selectGradientStop(remaining[0]?.id ?? null, true);
          s.setStatusMessage("Removed gradient color stop");
        }
      }
      commitLiveDoc(drag.beforeDoc);
      return;
    }

    if (drag.kind === "meshNode" || drag.kind === "gradient") {
      commitLiveDoc(drag.beforeDoc);
      return;
    }

    if (drag.kind === "shapeBuilder") {
      const touched = [...drag.touchedIds];
      const mode = drag.eraseMode ? "erase" : touched.length >= 2 ? "merge" : "split";
      const { paths: nextPaths, createdIds } = applyShapeBuilderOperation(
        s.doc.paths,
        drag.targetPathIds,
        drag.regions,
        touched,
        mode
      );
      s.commitDoc((prev) => ({ ...prev, paths: nextPaths }));
      if (createdIds.length > 0) {
        s.setSelectedPathIds(new Set(createdIds));
      }
      s.setStatusMessage(
        mode === "merge"
          ? `Shape Builder merged ${touched.length} regions`
          : mode === "erase"
            ? `Shape Builder erased ${touched.length} region(s)`
            : "Shape Builder split region"
      );
      scheduleDraw();
      return;
    }

    if (drag.kind === "shape") {
      overlayRef.current.smartGuides = null;
      const built = buildShape(drag.tool, drag.startWorld, drag.currentWorld, modsRef.current);
      overlayRef.current.shapePreview = null;
      if (dist(drag.startWorld, drag.currentWorld) > 3 / currentViewport().zoom) {
        s.addPath(built, true);
      }
      scheduleDraw();
    }
  };

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; guideId: string | null } | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (performance.now() < suppressContextMenuUntilRef.current) {
      return;
    }
    const s = storeRef.current;
    refreshRect();
    if (s.studioMode === "bitmap") {
      setContextMenu({ x: e.clientX, y: e.clientY, guideId: null });
      return;
    }
    const screen = toLocal(e.clientX, e.clientY);
    const vpNow = currentViewport();
    const world = screenToWorld(screen, vpNow);
    if (inlineEditRef.current) finishInlineTextEdit();
    const hitGuide =
      s.showUserGuides && (s.doc.guides?.length ?? 0) > 0
        ? (s.doc.guides ?? []).find((g) =>
            g.orientation === "horizontal"
              ? Math.abs(g.pos * vpNow.zoom + vpNow.panY - screen.y) <= 6
              : Math.abs(g.pos * vpNow.zoom + vpNow.panX - screen.x) <= 6
          ) ?? null
        : null;
    if (hitGuide) {
      s.setSelectedGuideId(hitGuide.id);
    }
    const hit = hitTestPathsTopMost(world, s.doc.paths, 6 / vpNow.zoom);
    if (hit) {
      if (!s.selectedPathIds.has(hit.id)) {
        s.setSelectedPathIds(expandSelectionToGroups(s.doc.paths, [hit.id]));
        s.setSelectedAnchor(null);
      }
    } else {
      const sel = s.doc.paths.filter((p) => s.selectedPathIds.has(p.id));
      const b = sel.length > 0 ? getSelectionBounds(sel) : null;
      const insideSel =
        b !== null && world.x >= b.x && world.x <= b.x + b.width && world.y >= b.y && world.y <= b.y + b.height;
      if (!insideSel && s.selectedPathIds.size > 0) {
        s.setSelectedPathIds(new Set());
        s.setSelectedAnchor(null);
      }
    }
    setContextMenu({ x: e.clientX, y: e.clientY, guideId: hitGuide?.id ?? null });
  };

  const buildContextMenuEntries = (): ContextMenuEntry[] => {
    const s = store;
    if (s.studioMode === "bitmap") {
      const nb = s.activeBitmapNotebook;
      const page = nb ? getActivePage(nb) : null;
      const activeLayer = nb ? getActiveLayer(nb) : null;
      const layerIdx = page && activeLayer ? page.layers.findIndex((l) => l.id === activeLayer.id) : -1;
      const hasSel = Boolean(s.bitmapSelection?.bounds);
      return [
        {
          id: "bmp-deselect",
          label: "Deselect",
          shortcut: "Ctrl+D",
          disabled: !hasSel,
          onSelect: () => s.clearBitmapSelection()
        },
        {
          id: "bmp-invert-sel",
          label: "Invert Selection",
          disabled: !nb,
          onSelect: () => s.invertBitmapSelection()
        },
        {
          id: "bmp-clear-sel",
          label: "Clear Selection Pixels",
          shortcut: "Del",
          disabled: !hasSel,
          danger: true,
          onSelect: () => void s.clearSelectedBitmapPixels()
        },
        { id: "bmp-div-1", separator: true },
        {
          id: "bmp-flip-h",
          label: "Flip Layer Horizontally",
          disabled: !activeLayer,
          onSelect: () => void s.flipActiveBitmapLayer("horizontal")
        },
        {
          id: "bmp-flip-v",
          label: "Flip Layer Vertically",
          disabled: !activeLayer,
          onSelect: () => void s.flipActiveBitmapLayer("vertical")
        },
        { id: "bmp-div-2", separator: true },
        {
          id: "bmp-dup-layer",
          label: "Duplicate Layer",
          disabled: !activeLayer,
          onSelect: () => activeLayer && s.duplicateBitmapLayer(activeLayer.id)
        },
        {
          id: "bmp-merge-down",
          label: "Merge Down",
          disabled: !activeLayer || layerIdx <= 0,
          onSelect: () => activeLayer && void s.mergeBitmapLayerDown(activeLayer.id)
        },
        {
          id: "bmp-flatten",
          label: "Flatten Layers",
          disabled: !page || page.layers.length <= 1,
          onSelect: () => void s.flattenBitmapLayers()
        }
      ];
    }
    const selected = s.doc.paths.filter((p) => s.selectedPathIds.has(p.id));
    const guideCount = s.doc.guides?.length ?? 0;
    const guideItems: ContextMenuEntry[] = [];
    if (contextMenu?.guideId) {
      const gid = contextMenu.guideId;
      guideItems.push({
        id: "deleteGuide",
        label: "Delete This Guide",
        shortcut: "Del",
        danger: true,
        onSelect: () => s.removeGuide(gid)
      });
    }
    guideItems.push({
      id: "toggleGuides",
      label: s.showUserGuides ? "Hide Guides" : "Show Guides",
      shortcut: "Ctrl+;",
      onSelect: () => s.setShowUserGuides(!s.showUserGuides)
    });
    if (guideCount > 0) {
      guideItems.push({
        id: "clearGuides",
        label: `Clear All Guides (${guideCount})`,
        danger: true,
        onSelect: () => s.clearGuides()
      });
    }

    if (selected.length === 0) {
      return [
        { id: "selectAll", label: "Select All", shortcut: "Ctrl+A", onSelect: () => s.selectAll() },
        { id: "sep-empty", separator: true },
        {
          id: "zoomFit",
          label: "Zoom to Fit",
          shortcut: "Ctrl+0",
          onSelect: () => {
            const el = containerRef.current;
            if (el) s.fitArtboardToView(el.clientWidth, el.clientHeight);
          }
        },
        {
          id: "grid",
          label: s.showGrid ? "Hide Grid" : "Show Grid",
          shortcut: "Ctrl+'",
          onSelect: () => s.setShowGrid(!s.showGrid)
        },
        {
          id: "outline",
          label: s.outlineView ? "Preview View" : "Outline View",
          shortcut: "Ctrl+Y",
          onSelect: () => s.toggleOutlineView()
        },
        { id: "sep-guides", separator: true },
        ...guideItems
      ];
    }
    const entries: ContextMenuEntry[] = [
      { id: "h-transform", heading: "Transform" },
      { id: "flipH", label: "Mirror Horizontal (Flip H)", onSelect: () => s.flipSelectedPaths("horizontal") },
      { id: "flipV", label: "Mirror Vertical (Flip V)", onSelect: () => s.flipSelectedPaths("vertical") },
      { id: "flipCopyH", label: "Mirror Copy Horizontal", onSelect: () => s.flipSelectedPaths("horizontal", { copy: true }) },
      { id: "flipCopyV", label: "Mirror Copy Vertical", onSelect: () => s.flipSelectedPaths("vertical", { copy: true }) },
      {
        id: "rotate",
        label: "Rotate",
        submenu: [
          { id: "rotCW", label: "Rotate 90° CW", onSelect: () => s.rotateSelectedBy(90) },
          { id: "rotCCW", label: "Rotate 90° CCW", onSelect: () => s.rotateSelectedBy(-90) }
        ]
      },
      {
        id: "arrange",
        label: "Arrange",
        submenu: [
          { id: "front", label: "Bring to Front", shortcut: "Ctrl+Shift+]", onSelect: () => s.arrangeSelection("front") },
          { id: "forward", label: "Bring Forward", shortcut: "Ctrl+]", onSelect: () => s.arrangeSelection("forward") },
          { id: "backward", label: "Send Backward", shortcut: "Ctrl+[", onSelect: () => s.arrangeSelection("backward") },
          { id: "back", label: "Send to Back", shortcut: "Ctrl+Shift+[", onSelect: () => s.arrangeSelection("back") }
        ]
      }
    ];
    // Align ▸ submenu: uses the active Align To mode; distribute needs 3+ logical units (a group counts as one).
    const alignUnits = buildAlignUnits(s.doc.paths, s.selectedPathIds).length;
    const alignToWord =
      s.alignTarget === "keyObject" ? "Key Object" : s.alignTarget === "artboard" || alignUnits === 1 ? "Artboard" : "Selection";
    const alignItems: Array<[string, string, AlignOp]> = [
      ["alignLeft", "Align Left", "left"],
      ["alignCenterH", "Align Horizontal Center", "centerH"],
      ["alignRight", "Align Right", "right"],
      ["alignTop", "Align Top", "top"],
      ["alignCenterV", "Align Vertical Middle", "centerV"],
      ["alignBottom", "Align Bottom", "bottom"]
    ];
    const distributeItems: Array<[string, string, DistributeOp]> = [
      ["distCenterH", "Distribute Horizontal Centers", "centerH"],
      ["distCenterV", "Distribute Vertical Centers", "centerV"],
      ["distSpaceH", "Even Horizontal Spacing", "spaceH"],
      ["distSpaceV", "Even Vertical Spacing", "spaceV"]
    ];
    const distDisabled = alignUnits < 3;
    entries.push(
      {
        id: "align",
        label: "Align",
        submenu: [
          ...alignItems.map(([id, label, op]) => ({
            id,
            label,
            title: label + " (to " + alignToWord + ")",
            onSelect: () => s.alignSelectedPaths(op)
          })),
          { id: "sep-align-distribute", separator: true as const },
          ...distributeItems.map(([id, label, op]) => ({
            id,
            label,
            disabled: distDisabled,
            title: distDisabled
              ? label + " — select 3+ objects (groups count as one)"
              : label + " (outermost objects stay fixed)",
            onSelect: () => s.distributeSelectedPaths(op)
          }))
        ]
      },
      { id: "sep-object", separator: true }
    );
    const objectItems: ContextMenuEntry[] = [];
    if (s.canGroup) objectItems.push({ id: "group", label: "Group", shortcut: "Ctrl+G", onSelect: () => s.groupSelection() });
    if (s.canUngroup) objectItems.push({ id: "ungroup", label: "Ungroup", shortcut: "Ctrl+Shift+G", onSelect: () => s.ungroupSelection() });
    if (s.canCompound)
      objectItems.push({ id: "compound", label: "Make Compound Path", shortcut: "Ctrl+8", onSelect: () => s.makeCompoundPath() });
    if (s.canReleaseCompound)
      objectItems.push({
        id: "releaseCompound",
        label: "Release Compound Path",
        shortcut: "Ctrl+Alt+8",
        onSelect: () => s.releaseCompoundPath()
      });
    if (s.canClipMask)
      objectItems.push({ id: "clip", label: "Make Clipping Mask", shortcut: "Ctrl+7", onSelect: () => s.makeClippingMask() });
    if (s.canReleaseClipMask)
      objectItems.push({
        id: "releaseClip",
        label: "Release Clipping Mask",
        shortcut: "Ctrl+Alt+7",
        onSelect: () => s.releaseClippingMask()
      });
    if (selected.some((p) => p.kind === "text"))
      objectItems.push({ id: "outlines", label: "Convert to Outlines", shortcut: "Ctrl+Shift+O", onSelect: () => s.convertSelectedTextToOutlines() });
    objectItems.push({ id: "similar", label: "Select Similar", shortcut: "Ctrl+Alt+A", onSelect: () => s.selectSimilar() });
    entries.push(...objectItems);
    const allLocked = selected.every((p) => p.locked);
    entries.push(
      { id: "sep-edit", separator: true },
      { id: "duplicate", label: "Duplicate", shortcut: "Ctrl+D", onSelect: () => s.duplicateSelection() },
      { id: "lock", label: allLocked ? "Unlock" : "Lock", shortcut: "Ctrl+2", onSelect: () => s.toggleLockSelection() },
      { id: "delete", label: "Delete", shortcut: "Del", danger: true, onSelect: () => s.deleteSelection() },
      { id: "sep-sel-guides", separator: true },
      ...guideItems
    );
    return entries;
  };

  const showBitmapCustomCursor =
    store.studioMode === "bitmap" && !spacePanning && bitmapCursor.visible;

  const cursorClass =
    spacePanning || (store.studioMode === "vector" && store.activeTool === "hand")
      ? "cursor-grab"
      : showBitmapCustomCursor
        ? "cursor-none"
        : store.activeTool === "select" || store.activeTool === "directSelect"
          ? "cursor-default"
          : "cursor-crosshair";

  const editingTextPath = store.editingTextId
    ? store.doc.paths.find((p) => p.id === store.editingTextId && p.kind === "text" && p.text)
    : null;

  const syncInlineSelection = (el: HTMLTextAreaElement) => {
    if (!inlineEditRef.current) return;
    inlineEditRef.current.selStart = el.selectionStart ?? 0;
    inlineEditRef.current.selEnd = el.selectionEnd ?? 0;
    inlineEditRef.current.caretVisible = true;
    scheduleDraw();
  };

  return (
    <div
      ref={containerRef}
      className="viewport-container"
      onDragOver={(e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer?.files?.[0];
        if (!file) return;
        if (file.name.toLowerCase().endsWith(".svg") || file.type === "image/svg+xml") {
          const reader = new FileReader();
          reader.onload = () => {
            storeRef.current.importSvgText(String(reader.result ?? ""), file.name);
          };
          reader.readAsText(file);
        }
      }}
    >
      <canvas
        ref={canvasRef}
        className={`editor-canvas ${cursorClass}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          setBitmapCursor((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        }}
        onDoubleClick={(e) => {
          const s = storeRef.current;
          if (s.activeTool !== "select") return;
          const screen = toLocal(e.clientX, e.clientY);
          const vpNow = currentViewport();
          const hit = hitTestPathsTopMost(screenToWorld(screen, vpNow), s.doc.paths, 8 / vpNow.zoom);
          if (hit && hit.kind === "bitmap-notebook" && hit.bitmapNotebookId) {
            s.enterBitmapNotebook(hit.bitmapNotebookId);
            return;
          }
          if (hit && hit.kind === "text") {
            const len = hit.text?.content.length ?? 0;
            s.setSelectedPathIds(new Set([hit.id]));
            inlineEditRef.current = {
              pathId: hit.id,
              isNew: false,
              selStart: len,
              selEnd: len,
              caretVisible: true
            };
            s.setEditingTextId(hit.id);
            focusInlineCatcherNow(hit.text?.content ?? "", len, len);
          }
        }}
        onContextMenu={handleContextMenu}
      />
      {showBitmapCustomCursor && (() => {
        const vpNow = liveViewportRef.current ?? store.viewport;
        const nb = store.activeBitmapNotebook;
        const nbPath = store.activeBitmapNotebookPath;
        // Compute accurate screen-space pixel scale for the active notebook
        let pxToScreen = vpNow.zoom;
        if (nb && nbPath && nbPath.anchors.length >= 2) {
          const wWorld = Math.hypot(
            nbPath.anchors[1].x - nbPath.anchors[0].x,
            nbPath.anchors[1].y - nbPath.anchors[0].y
          );
          if (wWorld > 0 && nb.pixelWidth > 0) {
            pxToScreen = (wWorld / nb.pixelWidth) * vpNow.zoom;
          }
        }

        const isAltLoupe =
          altHeld &&
          (store.activeBitmapTool === "bitmap-brush" || store.activeBitmapTool === "bitmap-fill");
        const effectiveTool = penEraserActiveRef.current
          ? "bitmap-eraser"
          : isAltLoupe
            ? "bitmap-eyedropper"
            : store.activeBitmapTool;
        const activeColor = store.bitmapForegroundColor || "#111827";

        if (effectiveTool === "bitmap-eyedropper") {
          const sampled = bitmapCursor.sampledAlpha > 0 ? bitmapCursor.sampledHex : "transparent";
          const topFill = bitmapCursor.sampledAlpha > 0 ? bitmapCursor.sampledHex : "#1e293b";
          return (
            <div
              className="bitmap-cursor-overlay"
              style={{ transform: `translate3d(${bitmapCursor.x}px, ${bitmapCursor.y}px, 0)` }}
              aria-hidden="true"
            >
              <svg width="72" height="72" viewBox="-36 -36 72 72" style={{ overflow: "visible", marginLeft: -36, marginTop: -36 }}>
                <path d="M -22 0 A 22 22 0 0 1 22 0" fill="none" stroke={topFill} strokeWidth="7" />
                <path d="M 22 0 A 22 22 0 0 1 -22 0" fill="none" stroke={activeColor} strokeWidth="7" />
                <circle cx="0" cy="0" r="25.5" fill="none" stroke="#0f172a" strokeWidth="1.2" />
                <circle cx="0" cy="0" r="18.5" fill="none" stroke="#ffffff" strokeWidth="1" />
                <line x1="-5" y1="0" x2="5" y2="0" stroke="#ffffff" strokeWidth="1.2" />
                <line x1="0" y1="-5" x2="0" y2="5" stroke="#ffffff" strokeWidth="1.2" />
                <circle cx="0" cy="0" r="1.5" fill="#0f172a" />
              </svg>
              <div className="bitmap-loupe-hex">
                {sampled === "transparent" ? "NONE" : sampled.toUpperCase()}
              </div>
            </div>
          );
        }

        if (effectiveTool === "bitmap-brush" || effectiveTool === "bitmap-eraser") {
          const isErase = effectiveTool === "bitmap-eraser";
          const cfg = isErase ? store.bitmapEraser : store.bitmapBrush;
          const preset = getBrushPreset(cfg.presetId);
          const screenR = Math.max(3, (cfg.size * pxToScreen) / 2);
          const box = Math.ceil(screenR * 2 + 16);
          const half = box / 2;
          const innerR = screenR * Math.max(0.1, cfg.hardness);
          const showInnerSoft = !preset.aliased && cfg.hardness < 0.85 && screenR >= 6;
          return (
            <div
              className="bitmap-cursor-overlay"
              style={{ transform: `translate3d(${bitmapCursor.x}px, ${bitmapCursor.y}px, 0)` }}
              aria-hidden="true"
            >
              <svg
                width={box}
                height={box}
                viewBox={`${-half} ${-half} ${box} ${box}`}
                style={{ overflow: "visible", marginLeft: -half, marginTop: -half }}
              >
                {preset.aliased ? (
                  <>
                    <rect
                      x={-screenR}
                      y={-screenR}
                      width={screenR * 2}
                      height={screenR * 2}
                      fill="none"
                      stroke="#0f172a"
                      strokeWidth="2.2"
                    />
                    <rect
                      x={-screenR}
                      y={-screenR}
                      width={screenR * 2}
                      height={screenR * 2}
                      fill="none"
                      stroke={isErase ? "#f8fafc" : "#2ef2d6"}
                      strokeWidth="1.2"
                      strokeDasharray={isErase ? "4 3" : undefined}
                    />
                  </>
                ) : preset.aspect < 0.999 ? (
                  <g transform={`rotate(${cfg.angle})`}>
                    <ellipse
                      cx="0"
                      cy="0"
                      rx={screenR}
                      ry={Math.max(2, screenR * preset.aspect)}
                      fill="none"
                      stroke="#0f172a"
                      strokeWidth="2.2"
                    />
                    <ellipse
                      cx="0"
                      cy="0"
                      rx={screenR}
                      ry={Math.max(2, screenR * preset.aspect)}
                      fill="none"
                      stroke={isErase ? "#f8fafc" : "#2ef2d6"}
                      strokeWidth="1.2"
                      strokeDasharray={isErase ? "4 3" : undefined}
                    />
                  </g>
                ) : (
                  <>
                    <circle cx="0" cy="0" r={screenR} fill="none" stroke="#0f172a" strokeWidth="2.2" />
                    <circle
                      cx="0"
                      cy="0"
                      r={screenR}
                      fill="none"
                      stroke={isErase ? "#f8fafc" : "#2ef2d6"}
                      strokeWidth="1.2"
                      strokeDasharray={isErase ? "4 3" : preset.grain > 0 ? "2 2" : undefined}
                    />
                    {showInnerSoft && (
                      <circle
                        cx="0"
                        cy="0"
                        r={innerR}
                        fill="none"
                        stroke="rgba(255,255,255,0.55)"
                        strokeWidth="0.9"
                        strokeDasharray="2 3"
                      />
                    )}
                  </>
                )}
                <circle cx="0" cy="0" r="1.4" fill={isErase ? "#f8fafc" : "#2ef2d6"} stroke="#0f172a" strokeWidth="0.8" />
                {isErase && (
                  <text x={screenR + 4} y={-screenR + 2} fontSize="9" fontWeight="700" fill="#f8fafc" stroke="#0f172a" strokeWidth="2.2" paintOrder="stroke">
                    E
                  </text>
                )}
              </svg>
            </div>
          );
        }

        // Fill Bucket / Lasso / Magic Wand / Move distinct badge cursor
        const badgeLabel =
          effectiveTool === "bitmap-fill"
            ? "FILL"
            : effectiveTool === "bitmap-lasso"
              ? "LASSO"
              : effectiveTool === "bitmap-wand"
                ? "WAND"
                : "MOVE";
        return (
          <div
            className="bitmap-cursor-overlay"
            style={{ transform: `translate3d(${bitmapCursor.x}px, ${bitmapCursor.y}px, 0)` }}
            aria-hidden="true"
          >
            <svg width="24" height="24" viewBox="-12 -12 24 24" style={{ overflow: "visible", marginLeft: -12, marginTop: -12 }}>
              <line x1="-8" y1="0" x2="8" y2="0" stroke="#0f172a" strokeWidth="2.6" />
              <line x1="0" y1="-8" x2="0" y2="8" stroke="#0f172a" strokeWidth="2.6" />
              <line x1="-7" y1="0" x2="7" y2="0" stroke="#ffffff" strokeWidth="1.2" />
              <line x1="0" y1="-7" x2="0" y2="7" stroke="#ffffff" strokeWidth="1.2" />
            </svg>
            <div className="bitmap-tool-cursor-badge">{badgeLabel}</div>
          </div>
        );
      })()}

      {store.studioMode === "bitmap" && store.bitmapHudMessage && (
        <div className="bitmap-hud-pill" role="status" aria-live="polite">
          {store.bitmapHudMessage}
        </div>
      )}

      {store.studioMode === "bitmap" && store.activeBitmapTool === "bitmap-crop" && store.bitmapCropRect && (
        <div
          className="bitmap-crop-hud"
          role="toolbar"
          aria-label="Crop actions"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="mono-val">
            Crop {Math.round(store.bitmapCropRect.width)}×{Math.round(store.bitmapCropRect.height)} px
          </span>
          <button
            type="button"
            className="mini-btn active"
            onClick={() => void store.applyBitmapCrop()}
          >
            Apply Crop
          </button>
          <button
            type="button"
            className="mini-btn"
            onClick={() => store.cancelBitmapCrop()}
          >
            Cancel
          </button>
        </div>
      )}

      {contextMenu && (
        <CanvasContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entries={buildContextMenuEntries()}
          onClose={closeContextMenu}
        />
      )}
      {bitmapTextEdit && store.studioMode === "bitmap" && (() => {
        const ts = store.bitmapTypeSettings;
        const nb = store.activeBitmapNotebook;
        const nbPath = store.activeBitmapNotebookPath;
        const vp = liveViewportRef.current ?? store.viewport;
        const pxSize =
          nb && nbPath ? bitmapTextPixelSize(ts.fontSize, nb.pixelWidth, notebookWorldWidth(nbPath)) : ts.fontSize;
        const screenSize = Math.max(8, pxSize * vp.zoom * (nb && nbPath ? notebookWorldWidth(nbPath) / Math.max(1, nb.pixelWidth) : 1));
        return (
          <div
            className="bitmap-type-editor"
            style={{ left: bitmapTextEdit.screen.x, top: bitmapTextEdit.screen.y }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <textarea
              ref={bitmapTextAreaRef}
              className="bitmap-type-textarea"
              aria-label="Bitmap text"
              value={bitmapTextEdit.value}
              placeholder="Type…"
              autoFocus
              style={{
                fontFamily: getFontCssFamily(ts.fontFamily),
                fontSize: screenSize,
                fontWeight: ts.fontWeight,
                fontStyle: ts.fontStyle,
                textAlign: ts.align,
                color: store.bitmapForegroundColor
              }}
              onChange={(e) =>
                setBitmapTextEdit((prev) => (prev ? { ...prev, value: e.target.value } : prev))
              }
              onBlur={() => {
                const edit = bitmapTextEditRef.current;
                if (edit && edit.value.trim()) commitBitmapText();
                else if (edit) cancelBitmapText();
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  cancelBitmapText();
                } else if (e.key === "Enter" && !e.shiftKey) {
                  // Enter (or Ctrl+Enter) commits; Shift+Enter inserts a new line.
                  e.preventDefault();
                  commitBitmapText();
                }
              }}
            />
            <div className="bitmap-type-actions">
              <button type="button" className="mini-btn" onMouseDown={(e) => e.preventDefault()} onClick={cancelBitmapText}>
                Cancel
              </button>
              <button type="button" className="mini-btn accent" onMouseDown={(e) => e.preventDefault()} onClick={commitBitmapText}>
                Apply
              </button>
            </div>
          </div>
        );
      })()}

      {(
        <textarea
          ref={inlineTextareaRef}
          className="inline-text-catcher"
          tabIndex={-1}
          aria-hidden={editingTextPath?.text ? undefined : true}
          value={editingTextPath?.text?.content ?? ""}
          onChange={(e) => {
            if (!inlineEditRef.current && !storeRef.current.editingTextId) return;
            store.updateSelectedText({ content: e.target.value });
            syncInlineSelection(e.currentTarget);
          }}
          onSelect={(e) => syncInlineSelection(e.currentTarget)}
          onKeyUp={(e) => syncInlineSelection(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              finishInlineTextEdit();
              return;
            }
            const target = e.currentTarget;
            requestAnimationFrame(() => syncInlineSelection(target));
          }}
          aria-label="Direct canvas text input"
        />
      )}
    </div>
  );
};
