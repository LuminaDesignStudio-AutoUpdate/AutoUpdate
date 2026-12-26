import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BitmapBrushPresetId,
  BitmapBrushSettings,
  BitmapEraserSettings,
  BitmapFillSettings,
  BitmapLayer,
  BitmapNotebook,
  BitmapSelectionMask,
  BitmapSymmetrySettings,
  BitmapCloneSettings,
  BitmapMarqueeSettings,
  BitmapRetouchSettings,
  BitmapToolId,
  BitmapTypeSettings,
  BitmapWandSettings,
  ColorTarget,
  CustomSwatch,
  DisplayUnit,
  DraftlineDocument,
  FillGradient,
  LastTransform,
  SelectedAnchorRef,
  SelectedHandleRef,
  SelectedMeshNodeRef,
  SelectedSegmentRef,
  ShapeStyle,
  StudioMode,
  SwatchLibrary,
  TextData,
  ToolId,
  Vec2,
  VectorPath,
  ViewportState
} from "../types/document";
import {
  canRedo,
  canUndo,
  createHistory,
  getHistoryEntries,
  jumpToHistoryIndex as jumpHistoryToIndex,
  pushHistory,
  redoHistory,
  replacePresent,
  undoHistory
} from "../core/history";
import { ARTBOARD_PRESETS, createStarterDocument, createStarterDocumentForArtboard } from "../core/presets";
import { clearActiveFile } from "../bridge/fileSession";
import { createDefaultStyle } from "../core/shapes";
import {
  addLayerMask,
  addNotebookPage,
  addPageLayer,
  clearSelectedPixels,
  compositeFloatingPixels,
  computeBitmapAlignDelta,
  computeCroppedNotebookPath,
  computeLayerNonTransparentBounds,
  deleteLayerMask,
  duplicatePageLayer,
  extractSelectedPixels,
  flattenPageLayers,
  flipLayerRgba,
  getNotebookCompositeCanvas,
  loadLayerMaskToCanvas,
  mergePageLayerDown,
  toggleLayerMask,
  translateLayerRgba,
  translateSelectionMask,
  computeDefaultNotebookPixelSize,
  createBitmapNotebook,
  createBitmapNotebookPath,
  deleteNotebookPage,
  deletePageLayer,
  duplicateNotebookPage,
  DEFAULT_BITMAP_DPI,
  primeBitmapLayerCache,
  getActiveLayer,
  getActivePage,
  getBrushPreset,
  invalidateNotebookComposite,
  invertSelectionMask,
  loadLayerToCanvas,
  renameNotebookPage,
  renamePageLayer,
  reorderPageLayer,
  setActivePageLayer,
  switchNotebookPage,
  updatePageLayer
} from "../core/bitmapEngine";
import { loadCustomArtboardDpi, saveCustomArtboardDpi } from "../core/customArtboardDpi";
import { hasActiveLayerStyles, renderStyledBitmapLayer } from "../core/bitmapLayerStyles";
import { loadTwoFingerTapUndoEnabled, saveTwoFingerTapUndoEnabled } from "../core/touchGestures";
import type { BitmapLayerStyles } from "../types/document";
import { applyBitmapAdjustmentsToRgba, type BitmapAdjustmentParams } from "../core/bitmapAdjustments";
import {
  applyFlattenVectorsToBitmap,
  countFlattenableVectors,
  type FlattenVectorsOptions
} from "../core/flattenVectors";
import { renderVectorArtworkToCanvas } from "../core/pngExport";
import {
  alignPaths,
  buildAlignUnits,
  distributePaths,
  resolveKeyUnit,
  type AlignOp,
  type AlignTarget,
  type DistributeOp
} from "../core/align";
import { clamp, flipPathAround, getSelectionBounds, rotatePathAround, translatePath, uid, type FlipAxis } from "../core/math";
import { applyWorldGradientToPaths, getCombinedBounds, gradientPointsToWorld, removeGradientStop } from "../core/gradient";
import { applyAppearanceToDocument, cloneFillGradient, cloneShapeStyle } from "../core/eyedropper";
import type { Rect } from "../types/document";
import { applyPathfinderOperation, type PathfinderOp } from "../core/pathfinder";
import { offsetVectorPaths, type OffsetPathOptions } from "../core/offsetPath";
import { fitImportedPathsToArtboard, parseSvgToPaths } from "../core/svgImport";
import { findSimilarPathIds, type SelectSimilarMode } from "../core/selectSimilar";
import { getUnitGridConfig } from "../render/canvasRenderer";
import {
  hideSelectedPaths,
  renameGroupInDocument,
  reorderPathsInDocument,
  showAllHiddenPaths
} from "../core/layersTree";
import {
  createDefaultSwatchLibrary,
  DEFAULT_LIBRARY_ID,
  loadSwatchLibraryState,
  parseSwatchLibraryFile,
  saveSwatchLibraryState
} from "../core/swatchLibraries";

export const MAX_ARTBOARD_IN = 2500;
export const MAX_ARTBOARD_MM = 63500;
export const MAX_ARTBOARD_PX = MAX_ARTBOARD_IN * 96; // 240,000 px at 96 px/in
export const MIN_ZOOM = 0.002;
import {
  deleteSelectedAnchors,
  retractHandle,
  toggleAnchorsSmoothCorner,
  translateSelectedAnchors
} from "../core/pathEdit";
import {
  canMakeClippingMask,
  canMakeCompoundPath,
  canReleaseClippingMask,
  canReleaseCompoundPath,
  makeClippingMask as buildClippingMask,
  makeCompoundPath as buildCompoundPath,
  releaseClippingMask as undoClippingMask,
  releaseCompoundPath as undoCompoundPath
} from "../core/clipping";
import {
  canGroupSelection,
  canUngroupSelection,
  clonePathsPreservingGroups,
  groupSelectedPaths,
  ungroupSelectedPaths
} from "../core/grouping";
import { applyTransformAgain, DEFAULT_DUPLICATE_OFFSET_PX } from "../core/transformAgain";
import { formatUnit } from "../core/units";
import { normalizeHex } from "../core/color";
import {
  convertTextToOutlines,
  createDefaultTextData,
  updateTextPathData
} from "../core/textOutlines";
import {
  addMeshCol,
  addMeshRow,
  createGradientMesh,
  setMeshNodeColors
} from "../core/mesh";

// Swatch libraries are managed by ../core/swatchLibraries.ts

const ALIGN_OP_LABELS: Record<AlignOp, string> = {
  left: "Align Left",
  centerH: "Align Horizontal Center",
  right: "Align Right",
  top: "Align Top",
  centerV: "Align Vertical Middle",
  bottom: "Align Bottom"
};
const DISTRIBUTE_OP_LABELS: Record<DistributeOp, string> = {
  centerH: "Distribute Horizontal Centers",
  centerV: "Distribute Vertical Centers",
  spaceH: "Even Horizontal Spacing",
  spaceV: "Even Vertical Spacing"
};



export const DEFAULT_BITMAP_FOREGROUND = "#111827";
export const DEFAULT_BITMAP_BACKGROUND = "#ffffff";

/** Pure swap of bitmap foreground/background colors. */
export function swapBitmapColorPair(fg: string, bg: string): { foreground: string; background: string } {
  return { foreground: bg, background: fg };
}

/** Pure reset of bitmap colors to defaults (foreground dark, background white). */
export function resetBitmapColorPair(): { foreground: string; background: string } {
  return { foreground: DEFAULT_BITMAP_FOREGROUND, background: DEFAULT_BITMAP_BACKGROUND };
}

const AUTOSAVE_STORAGE_KEY = "lumina-autosave-v1";

export interface RecoveryDraft {
  doc: DraftlineDocument;
  savedAt: number;
}

function loadRecoveryDraft(): RecoveryDraft | null {
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { doc?: DraftlineDocument; savedAt?: number };
    if (
      parsed &&
      parsed.doc &&
      parsed.doc.version === 1 &&
      parsed.doc.artboard &&
      Array.isArray(parsed.doc.paths)
    ) {
      return {
        doc: parsed.doc,
        savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now()
      };
    }
  } catch {
    // ignore corrupt/unavailable storage
  }
  return null;
}

function saveRecoveryDraft(doc: DraftlineDocument): void {
  try {
    window.localStorage.setItem(
      AUTOSAVE_STORAGE_KEY,
      JSON.stringify({ doc, savedAt: Date.now() })
    );
  } catch {
    // ignore storage quota errors
  }
}

function clearRecoveryDraft(): void {
  try {
    window.localStorage.removeItem(AUTOSAVE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function useEditorStore() {
  // Boot document is shared with the saved-snapshot marker so a fresh document starts clean (not dirty).
  const [bootDoc] = useState(() => createStarterDocument("logo-square"));
  const [history, setHistory] = useState(() => createHistory(bootDoc));
  /** Document snapshot as of the last Save / New / Open. Dirty = current doc differs from it. */
  const [savedDoc, setSavedDoc] = useState<DraftlineDocument>(bootDoc);
  const [activeTool, setActiveTool] = useState<ToolId>("select");
  const [selectedPathIds, setSelectedPathIds] = useState<Set<string>>(() => new Set());
  // Selection order (most recently added last) so Key Object alignment has a sensible default.
  const selectionOrderRef = useRef<string[]>([]);
  const [selectionOrder, setSelectionOrder] = useState<string[]>([]);
  const [alignTarget, setAlignTarget] = useState<AlignTarget>("selection");
  /** Explicitly chosen key object (Align panel); null = default to last selected. */
  const [keyObjectId, setKeyObjectId] = useState<string | null>(null);

  useEffect(() => {
    const prev = selectionOrderRef.current;
    const kept = prev.filter((id) => selectedPathIds.has(id));
    const keptSet = new Set(kept);
    const added: string[] = [];
    for (const id of selectedPathIds) if (!keptSet.has(id)) added.push(id);
    const next = [...kept, ...added];
    if (next.length !== prev.length || next.some((id, i) => id !== prev[i])) {
      selectionOrderRef.current = next;
      setSelectionOrder(next);
    }
  }, [selectedPathIds]);
  // Multi-anchor selection (Direct Select).
  const [selectedAnchors, setSelectedAnchorsState] = useState<SelectedAnchorRef[]>([]);
  const [selectedHandle, setSelectedHandle] = useState<SelectedHandleRef | null>(null);
  const [selectedSegment, setSelectedSegment] = useState<SelectedSegmentRef | null>(null);
  const [selectedMeshNodes, setSelectedMeshNodes] = useState<SelectedMeshNodeRef[]>([]);
  const [selectedGradientStopId, setSelectedGradientStopId] = useState<string | null>(null);
  // True while a gradient stop is the active color target (stop picked on canvas with G or in the Gradient panel).
  const [gradientStopColorArmed, setGradientStopColorArmed] = useState(false);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const selectedAnchor = selectedAnchors.length > 0 ? selectedAnchors[selectedAnchors.length - 1] : null;

  // Last completed transform for Ctrl+D Transform Again (ref so recording never triggers re-render)
  const lastTransformRef = useRef<LastTransform | null>(null);
  const setLastTransform = useCallback((t: LastTransform | null) => {
    lastTransformRef.current = t;
  }, []);

  const setSelectedAnchors = useCallback(
    (next: SelectedAnchorRef[] | ((prev: SelectedAnchorRef[]) => SelectedAnchorRef[])) => {
      setSelectedAnchorsState(next);
      setSelectedHandle(null);
    },
    []
  );

  const setSelectedAnchor = useCallback(
    (
      next:
        | SelectedAnchorRef
        | null
        | ((prev: SelectedAnchorRef | null) => SelectedAnchorRef | null)
    ) => {
      setSelectedAnchorsState((prev) => {
        const prevPrimary = prev.length > 0 ? prev[prev.length - 1] : null;
        const value = typeof next === "function" ? next(prevPrimary) : next;
        return value ? [value] : [];
      });
      setSelectedHandle(null);
    },
    []
  );

  const [defaultStyle, setDefaultStyle] = useState<ShapeStyle>(() => createDefaultStyle());
  const [defaultFillGradient, setDefaultFillGradient] = useState<FillGradient | null>(null);
  const [defaultTextData, setDefaultTextData] = useState<TextData>(() =>
    createDefaultTextData(120, 120, "Lorem ipsum")
  );
  const [colorTarget, setColorTargetState] = useState<ColorTarget>("fill");
  const setColorTarget = useCallback((t: ColorTarget) => {
    setColorTargetState(t);
    // Explicitly choosing Fill / Stroke returns swatches to solid color editing.
    setGradientStopColorArmed(false);
  }, []);
  const [initialSwatchState] = useState(() => loadSwatchLibraryState());
  const [swatchLibraries, setSwatchLibraries] = useState<SwatchLibrary[]>(initialSwatchState.libraries);
  const [activeSwatchLibraryId, setActiveSwatchLibraryIdState] = useState<string>(initialSwatchState.activeLibraryId);
  const activeSwatchLibrary = useMemo(
    () => swatchLibraries.find((l) => l.id === activeSwatchLibraryId) ?? swatchLibraries[0],
    [swatchLibraries, activeSwatchLibraryId]
  );
  const customSwatches = activeSwatchLibrary?.swatches ?? [];

  const [viewport, setViewport] = useState<ViewportState>({ panX: 120, panY: 40, zoom: 0.65 });
  const [stylusDetected, setStylusDetected] = useState(false);

  // Tool & surface options
  const [penOnlyDraw, setPenOnlyDraw] = useState(false);
  const [twoFingerTapUndo, setTwoFingerTapUndoState] = useState<boolean>(() => loadTwoFingerTapUndoEnabled());
  const setTwoFingerTapUndo = useCallback((enabled: boolean) => {
    setTwoFingerTapUndoState(enabled);
    saveTwoFingerTapUndoEnabled(enabled);
  }, []);
  const [comfortableUi, setComfortableUiState] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("lumina:comfortableUi") === "true";
    } catch {
      return false;
    }
  });
  const setComfortableUi = useCallback((enabled: boolean) => {
    setComfortableUiState(enabled);
    try {
      window.localStorage.setItem("lumina:comfortableUi", enabled ? "true" : "false");
    } catch {
      // ignore
    }
  }, []);
  const [tabletQuickBar, setTabletQuickBarState] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("lumina:tabletQuickBar") === "true";
    } catch {
      return false;
    }
  });
  const setTabletQuickBar = useCallback((enabled: boolean) => {
    setTabletQuickBarState(enabled);
    try {
      window.localStorage.setItem("lumina:tabletQuickBar", enabled ? "true" : "false");
    } catch {
      // ignore
    }
  }, []);
  const [bitmapEyedropperScope, setBitmapEyedropperScope] = useState<"all" | "notebook">("all");
  const [pencilSmoothing, setPencilSmoothing] = useState(7);
  const [showGrid, setShowGrid] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(false);
  const [smartGuides, setSmartGuides] = useState(true);
  const [showRulers, setShowRulers] = useState(true);
  const [showUserGuides, setShowUserGuides] = useState(true);
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);
  const [recoveryDraft, setRecoveryDraft] = useState<RecoveryDraft | null>(() => loadRecoveryDraft());
  const [outlineView, setOutlineView] = useState(false);
  const [statusMessage, setStatusMessage] = useState("Ready — LUMINA");
  const [offsetPreviewPaths, setOffsetPreviewPaths] = useState<VectorPath[]>([]);
  const [selectSimilarMode, setSelectSimilarMode] = useState<SelectSimilarMode>("fillAndStroke");
  // Phase 2: Bitmap Design Studio state
  const [studioMode, setStudioModeRaw] = useState<StudioMode>("vector");
  const [activeBitmapTool, setActiveBitmapTool] = useState<BitmapToolId>("bitmap-brush");
  // Bitmap Studio foreground / background colors (independent of vector Fill / Stroke).
  const [bitmapForegroundColor, setBitmapForegroundColorState] = useState<string>(DEFAULT_BITMAP_FOREGROUND);
  const [bitmapBackgroundColor, setBitmapBackgroundColorState] = useState<string>(DEFAULT_BITMAP_BACKGROUND);
  const bitmapColorsRef = useRef({
    foreground: DEFAULT_BITMAP_FOREGROUND,
    background: DEFAULT_BITMAP_BACKGROUND
  });
  bitmapColorsRef.current = {
    foreground: bitmapForegroundColor,
    background: bitmapBackgroundColor
  };
  const [bitmapTypeSettings, setBitmapTypeSettings] = useState<BitmapTypeSettings>({
    fontFamily: "sans",
    fontSize: 48,
    fontWeight: "normal",
    fontStyle: "normal",
    align: "left"
  });
  const [activeBitmapNotebookId, setActiveBitmapNotebookId] = useState<string | null>(null);
  const [bitmapBrush, setBitmapBrush] = useState<BitmapBrushSettings>({
    presetId: "hard-round",
    size: 18,
    hardness: 1.0,
    opacity: 1,
    angle: 0,
    pressureEnabled: true,
    pressureSize: true,
    pressureOpacity: false,
    pressureCurve: "linear",
    minSizeRatio: 0.15
  });
  const [bitmapEraser, setBitmapEraser] = useState<BitmapEraserSettings>({
    presetId: "hard-round",
    size: 24,
    hardness: 0.8,
    opacity: 1,
    angle: 0,
    pressureSize: false,
    pressureOpacity: false,
    pressureCurve: "linear",
    minSizeRatio: 0.15
  });
  const [bitmapFill, setBitmapFill] = useState<BitmapFillSettings>({
    tolerance: 24
  });
  const [bitmapWand, setBitmapWand] = useState<BitmapWandSettings>({
    tolerance: 32
  });
  const [bitmapMarquee, setBitmapMarquee] = useState<BitmapMarqueeSettings>({
    shape: "rect",
    feather: 0
  });
  const [bitmapClone, setBitmapClone] = useState<BitmapCloneSettings>({
    size: 28,
    hardness: 0.7,
    opacity: 1
  });
  const [bitmapCloneSource, setBitmapCloneSource] = useState<Vec2 | null>(null);
  const [bitmapRetouch, setBitmapRetouch] = useState<BitmapRetouchSettings>({
    mode: "smudge",
    size: 24,
    hardness: 0.5,
    strength: 0.5
  });
  const [bitmapCropRect, setBitmapCropRect] = useState<Rect | null>(null);
  const [editingBitmapMaskLayerId, setEditingBitmapMaskLayerId] = useState<string | null>(null);
  const [bitmapSymmetry, setBitmapSymmetry] = useState<BitmapSymmetrySettings>({
    mode: "off",
    radialSpokes: 6,
    centerX: 0.5,
    centerY: 0.5
  });
  const [bitmapSelection, setBitmapSelection] = useState<BitmapSelectionMask | null>(null);
  const [bitmapHudMessage, setBitmapHudMessage] = useState<string | null>(null);
  const bitmapHudTimerRef = useRef<number | null>(null);

  const doc = history.present;
  const gridSize = useMemo(
    () => getUnitGridConfig(doc.artboard.unit).minorStep,
    [doc.artboard.unit]
  );
  const isDirty = doc !== savedDoc;
  const markSaved = useCallback(() => {
    clearRecoveryDraft();
    setRecoveryDraft(null);
    setHistory((h) => {
      setSavedDoc(h.present);
      return h;
    });
  }, []);


  // Silent auto-recovery draft: debounce-save to localStorage while dirty
  useEffect(() => {
    if (!isDirty) return;
    const timer = window.setTimeout(() => {
      saveRecoveryDraft(doc);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [doc, isDirty]);

  const restoreRecoveryDraft = useCallback(() => {
    if (!recoveryDraft) return;
    const recovered = recoveryDraft.doc;
    clearRecoveryDraft();
    setRecoveryDraft(null);
    setHistory(createHistory(recovered));
    // Mark as dirty relative to a fresh baseline so user is reminded to save
    setSavedDoc(createStarterDocument());
    setSelectedPathIds(new Set());
    setSelectedAnchorsState([]);
    setSelectedHandle(null);
    setSelectedSegment(null);
    setSelectedMeshNodes([]);
    setEditingTextId(null);
    setStatusMessage(`Restored unsaved session "${recovered.name}"`);
  }, [recoveryDraft]);

  const dismissRecoveryDraft = useCallback(() => {
    clearRecoveryDraft();
    setRecoveryDraft(null);
  }, []);


  const commitDoc = useCallback((updater: (prev: DraftlineDocument) => DraftlineDocument, label?: string) => {
    setHistory((h) => pushHistory(h, updater(h.present), label ?? "Edit"));
  }, []);

  const previewDoc = useCallback((updater: (prev: DraftlineDocument) => DraftlineDocument) => {
    setHistory((h) => replacePresent(h, updater(h.present)));
  }, []);

  // User drag-out guides
  const addGuide = useCallback(
    (orientation: "horizontal" | "vertical", pos: number) => {
      const id = uid("guide");
      commitDoc((prev) => ({
        ...prev,
        guides: [...(prev.guides ?? []), { id, orientation, pos }]
      }));
      setShowUserGuides(true);
      setStatusMessage(`Added ${orientation} guide`);
      return id;
    },
    [commitDoc]
  );


  const moveGuide = useCallback(
    (id: string, pos: number, commit = true) => {
      const updater = (prev: DraftlineDocument): DraftlineDocument => ({
        ...prev,
        guides: (prev.guides ?? []).map((g) => (g.id === id ? { ...g, pos } : g))
      });
      if (commit) commitDoc(updater);
      else previewDoc(updater);
    },
    [commitDoc, previewDoc]
  );

  const removeGuide = useCallback(
    (id: string) => {
      commitDoc((prev) => ({
        ...prev,
        guides: (prev.guides ?? []).filter((g) => g.id !== id)
      }));
      setSelectedGuideId((prev) => (prev === id ? null : prev));
      setStatusMessage("Removed guide");
    },
    [commitDoc]
  );

  const clearGuides = useCallback(() => {
    commitDoc((prev) => ({ ...prev, guides: [] }));
    setSelectedGuideId(null);
    setStatusMessage("Cleared all guides");
  }, [commitDoc]);


  const setDocumentName = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      previewDoc((prev) => (prev.name === trimmed ? prev : { ...prev, name: trimmed }));
    },
    [previewDoc]
  );

  const pushSnapshot = useCallback((beforeDoc: DraftlineDocument, afterDoc: DraftlineDocument) => {
    setHistory((h) => pushHistory({ ...h, present: beforeDoc }, afterDoc));
  }, []);

  const undo = useCallback(() => {
    setHistory((h) => undoHistory(h));
    setSelectedAnchorsState([]);
    setSelectedHandle(null);
    setSelectedSegment(null);
    setSelectedMeshNodes([]);
    setEditingTextId(null);
  }, []);

  const redo = useCallback(() => {
    setHistory((h) => redoHistory(h));
    setSelectedAnchorsState([]);
    setSelectedHandle(null);
    setSelectedSegment(null);
    setSelectedMeshNodes([]);
    setEditingTextId(null);
  }, []);

  const historyEntries = useMemo(() => getHistoryEntries(history), [history]);

  const jumpToHistoryIndex = useCallback((index: number) => {
    setHistory((h) => jumpHistoryToIndex(h, index));
    setSelectedAnchor(null);
    setSelectedAnchorsState([]);
    setSelectedHandle(null);
    setSelectedSegment(null);
    setSelectedMeshNodes([]);
    setEditingTextId(null);
    setStatusMessage(`Jumped to history step #${index + 1}`);
  }, []);

  const toggleSmartGuides = useCallback(() => {
    setSmartGuides((prev) => {
      const next = !prev;
      setStatusMessage(next ? "Smart Guides ON (Ctrl+U)" : "Smart Guides OFF (Ctrl+U)");
      return next;
    });
  }, []);

  const toggleOutlineView = useCallback(() => {
    setOutlineView((prev) => {
      const next = !prev;
      setStatusMessage(next ? "Outline View ON (Ctrl+Y)" : "Preview View (Ctrl+Y)");
      return next;
    });
  }, []);

  const setDocumentUnit = useCallback(
    (unit: DisplayUnit) => {
      previewDoc((prev) =>
        prev.artboard.unit === unit
          ? prev
          : { ...prev, artboard: { ...prev.artboard, unit } }
      );
      setStatusMessage(`Measurement units set to ${unit === "in" ? "Inches (in)" : "Millimeters (mm)"}`);
    },
    [previewDoc]
  );

  const toggleDocumentUnit = useCallback(() => {
    setDocumentUnit(doc.artboard.unit === "in" ? "mm" : "in");
  }, [doc.artboard.unit, setDocumentUnit]);

  const loadDocument = useCallback((nextDoc: DraftlineDocument, msg?: string) => {
    clearRecoveryDraft();
    setRecoveryDraft(null);
    setHistory(createHistory(nextDoc));
    setSavedDoc(nextDoc);
    setSelectedPathIds(new Set());
    setSelectedAnchorsState([]);
    setSelectedHandle(null);
    setSelectedSegment(null);
    setSelectedMeshNodes([]);
    setEditingTextId(null);
    if (nextDoc.customSwatches && nextDoc.customSwatches.length > 0) {
      const incoming = nextDoc.customSwatches;
      setSwatchLibraries((prev) => {
        const next = prev.map((lib) => {
          if (lib.id !== DEFAULT_LIBRARY_ID) return lib;
          const existingHex = new Set(lib.swatches.map((s) => s.hex.toLowerCase() + "|" + s.name));
          const merged = [
            ...lib.swatches,
            ...incoming.filter((s) => !existingHex.has(s.hex.toLowerCase() + "|" + s.name))
          ];
          return { ...lib, swatches: merged };
        });
        saveSwatchLibraryState(next, activeSwatchLibraryId);
        return next;
      });
    }
    lastTransformRef.current = null;
    if (msg) setStatusMessage(msg);
  }, []);

  const newDocument = useCallback(
    (presetId?: string) => {
      // Keep the current artboard: a preset, or a custom-sized artboard at its current dimensions.
      const fresh =
        !presetId && doc.artboard.presetId === "custom"
          ? createStarterDocumentForArtboard(doc.artboard)
          : createStarterDocument(presetId ?? doc.artboard.presetId);
      fresh.artboard.unit = doc.artboard.unit;
      loadDocument(fresh, "Created new blank document");
      // A new document is not tied to any file on disk: the next Ctrl+S asks where to save.
      clearActiveFile();
    },
    // doc.artboard (not just presetId) so a resized custom artboard is kept at its current size.
    [doc.artboard, loadDocument]
  );

  const setArtboardPreset = useCallback(
    (presetId: string) => {
      if (presetId === "custom") {
        previewDoc((prev) => ({
          ...prev,
          artboard: {
            ...prev.artboard,
            presetId: "custom",
            name: `Custom ${formatUnit(prev.artboard.width, prev.artboard.unit)} × ${formatUnit(prev.artboard.height, prev.artboard.unit)}`,
            // Custom artboards use the saved custom DPI (100 by default), not the previous preset's DPI.
            dpi: loadCustomArtboardDpi()
          }
        }));
        setStatusMessage("Custom artboard selected — enter W, H and DPI then click Apply");
        return;
      }
      const preset = ARTBOARD_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      commitDoc((prev) => ({
        ...prev,
        artboard: {
          ...prev.artboard,
          presetId: preset.id,
          name: preset.label,
          width: preset.width,
          height: preset.height,
          dpi: preset.dpi
        }
      }));
      setStatusMessage(`Switched artboard to ${preset.label}`);
    },
    [commitDoc, previewDoc]
  );

  const setCustomArtboardSize = useCallback(
    (widthPx: number, heightPx: number, dpi?: number) => {
      const w = clamp(widthPx, 24, MAX_ARTBOARD_PX); // 0.25 in to 2,500 in (63,500 mm)
      const h = clamp(heightPx, 24, MAX_ARTBOARD_PX);
      const nextDpi =
        dpi !== undefined && Number.isFinite(dpi) ? saveCustomArtboardDpi(dpi) : undefined;
      commitDoc((prev) => {
        const u = prev.artboard.unit;
        return {
          ...prev,
          artboard: {
            ...prev.artboard,
            presetId: "custom",
            name: `Custom ${formatUnit(w, u)} × ${formatUnit(h, u)}`,
            width: w,
            height: h,
            ...(nextDpi !== undefined ? { dpi: nextDpi } : {})
          }
        };
      });
      setStatusMessage(
        `Custom artboard applied: ${formatUnit(w, doc.artboard.unit)} × ${formatUnit(h, doc.artboard.unit)}${
          nextDpi !== undefined ? ` @ ${nextDpi} DPI` : ""
        }`
      );
    },
    [commitDoc, doc.artboard.unit]
  );

  const addPath = useCallback(
    (path: VectorPath, selectNew = true) => {
      commitDoc((prev) => ({
        ...prev,
        paths: [...prev.paths, path]
      }));
      if (selectNew) {
        setSelectedPathIds(new Set([path.id]));
        setSelectedAnchor(null);
      }
    },
    [commitDoc, setSelectedAnchor]
  );

  const selectedPaths = useMemo(
    () => doc.paths.filter((p) => selectedPathIds.has(p.id)),
    [doc.paths, selectedPathIds]
  );

  const selectedTextPath = useMemo(
    () => selectedPaths.find((p) => p.kind === "text" && p.text) ?? null,
    [selectedPaths]
  );

  const activeTextData: TextData = selectedTextPath?.text ?? defaultTextData;

  const canGroup = useMemo(
    () => canGroupSelection(doc.paths, selectedPathIds),
    [doc.paths, selectedPathIds]
  );

  const canUngroup = useMemo(
    () => canUngroupSelection(doc.paths, selectedPathIds),
    [doc.paths, selectedPathIds]
  );

  const canClipMask = useMemo(
    () => canMakeClippingMask(doc.paths, selectedPathIds),
    [doc.paths, selectedPathIds]
  );

  const canReleaseClipMask = useMemo(
    () => canReleaseClippingMask(doc.paths, selectedPathIds),
    [doc.paths, selectedPathIds]
  );

  const canCompound = useMemo(
    () => canMakeCompoundPath(doc.paths, selectedPathIds),
    [doc.paths, selectedPathIds]
  );

  const canReleaseCompound = useMemo(
    () => canReleaseCompoundPath(doc.paths, selectedPathIds),
    [doc.paths, selectedPathIds]
  );

  const activeStyle: ShapeStyle = selectedPaths.length > 0 ? selectedPaths[0].style : defaultStyle;

  /** Current color displayed in the Color Picker (selected mesh node if active, else Fill or Stroke). */
  const activePickedColor = useMemo(() => {
    if (activeTool === "mesh" && selectedMeshNodes.length > 0) {
      const ref = selectedMeshNodes[selectedMeshNodes.length - 1];
      const p = doc.paths.find((x) => x.id === ref.pathId);
      const node = p?.mesh?.nodes.find((n) => n.id === ref.nodeId);
      if (node) return node.color;
    }
    return colorTarget === "fill"
      ? activeStyle.fill ?? "#a855f7"
      : activeStyle.stroke ?? "#2ef2d6";
  }, [activeStyle.fill, activeStyle.stroke, activeTool, colorTarget, doc.paths, selectedMeshNodes]);

  const updateSelectedStyle = useCallback(
    (patch: Partial<ShapeStyle>) => {
      setDefaultStyle((prev) => ({ ...prev, ...patch }));
      if (patch.fill !== undefined) setDefaultFillGradient(null);
      if (selectedPathIds.size === 0) return;
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) => {
          if (!selectedPathIds.has(p.id) || p.locked) return p;
          const next: VectorPath = { ...p, style: { ...p.style, ...patch } };
          if (patch.fill !== undefined) {
            next.fillGradient = null;
          }
          return next;
        })
      }));
    },
    [commitDoc, selectedPathIds]
  );

  // Gradient stop currently acting as the color target, if any.
  const gradientStopColorTarget = useMemo(() => {
    if (!gradientStopColorArmed || !selectedGradientStopId || colorTarget !== "fill") return null;
    const primary = selectedPaths.find((p) => !p.locked && p.kind !== "text" && p.fillGradient);
    if (!primary?.fillGradient) return null;
    const stop = primary.fillGradient.stops.find((st) => st.id === selectedGradientStopId);
    if (!stop) return null;
    return { pathId: primary.id, stop };
  }, [colorTarget, gradientStopColorArmed, selectedGradientStopId, selectedPaths]);

  const applySwatchColor = useCallback(
    (color: string | null) => {
      // Gradient stop color target: recolor the selected gradient stop instead of the solid fill.
      if (gradientStopColorTarget) {
        if (!color) {
          setStatusMessage("Gradient stops need a color — use the stop Opacity slider for transparency");
          return;
        }
        const { stop } = gradientStopColorTarget;
        commitDoc((prev) => ({
          ...prev,
          paths: prev.paths.map((p) => {
            if (!selectedPathIds.has(p.id) || p.locked || !p.fillGradient) return p;
            let targetId: string | null = p.fillGradient.stops.some((st) => st.id === stop.id) ? stop.id : null;
            if (!targetId) {
              // Other selected gradient objects: recolor the stop nearest the same position.
              let best = Infinity;
              for (const st of p.fillGradient.stops) {
                const d = Math.abs(st.offset - stop.offset);
                if (d < best) {
                  best = d;
                  targetId = st.id;
                }
              }
            }
            if (!targetId) return p;
            return {
              ...p,
              fillGradient: {
                ...p.fillGradient,
                stops: p.fillGradient.stops.map((st) => (st.id === targetId ? { ...st, color } : st))
              }
            };
          })
        }));
        setStatusMessage(`Gradient stop at ${Math.round(stop.offset * 100)}% → ${color}`);
        return;
      }
      // If Mesh tool is active and mesh nodes are selected, color those mesh nodes directly
      if (color && activeTool === "mesh" && selectedMeshNodes.length > 0) {
        const byPath = new Map<string, Set<string>>();
        for (const ref of selectedMeshNodes) {
          let set = byPath.get(ref.pathId);
          if (!set) {
            set = new Set();
            byPath.set(ref.pathId, set);
          }
          set.add(ref.nodeId);
        }
        commitDoc((prev) => ({
          ...prev,
          paths: prev.paths.map((p) => {
            const nodeSet = byPath.get(p.id);
            if (!nodeSet || !p.mesh || p.locked) return p;
            return { ...p, mesh: setMeshNodeColors(p.mesh, nodeSet, color) };
          })
        }));
        setStatusMessage(`Colored ${selectedMeshNodes.length} mesh node(s) ${color}`);
        return;
      }

      if (colorTarget === "fill") {
        updateSelectedStyle({ fill: color });
      } else {
        updateSelectedStyle({ stroke: color });
      }
    },
    [activeTool, colorTarget, commitDoc, gradientStopColorTarget, selectedMeshNodes, selectedPathIds, updateSelectedStyle]
  );


  const applyFillGradient = useCallback(
    (gradient: FillGradient) => {
      const clonedDefault = cloneFillGradient(gradient);
      setDefaultFillGradient(clonedDefault);
      if (selectedPathIds.size === 0) {
        setStatusMessage("Active fill default set to custom gradient");
        return;
      }
      commitDoc((prev) => {
        const targets = prev.paths.filter(
          (p) => selectedPathIds.has(p.id) && !p.locked && p.kind !== "text"
        );
        if (targets.length > 1) {
          const combined = getCombinedBounds(targets);
          if (combined) {
            const { start, end } = gradientPointsToWorld(gradient, combined);
            return {
              ...prev,
              paths: applyWorldGradientToPaths(prev.paths, selectedPathIds, gradient, start, end)
            };
          }
        }
        return {
          ...prev,
          paths: prev.paths.map((p) => {
            if (!selectedPathIds.has(p.id) || p.locked || p.kind === "text") return p;
            return {
              ...p,
              fillGradient: cloneFillGradient(gradient),
              mesh: undefined
            };
          })
        };
      });
      setStatusMessage("Applied gradient swatch to selection");
    },
    [commitDoc, selectedPathIds]
  );

  const sampleAppearanceFromPath = useCallback(
    (source: VectorPath) => {
      const clonedStyle = cloneShapeStyle(source.style);
      const clonedGrad = cloneFillGradient(source.fillGradient);
      setDefaultStyle(clonedStyle);
      setDefaultFillGradient(clonedGrad);
      if (selectedPathIds.size > 0) {
        commitDoc((prev) => applyAppearanceToDocument(prev, selectedPathIds, source));
      }
      const fillLabel = clonedGrad
        ? `${clonedGrad.type} gradient`
        : clonedStyle.fill ?? "None";
      const strokeLabel = clonedStyle.stroke
        ? `${clonedStyle.stroke} (${formatUnit(clonedStyle.strokeWidth, doc.artboard.unit)})`
        : "None";
      setStatusMessage(
        selectedPathIds.size > 0
          ? `Eyedropper copied appearance from "${source.name}" — Fill: ${fillLabel}, Stroke: ${strokeLabel}`
          : `Eyedropper sampled defaults from "${source.name}" — Fill: ${fillLabel}, Stroke: ${strokeLabel}`
      );
    },
    [commitDoc, doc.artboard.unit, selectedPathIds]
  );

  const swapFillStroke = useCallback(() => {
    const nextFill = activeStyle.stroke;
    const nextStroke = activeStyle.fill;
    updateSelectedStyle({ fill: nextFill, stroke: nextStroke });
  }, [activeStyle.fill, activeStyle.stroke, updateSelectedStyle]);

  // --- Swatch Libraries & Editable Swatches ---
  const setActiveSwatchLibraryId = useCallback(
    (id: string) => {
      setActiveSwatchLibraryIdState(id);
      setSwatchLibraries((libs) => {
        saveSwatchLibraryState(libs, id);
        return libs;
      });
    },
    []
  );

  const addCustomSwatch = useCallback(
    (hex: string, name?: string, gradient?: FillGradient | null, code?: string) => {
      const norm = normalizeHex(hex) ?? (gradient?.stops[0]?.color ? normalizeHex(gradient.stops[0].color) : null);
      if (!norm) return;
      const clonedGrad = gradient ? cloneFillGradient(gradient) ?? undefined : undefined;
      const label = name?.trim() || (clonedGrad ? "Custom Gradient" : norm.toUpperCase());
      const cleanCode = code?.trim() || undefined;
      setSwatchLibraries((prev) => {
        const nextLibs = prev.map((lib) => {
          if (lib.id !== activeSwatchLibraryId) return lib;
          if (
            !clonedGrad &&
            !name?.trim() &&
            !cleanCode &&
            lib.swatches.some((s) => !s.gradient && s.hex.toLowerCase() === norm)
          ) {
            return lib;
          }
          const added: CustomSwatch = {
            id: uid("sw"),
            name: label,
            hex: norm,
            ...(cleanCode ? { code: cleanCode } : {}),
            ...(clonedGrad ? { gradient: clonedGrad } : {})
          };
          return { ...lib, swatches: [...lib.swatches, added] };
        });
        saveSwatchLibraryState(nextLibs, activeSwatchLibraryId);
        return nextLibs;
      });
      setStatusMessage(`Saved swatch "${label}"`);
    },
    [activeSwatchLibraryId]
  );

  const removeCustomSwatch = useCallback(
    (id: string) => {
      setSwatchLibraries((prev) => {
        const nextLibs = prev.map((lib) =>
          lib.id === activeSwatchLibraryId
            ? { ...lib, swatches: lib.swatches.filter((s) => s.id !== id) }
            : lib
        );
        saveSwatchLibraryState(nextLibs, activeSwatchLibraryId);
        return nextLibs;
      });
      setStatusMessage("Deleted swatch");
    },
    [activeSwatchLibraryId]
  );

  const resetDefaultSwatchLibrary = useCallback(() => {
    const freshDefault = createDefaultSwatchLibrary();
    setSwatchLibraries((prev) => {
      const hasDefault = prev.some((l) => l.id === DEFAULT_LIBRARY_ID);
      const nextLibs = hasDefault
        ? prev.map((l) => (l.id === DEFAULT_LIBRARY_ID ? freshDefault : l))
        : [freshDefault, ...prev];
      saveSwatchLibraryState(nextLibs, DEFAULT_LIBRARY_ID);
      return nextLibs;
    });
    setActiveSwatchLibraryIdState(DEFAULT_LIBRARY_ID);
    setStatusMessage("Reset Default swatches");
  }, []);

  const createSwatchLibrary = useCallback((name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const newLib: SwatchLibrary = {
      id: uid("swlib"),
      name: trimmed,
      swatches: [],
      builtIn: false
    };
    setSwatchLibraries((prev) => {
      const nextLibs = [...prev, newLib];
      saveSwatchLibraryState(nextLibs, newLib.id);
      return nextLibs;
    });
    setActiveSwatchLibraryIdState(newLib.id);
    setStatusMessage(`Created swatch library "${trimmed}"`);
  }, []);

  const importSwatchLibrary = useCallback(
    (filename: string, text: string): { ok: boolean; name?: string; count?: number; error?: string } => {
      try {
        const parsed = parseSwatchLibraryFile(filename, text);
        const newLib: SwatchLibrary = {
          id: uid("swlib"),
          name: parsed.name,
          swatches: parsed.swatches,
          builtIn: false
        };
        setSwatchLibraries((prev) => {
          const nextLibs = [...prev, newLib];
          saveSwatchLibraryState(nextLibs, newLib.id);
          return nextLibs;
        });
        setActiveSwatchLibraryIdState(newLib.id);
        setStatusMessage(`Imported "${parsed.name}" (${parsed.swatches.length} swatches)`);
        return { ok: true, name: parsed.name, count: parsed.swatches.length };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to import swatch library";
        setStatusMessage(msg);
        return { ok: false, error: msg };
      }
    },
    []
  );

  const deleteSwatchLibrary = useCallback((id: string) => {
    setSwatchLibraries((prev) => {
      const target = prev.find((l) => l.id === id);
      if (!target || target.builtIn) return prev;
      const nextLibs = prev.filter((l) => l.id !== id);
      const nextActive = nextLibs.some((l) => l.id === DEFAULT_LIBRARY_ID)
        ? DEFAULT_LIBRARY_ID
        : (nextLibs[0]?.id ?? DEFAULT_LIBRARY_ID);
      saveSwatchLibraryState(nextLibs, nextActive);
      setActiveSwatchLibraryIdState(nextActive);
      setStatusMessage(`Deleted library "${target.name}"`);
      return nextLibs;
    });
  }, []);

  // --- Typography & Convert to Outlines ---
  const updateSelectedText = useCallback(
    (patch: Partial<TextData>) => {
      setDefaultTextData((prev) => ({ ...prev, ...patch }));
      if (selectedPathIds.size === 0) return;
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) =>
          selectedPathIds.has(p.id) && !p.locked && p.kind === "text"
            ? updateTextPathData(p, patch)
            : p
        )
      }));
    },
    [commitDoc, selectedPathIds]
  );

  const convertSelectedTextToOutlines = useCallback(() => {
    const targets = doc.paths.filter(
      (p) => selectedPathIds.has(p.id) && !p.locked && p.kind === "text" && p.text
    );
    if (targets.length === 0) return;

    const outlinesById = new Map<string, VectorPath[]>();
    const newIds: string[] = [];
    for (const t of targets) {
      const outlines = convertTextToOutlines(t);
      outlinesById.set(t.id, outlines);
      for (const g of outlines) newIds.push(g.id);
    }

    commitDoc((prev) => {
      const nextPaths: VectorPath[] = [];
      for (const p of prev.paths) {
        const replacement = outlinesById.get(p.id);
        if (replacement) {
          nextPaths.push(...replacement);
        } else {
          nextPaths.push(p);
        }
      }
      return { ...prev, paths: nextPaths };
    });

    setEditingTextId(null);
    if (newIds.length > 0) {
      setSelectedPathIds(new Set(newIds));
      setSelectedAnchor(null);
      setStatusMessage(`Converted text to ${newIds.length} editable vector outline(s)`);
    }
  }, [commitDoc, doc.paths, selectedPathIds, setSelectedAnchor]);

  // --- Gradient Mesh Inspector Actions ---
  const initMeshOnSelected = useCallback(() => {
    const targets = doc.paths.filter(
      (p) => selectedPathIds.has(p.id) && !p.locked && p.kind !== "text" && p.closed
    );
    if (targets.length === 0) return;
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) =>
        selectedPathIds.has(p.id) && !p.locked && p.kind !== "text" && p.closed && !p.mesh
          ? { ...p, mesh: createGradientMesh(p, 3, 3) }
          : p
      )
    }));
    setStatusMessage("Initialized 3 × 3 Gradient Mesh");
  }, [commitDoc, doc.paths, selectedPathIds]);

  const addMeshRowToSelected = useCallback(() => {
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) =>
        selectedPathIds.has(p.id) && !p.locked && p.mesh
          ? { ...p, mesh: addMeshRow(p.mesh) }
          : p
      )
    }));
    setStatusMessage("Added Gradient Mesh row");
  }, [commitDoc, selectedPathIds]);

  const addMeshColToSelected = useCallback(() => {
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) =>
        selectedPathIds.has(p.id) && !p.locked && p.mesh
          ? { ...p, mesh: addMeshCol(p.mesh) }
          : p
      )
    }));
    setStatusMessage("Added Gradient Mesh column");
  }, [commitDoc, selectedPathIds]);

  const clearSelectedMesh = useCallback(() => {
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) =>
        selectedPathIds.has(p.id) && !p.locked && p.mesh
          ? { ...p, mesh: undefined }
          : p
      )
    }));
    setSelectedMeshNodes([]);
    setStatusMessage("Cleared Gradient Mesh");
  }, [commitDoc, selectedPathIds]);

  /** Delete the selected gradient stop (keeps at least 2 stops). Returns true if handled. */
  const deleteSelectedGradientStop = useCallback((): boolean => {
    if (!selectedGradientStopId) return false;
    const primary = selectedPaths.find((p) => !p.locked && p.kind !== "text" && p.fillGradient);
    const g = primary?.fillGradient;
    if (!primary || !g) return false;
    if (!g.stops.some((st) => st.id === selectedGradientStopId)) return false;
    const res = removeGradientStop(g, selectedGradientStopId);
    if (!res.removed) {
      setStatusMessage("A gradient needs at least 2 color stops");
      return true;
    }
    const removedStop = g.stops.find((st) => st.id === selectedGradientStopId);
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) => {
        if (!selectedPathIds.has(p.id) || p.locked || !p.fillGradient || p.fillGradient.stops.length <= 2) return p;
        let targetId: string | null = p.fillGradient.stops.some((st) => st.id === selectedGradientStopId)
          ? selectedGradientStopId
          : null;
        if (!targetId && removedStop) {
          let best = Infinity;
          for (const st of p.fillGradient.stops) {
            const d = Math.abs(st.offset - removedStop.offset);
            if (d < best) {
              best = d;
              targetId = st.id;
            }
          }
        }
        if (!targetId) return p;
        return {
          ...p,
          fillGradient: {
            ...p.fillGradient,
            stops: p.fillGradient.stops.filter((st) => st.id !== targetId)
          }
        };
      })
    }));
    setSelectedGradientStopId(res.nextSelectedId);
    setStatusMessage("Deleted gradient color stop");
    return true;
  }, [commitDoc, selectedGradientStopId, selectedPaths]);

  const selectGradientStop = useCallback((id: string | null, arm = true) => {
    setSelectedGradientStopId(id);
    setGradientStopColorArmed(Boolean(id) && arm);
  }, []);

  const deleteSelection = useCallback(() => {
    if (
      (activeTool === "directSelect" || activeTool === "anchorPoint") &&
      selectedHandle
    ) {
      commitDoc((prev) =>
        retractHandle(prev, selectedHandle)
      );
      setSelectedHandle(null);
      setStatusMessage("Retracted Bézier handle");
      return;
    }

    if (
      (activeTool === "directSelect" || activeTool === "anchorPoint") &&
      selectedAnchors.length > 0
    ) {
      const count = selectedAnchors.length;
      commitDoc((prev) => deleteSelectedAnchors(prev, selectedAnchors));
      setSelectedAnchorsState([]);
      setSelectedHandle(null);
      setSelectedSegment(null);
      setStatusMessage(`Deleted ${count === 1 ? "anchor point" : `${count} anchor points`}`);
      return;
    }

    if (selectedPathIds.size === 0) return;
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.filter((p) => !selectedPathIds.has(p.id) || p.locked)
    }));
    setSelectedPathIds(new Set());
    setSelectedAnchorsState([]);
    setSelectedHandle(null);
    setSelectedSegment(null);
    setSelectedMeshNodes([]);
    setEditingTextId(null);
    setStatusMessage("Deleted selection");
  }, [activeTool, commitDoc, selectedAnchors, selectedHandle, selectedPathIds]);


  /**
   * Mirror / Flip the selection (all selected objects together) around the combined
   * bounding-box center. With copy: true, mirrored duplicates are created and selected.
   * One undo step.
   */
  const flipSelectedPaths = useCallback(
    (axis: FlipAxis, options?: { copy?: boolean }) => {
      const targets = doc.paths.filter((p) => selectedPathIds.has(p.id) && !p.locked);
      if (targets.length === 0) return;
      const bounds = getSelectionBounds(targets);
      if (!bounds) return;
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const copy = Boolean(options?.copy);
      if (copy) {
        const clones = clonePathsPreservingGroups(targets, 0, 0).map((c) => flipPathAround(c, center, axis));
        const targetIds = new Set(targets.map((t) => t.id));
        commitDoc((prev) => {
          const next: VectorPath[] = [];
          for (const p of prev.paths) {
            next.push(p);
          }
          // Insert mirrored copies directly above the topmost selected object.
          let lastIdx = -1;
          next.forEach((p, i) => {
            if (targetIds.has(p.id)) lastIdx = i;
          });
          next.splice(lastIdx + 1, 0, ...clones);
          return { ...prev, paths: next };
        });
        setSelectedPathIds(new Set(clones.map((c) => c.id)));
      } else {
        const ids = new Set(targets.map((t) => t.id));
        commitDoc((prev) => ({
          ...prev,
          paths: prev.paths.map((p) => (ids.has(p.id) && !p.locked ? flipPathAround(p, center, axis) : p))
        }));
      }
      setSelectedAnchor(null);
      lastTransformRef.current = null;
      const label = axis === "horizontal" ? "Horizontal" : "Vertical";
      setStatusMessage(copy ? `Mirror Copy ${label}: ${targets.length} object(s)` : `Mirrored ${label}: ${targets.length} object(s)`);
    },
    [commitDoc, doc.paths, selectedPathIds, setSelectedAnchor]
  );

  /** Rotate the selection by ±90° around the combined bounding-box center. */
  const rotateSelectedBy = useCallback(
    (degrees: number) => {
      const targets = doc.paths.filter((p) => selectedPathIds.has(p.id) && !p.locked);
      if (targets.length === 0) return;
      const bounds = getSelectionBounds(targets);
      if (!bounds) return;
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const ids = new Set(targets.map((t) => t.id));
      const rad = (degrees * Math.PI) / 180;
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) => (ids.has(p.id) && !p.locked ? rotatePathAround(p, center, rad) : p))
      }));
      lastTransformRef.current = { kind: "rotate", angle: rad, duplicate: false };
      setStatusMessage(`Rotated ${degrees > 0 ? "90° clockwise" : "90° counter-clockwise"}`);
    },
    [commitDoc, doc.paths, selectedPathIds]
  );

  /** Arrange stacking order of the selection. */
  const arrangeSelection = useCallback(
    (mode: "front" | "forward" | "backward" | "back") => {
      if (selectedPathIds.size === 0) return;
      commitDoc((prev) => {
        const sel = (p: VectorPath) => selectedPathIds.has(p.id);
        const arr = prev.paths;
        let next: VectorPath[];
        if (mode === "front") {
          next = [...arr.filter((p) => !sel(p)), ...arr.filter(sel)];
        } else if (mode === "back") {
          next = [...arr.filter(sel), ...arr.filter((p) => !sel(p))];
        } else if (mode === "forward") {
          next = arr.slice();
          for (let i = next.length - 2; i >= 0; i--) {
            if (sel(next[i]) && !sel(next[i + 1])) {
              [next[i], next[i + 1]] = [next[i + 1], next[i]];
            }
          }
        } else {
          next = arr.slice();
          for (let i = 1; i < next.length; i++) {
            if (sel(next[i]) && !sel(next[i - 1])) {
              [next[i], next[i - 1]] = [next[i - 1], next[i]];
            }
          }
        }
        if (next.every((p, i) => p === arr[i])) return prev;
        return { ...prev, paths: next };
      });
      const labels = { front: "Brought to Front", forward: "Brought Forward", backward: "Sent Backward", back: "Sent to Back" };
      setStatusMessage(labels[mode]);
    },
    [commitDoc, selectedPathIds]
  );

  /** Lock all unlocked selected objects, or unlock them if every selected object is locked. */
  const toggleLockSelection = useCallback(() => {
    const sel = doc.paths.filter((p) => selectedPathIds.has(p.id));
    if (sel.length === 0) return;
    const lock = sel.some((p) => !p.locked);
    const ids = new Set(sel.map((p) => p.id));
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) => (ids.has(p.id) ? { ...p, locked: lock } : p))
    }));
    setStatusMessage(lock ? `Locked ${sel.length} object(s)` : `Unlocked ${sel.length} object(s)`);
  }, [commitDoc, doc.paths, selectedPathIds]);

  /** Illustrator-style Ctrl+2: lock all selected unlocked objects and deselect them. */
  const lockSelection = useCallback(() => {
    const sel = doc.paths.filter((p) => selectedPathIds.has(p.id) && !p.locked);
    if (sel.length === 0) {
      setStatusMessage("No unlocked objects selected to lock");
      return;
    }
    const ids = new Set(sel.map((p) => p.id));
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) => (ids.has(p.id) ? { ...p, locked: true } : p))
    }));
    setSelectedPathIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    setSelectedAnchor(null);
    setStatusMessage(`Locked ${sel.length} object${sel.length === 1 ? "" : "s"}`);
  }, [commitDoc, doc.paths, selectedPathIds, setSelectedAnchor]);

  /** Illustrator-style Ctrl+Alt+2: unlock all locked objects in the document. */
  const unlockAllPaths = useCallback(() => {
    const lockedCount = doc.paths.filter((p) => p.locked).length;
    if (lockedCount === 0) {
      setStatusMessage("No locked objects");
      return;
    }
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) => (p.locked ? { ...p, locked: false } : p))
    }));
    setStatusMessage(`Unlocked ${lockedCount} object${lockedCount === 1 ? "" : "s"}`);
  }, [commitDoc, doc.paths]);

  /** Ctrl+3: hide all currently selected visible objects and deselect them. */
  const hideSelection = useCallback(() => {
    const res = hideSelectedPaths(doc, selectedPathIds);
    if (!res) {
      setStatusMessage("No visible objects selected to hide");
      return;
    }
    commitDoc(() => res.doc);
    setSelectedPathIds((prev) => {
      const next = new Set(prev);
      for (const id of res.hiddenIds) next.delete(id);
      return next;
    });
    setSelectedAnchor(null);
    const n = res.hiddenIds.size;
    setStatusMessage("Hid " + n + " object" + (n === 1 ? "" : "s") + " (Ctrl+Alt+3 to show all)");
  }, [commitDoc, doc, selectedPathIds, setSelectedAnchor]);

  /** Ctrl+Alt+3: show / unhide every hidden object in the document. */
  const showAllPaths = useCallback(() => {
    const res = showAllHiddenPaths(doc);
    if (!res) {
      setStatusMessage("No hidden objects");
      return;
    }
    commitDoc(() => res.doc);
    setStatusMessage("Unhid " + res.count + " object" + (res.count === 1 ? "" : "s"));
  }, [commitDoc, doc]);

  /** Rename a Layers panel group folder (blank restores the default inferred name). */
  const renameGroup = useCallback(
    (groupId: string, name: string) => {
      commitDoc((prev) => renameGroupInDocument(prev, groupId, name));
    },
    [commitDoc]
  );

  const duplicateSelection = useCallback(() => {
    if (selectedPathIds.size === 0) return;
    const selectedUnlocked = doc.paths.filter((p) => selectedPathIds.has(p.id) && !p.locked);
    if (selectedUnlocked.length === 0) return;
    const clones = clonePathsPreservingGroups(
      selectedUnlocked,
      DEFAULT_DUPLICATE_OFFSET_PX,
      DEFAULT_DUPLICATE_OFFSET_PX
    );
    commitDoc((prev) => ({ ...prev, paths: [...prev.paths, ...clones] }));
    setSelectedPathIds(new Set(clones.map((c) => c.id)));
    setSelectedAnchor(null);
    lastTransformRef.current = {
      kind: "move",
      dx: DEFAULT_DUPLICATE_OFFSET_PX,
      dy: DEFAULT_DUPLICATE_OFFSET_PX,
      duplicate: true
    };
  }, [commitDoc, doc.paths, selectedPathIds, setSelectedAnchor]);

  const transformAgain = useCallback(() => {
    const result = applyTransformAgain(doc, selectedPathIds, lastTransformRef.current);
    if (!result) return;
    commitDoc(() => result.doc);
    setSelectedPathIds(result.selectedPathIds);
    setSelectedAnchor(null);
    setStatusMessage("Transform Again (Ctrl+D)");
  }, [commitDoc, doc, selectedPathIds, setSelectedAnchor]);

  const groupSelection = useCallback(() => {
    const res = groupSelectedPaths(doc, selectedPathIds);
    if (!res.groupId) return;
    commitDoc(() => res.doc);
    setSelectedPathIds(res.memberIds);
    setStatusMessage(`Grouped ${res.memberIds.size} objects (Ctrl+G)`);
  }, [commitDoc, doc, selectedPathIds]);

  const ungroupSelection = useCallback(() => {
    const res = ungroupSelectedPaths(doc, selectedPathIds);
    if (!res.ungrouped) return;
    commitDoc(() => res.doc);
    setStatusMessage("Ungrouped selection (Ctrl+Shift+G)");
  }, [commitDoc, doc, selectedPathIds]);

  const makeClippingMask = useCallback(() => {
    const res = buildClippingMask(doc, selectedPathIds);
    if (!res.clipGroupId) {
      setStatusMessage("Select 2+ objects with a vector path on top to make a Clipping Mask");
      return;
    }
    commitDoc(() => res.doc);
    setSelectedPathIds(res.memberIds);
    setSelectedAnchor(null);
    setStatusMessage(`Created Clipping Mask (${res.memberIds.size} objects)`);
  }, [commitDoc, doc, selectedPathIds]);

  const releaseClippingMask = useCallback(() => {
    const res = undoClippingMask(doc, selectedPathIds);
    if (!res.released) return;
    commitDoc(() => res.doc);
    setSelectedPathIds(res.releasedIds);
    setSelectedAnchor(null);
    setStatusMessage("Released Clipping Mask");
  }, [commitDoc, doc, selectedPathIds]);

  const makeCompoundPath = useCallback(() => {
    const res = buildCompoundPath(doc, selectedPathIds);
    if (!res.compoundId) {
      setStatusMessage("Select 2+ vector paths to create a Compound Path");
      return;
    }
    commitDoc(() => res.doc);
    setSelectedPathIds(new Set([res.compoundId]));
    setSelectedAnchor(null);
    setStatusMessage("Created Compound Path (Ctrl+8)");
  }, [commitDoc, doc, selectedPathIds]);

  const releaseCompoundPath = useCallback(() => {
    const res = undoCompoundPath(doc, selectedPathIds);
    if (!res.released) return;
    commitDoc(() => res.doc);
    setSelectedPathIds(res.releasedIds);
    setSelectedAnchor(null);
    setStatusMessage(`Released Compound Path into ${res.releasedIds.size} paths`);
  }, [commitDoc, doc, selectedPathIds]);

  const setFillGradientOnSelected = useCallback(
    (gradient: FillGradient | null, commit = true) => {
      if (selectedPathIds.size === 0) return;
      const updater = (prev: DraftlineDocument): DraftlineDocument => {
        if (!gradient) {
          return {
            ...prev,
            paths: prev.paths.map((p) => {
              if (!selectedPathIds.has(p.id) || p.locked || p.kind === "text") return p;
              return {
                ...p,
                fillGradient: null,
                style: {
                  ...p.style,
                  fill: p.style.fill ?? p.fillGradient?.stops[0]?.color ?? "#2ef2d6"
                }
              };
            })
          };
        }

        const targets = prev.paths.filter(
          (p) => selectedPathIds.has(p.id) && !p.locked && p.kind !== "text"
        );
        if (targets.length > 1) {
          const primary = targets.find((p) => p.fillGradient) ?? targets[0];
          const prevG = primary?.fillGradient;
          const allHaveGrad = targets.every((p) => Boolean(p.fillGradient));
          // If only stops/type changed while coords match primary's existing coords, preserve each member's mapped coords!
          const coordsUnchanged =
            allHaveGrad &&
            prevG &&
            Math.abs(prevG.x1 - gradient.x1) < 1e-4 &&
            Math.abs(prevG.y1 - gradient.y1) < 1e-4 &&
            Math.abs(prevG.x2 - gradient.x2) < 1e-4 &&
            Math.abs(prevG.y2 - gradient.y2) < 1e-4;
          if (coordsUnchanged) {
            return {
              ...prev,
              paths: prev.paths.map((p) => {
                if (!selectedPathIds.has(p.id) || p.locked || p.kind === "text" || !p.fillGradient) return p;
                return {
                  ...p,
                  fillGradient: {
                    ...p.fillGradient,
                    type: gradient.type,
                    stops: gradient.stops.map((s) => ({ ...s }))
                  },
                  mesh: undefined
                };
              })
            };
          }
          // Otherwise map the gradient continuously across the combined bounds of the group/selection
          const combined = getCombinedBounds(targets);
          if (combined) {
            const { start, end } = gradientPointsToWorld(gradient, combined);
            return {
              ...prev,
              paths: applyWorldGradientToPaths(prev.paths, selectedPathIds, gradient, start, end)
            };
          }
        }

        return {
          ...prev,
          paths: prev.paths.map((p) => {
            if (!selectedPathIds.has(p.id) || p.locked || p.kind === "text") return p;
            return {
              ...p,
              fillGradient: {
                ...gradient,
                stops: gradient.stops.map((s) => ({ ...s }))
              },
              mesh: undefined
            };
          })
        };
      };
      if (commit) {
        commitDoc(updater);
      } else {
        previewDoc(updater);
      }
    },
    [commitDoc, previewDoc, selectedPathIds]
  );

  const selectAll = useCallback(() => {
    const ids = doc.paths.filter((p) => p.visible && !p.locked).map((p) => p.id);
    setSelectedPathIds(new Set(ids));
    setSelectedAnchor(null);
  }, [doc.paths, setSelectedAnchor]);

  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      if (
        (activeTool === "directSelect" || activeTool === "anchorPoint") &&
        selectedAnchors.length > 0
      ) {
        commitDoc((prev) => translateSelectedAnchors(prev, selectedAnchors, dx, dy));
        return;
      }
      if (selectedPathIds.size === 0) return;
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) =>
          selectedPathIds.has(p.id) && !p.locked ? translatePath(p, dx, dy) : p
        )
      }));
      lastTransformRef.current = { kind: "move", dx, dy, duplicate: false };
    },
    [activeTool, commitDoc, selectedAnchors, selectedPathIds]
  );

  const convertSelectedToPath = useCallback(() => {
    if (selectedPathIds.size === 0) return;
    const hasText = doc.paths.some((p) => selectedPathIds.has(p.id) && !p.locked && p.kind === "text");
    if (hasText) {
      convertSelectedTextToOutlines();
      return;
    }
    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) =>
        selectedPathIds.has(p.id) && !p.locked ? { ...p, kind: "path" } : p
      )
    }));
    setStatusMessage("Converted selection to editable Bézier path");
  }, [commitDoc, convertSelectedTextToOutlines, doc.paths, selectedPathIds]);

  const toggleSelectedAnchorMode = useCallback(() => {
    if (selectedAnchors.length === 0) return;
    commitDoc((prev) => toggleAnchorsSmoothCorner(prev, selectedAnchors));
  }, [commitDoc, selectedAnchors]);

  // Layer actions
  const togglePathVisibility = useCallback(
    (id: string) => {
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) => (p.id === id ? { ...p, visible: !p.visible } : p))
      }));
    },
    [commitDoc]
  );

  const togglePathLock = useCallback(
    (id: string) => {
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) => (p.id === id ? { ...p, locked: !p.locked } : p))
      }));
    },
    [commitDoc]
  );

  const renamePath = useCallback(
    (id: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) => (p.id === id ? { ...p, name: trimmed } : p))
      }));
    },
    [commitDoc]
  );

  const reorderPath = useCallback(
    (id: string, direction: "up" | "down") => {
      commitDoc((prev) => {
        const idx = prev.paths.findIndex((p) => p.id === id);
        if (idx === -1) return prev;
        const target = direction === "up" ? idx + 1 : idx - 1;
        if (target < 0 || target >= prev.paths.length) return prev;
        const next = prev.paths.slice();
        const [item] = next.splice(idx, 1);
        next.splice(target, 0, item);
        return { ...prev, paths: next };
      });
    },
    [commitDoc]
  );

  const movePathsToTarget = useCallback(
    (movingIds: string[], targetPathId: string, position: "above" | "below") => {
      if (movingIds.length === 0) return;
      const idSet = new Set(movingIds);
      commitDoc((prev) => {
        const next = reorderPathsInDocument(prev.paths, idSet, targetPathId, position);
        if (next === prev.paths) return prev;
        return { ...prev, paths: next };
      });
    },
    [commitDoc]
  );

  const setPathsVisibility = useCallback(
    (ids: string[], visible: boolean) => {
      const idSet = new Set(ids);
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) => (idSet.has(p.id) ? { ...p, visible } : p))
      }));
    },
    [commitDoc]
  );

  const setPathsLock = useCallback(
    (ids: string[], locked: boolean) => {
      const idSet = new Set(ids);
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.map((p) => (idSet.has(p.id) ? { ...p, locked } : p))
      }));
      if (locked) {
        setSelectedPathIds((prev) => {
          const next = new Set(prev);
          for (const id of ids) next.delete(id);
          return next;
        });
      }
    },
    [commitDoc]
  );

  const deletePathById = useCallback(
    (id: string) => {
      commitDoc((prev) => ({
        ...prev,
        paths: prev.paths.filter((p) => p.id !== id)
      }));
      setSelectedPathIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    },
    [commitDoc]
  );

  const applyArtboardRect = useCallback(
    (rect: Rect) => {
      const w = clamp(rect.width, 24, MAX_ARTBOARD_PX);
      const h = clamp(rect.height, 24, MAX_ARTBOARD_PX);
      const dx = -rect.x;
      const dy = -rect.y;
      commitDoc((prev) => {
        const u = prev.artboard.unit;
        const shiftedPaths =
          Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4
            ? prev.paths.map((p) => translatePath(p, dx, dy))
            : prev.paths;
        return {
          ...prev,
          artboard: {
            ...prev.artboard,
            presetId: "custom",
            name: `Custom ${formatUnit(w, u)} × ${formatUnit(h, u)}`,
            width: w,
            height: h
          },
          paths: shiftedPaths
        };
      });
      setStatusMessage(
        `Artboard adjusted: ${formatUnit(w, doc.artboard.unit)} × ${formatUnit(h, doc.artboard.unit)}`
      );
    },
    [commitDoc, doc.artboard.unit]
  );


  const importPaths = useCallback(
    (parsed: VectorPath[], sourceName = "artwork") => {
      if (parsed.length === 0) {
        setStatusMessage(`No vector shapes found in ${sourceName}`);
        return 0;
      }
      const fitted = fitImportedPathsToArtboard(parsed, doc.artboard.width, doc.artboard.height);
      commitDoc((prev) => ({
        ...prev,
        paths: [...prev.paths, ...fitted]
      }));
      setSelectedPathIds(new Set(fitted.map((p) => p.id)));
      setSelectedAnchorsState([]);
      setSelectedHandle(null);
      setSelectedSegment(null);
      setStatusMessage(`Imported ${fitted.length} vector path${fitted.length === 1 ? "" : "s"} from ${sourceName}`);
      return fitted.length;
    },
    [commitDoc, doc.artboard.height, doc.artboard.width]
  );

  const importSvgText = useCallback(
    (svgText: string, sourceName = "SVG") => {
      const parsed = parseSvgToPaths(svgText);
      if (parsed.length === 0) {
        setStatusMessage(`No vector shapes found in ${sourceName}`);
        return 0;
      }
      const fitted = fitImportedPathsToArtboard(parsed, doc.artboard.width, doc.artboard.height);
      commitDoc((prev) => ({
        ...prev,
        paths: [...prev.paths, ...fitted]
      }));
      setSelectedPathIds(new Set(fitted.map((p) => p.id)));
      setSelectedAnchorsState([]);
      setSelectedHandle(null);
      setSelectedSegment(null);
      setStatusMessage(`Imported ${fitted.length} vector path${fitted.length === 1 ? "" : "s"} from ${sourceName}`);
      return fitted.length;
    },
    [commitDoc, doc.artboard.height, doc.artboard.width]
  );

  const runPathfinder = useCallback(
    (op: PathfinderOp) => {
      const result = applyPathfinderOperation(doc.paths, selectedPathIds, op);
      setStatusMessage(result.message);
      if (result.createdIds.length === 0) return;
      commitDoc((prev) => ({
        ...prev,
        paths: result.paths
      }));
      setSelectedPathIds(new Set(result.createdIds));
      setSelectedAnchorsState([]);
      setSelectedHandle(null);
      setSelectedSegment(null);
    },
    [commitDoc, doc.paths, selectedPathIds]
  );

  const applyOffsetPath = useCallback(
    (distancePx: number, options: OffsetPathOptions) => {
      const targets = doc.paths.filter((p) => selectedPathIds.has(p.id) && p.visible && !p.locked && p.kind !== "text");
      if (targets.length === 0) {
        setStatusMessage("Select one or more vector paths to offset");
        setOffsetPreviewPaths([]);
        return 0;
      }
      const created = offsetVectorPaths(targets, distancePx, options);
      setOffsetPreviewPaths([]);
      if (created.length === 0) {
        setStatusMessage("Offset collapsed path to empty geometry");
        return 0;
      }
      commitDoc((prev) => ({
        ...prev,
        paths: [...prev.paths, ...created]
      }));
      setSelectedPathIds(new Set(created.map((p) => p.id)));
      setSelectedAnchorsState([]);
      setSelectedHandle(null);
      setSelectedSegment(null);
      setStatusMessage(`Offset Path created ${created.length} path${created.length === 1 ? "" : "s"}`);
      return created.length;
    },
    [commitDoc, doc.paths, selectedPathIds]
  );

  const selectSimilar = useCallback(
    (overrideMode?: SelectSimilarMode) => {
      const mode = overrideMode ?? selectSimilarMode;
      if (selectedPathIds.size === 0) {
        setStatusMessage("Select a shape first to run Select Similar (Ctrl+Alt+A)");
        return 0;
      }
      const matched = findSimilarPathIds(doc.paths, selectedPathIds, mode);
      setSelectedPathIds(matched);
      setSelectedAnchorsState([]);
      setSelectedHandle(null);
      setSelectedSegment(null);
      setStatusMessage(`Select Similar (${mode}): ${matched.size} shape${matched.size === 1 ? "" : "s"} selected`);
      return matched.size;
    },
    [doc.paths, selectSimilarMode, selectedPathIds]
  );


  const alignUnitsNow = useMemo(
    () => buildAlignUnits(doc.paths, selectedPathIds),
    [doc.paths, selectedPathIds]
  );
  const keyAlignUnit = useMemo(
    () => resolveKeyUnit(alignUnitsNow, keyObjectId, selectionOrder),
    [alignUnitsNow, keyObjectId, selectionOrder]
  );
  const lastSelectedPathId = selectionOrder.length > 0 ? selectionOrder[selectionOrder.length - 1] : null;

  const cycleKeyObject = useCallback(() => {
    if (alignUnitsNow.length < 2) return;
    const idx = keyAlignUnit ? alignUnitsNow.findIndex((u) => u.key === keyAlignUnit.key) : -1;
    const nextUnit = alignUnitsNow[(idx + 1) % alignUnitsNow.length];
    setKeyObjectId(nextUnit.selectedIds[0] ?? nextUnit.pathIds[0] ?? null);
  }, [alignUnitsNow, keyAlignUnit]);

  /** Illustrator-style click-to-promote: clicking an already-selected object in a multi-selection makes it the Key Object. */
  const promoteKeyObject = useCallback(
    (pathId: string) => {
      const units = buildAlignUnits(doc.paths, selectedPathIds);
      if (units.length < 2) return false;
      const unit = units.find((u) => u.pathIds.includes(pathId) || u.selectedIds.includes(pathId));
      if (!unit) return false;
      const keyId = unit.selectedIds[0] ?? unit.pathIds[0] ?? pathId;
      setAlignTarget("keyObject");
      setKeyObjectId(keyId);
      setStatusMessage(`Key Object: ${unit.name}`);
      return true;
    },
    [doc.paths, selectedPathIds]
  );

  const alignSelectedPaths = useCallback(
    (op: AlignOp) => {
      const units = buildAlignUnits(doc.paths, selectedPathIds);
      if (units.length === 0) {
        setStatusMessage("Select an object to align");
        return;
      }
      if (alignTarget === "keyObject" && units.length < 2) {
        setStatusMessage("Key Object alignment needs 2+ objects");
        return;
      }
      const result = alignPaths(doc.paths, selectedPathIds, op, {
        target: alignTarget,
        artboard: { width: doc.artboard.width, height: doc.artboard.height },
        keyObjectId,
        selectionOrder: selectionOrderRef.current
      });
      const toArtboard = alignTarget === "artboard" || (alignTarget === "selection" && units.length === 1);
      const where = alignTarget === "keyObject" ? " to Key Object" : toArtboard ? " to Artboard" : "";
      const label = ALIGN_OP_LABELS[op];
      if (!result.moved) {
        setStatusMessage(label + where + ": already aligned");
        return;
      }
      commitDoc((prev) => ({ ...prev, paths: result.paths }));
      lastTransformRef.current = null;
      setStatusMessage(label + where);
    },
    [alignTarget, commitDoc, doc.artboard.height, doc.artboard.width, doc.paths, keyObjectId, selectedPathIds]
  );

  const distributeSelectedPaths = useCallback(
    (op: DistributeOp) => {
      const units = buildAlignUnits(doc.paths, selectedPathIds);
      if (units.length < 3) {
        setStatusMessage("Select 3+ objects to distribute");
        return;
      }
      const result = distributePaths(doc.paths, selectedPathIds, op);
      const label = DISTRIBUTE_OP_LABELS[op];
      if (!result.moved) {
        setStatusMessage(label + ": already distributed");
        return;
      }
      commitDoc((prev) => ({ ...prev, paths: result.paths }));
      lastTransformRef.current = null;
      setStatusMessage(label);
    },
    [commitDoc, doc.paths, selectedPathIds]
  );

  const fitArtboardToView = useCallback(
    (containerWidth: number, containerHeight: number, overrideW?: number, overrideH?: number) => {
      const abW = overrideW ?? doc.artboard.width;
      const abH = overrideH ?? doc.artboard.height;
      const pad = 64;
      const availW = Math.max(100, containerWidth - pad * 2);
      const availH = Math.max(100, containerHeight - pad * 2);
      const zoom = clamp(Math.min(availW / abW, availH / abH, 2), MIN_ZOOM, 16);
      const panX = (containerWidth - abW * zoom) / 2;
      const panY = (containerHeight - abH * zoom) / 2;
      setViewport({ panX, panY, zoom });
    },
    [doc.artboard.height, doc.artboard.width]
  );

  // --- Phase 2: Bitmap Design Studio actions ---
  const activeBitmapNotebook: BitmapNotebook | null = useMemo(() => {
    const map = doc.bitmapNotebooks;
    if (!map) return null;
    if (activeBitmapNotebookId && map[activeBitmapNotebookId]) {
      return map[activeBitmapNotebookId];
    }
    const firstPath = doc.paths.find((p) => p.kind === "bitmap-notebook" && p.bitmapNotebookId && map[p.bitmapNotebookId]);
    if (firstPath?.bitmapNotebookId) return map[firstPath.bitmapNotebookId] ?? null;
    const keys = Object.keys(map);
    return keys.length > 0 ? map[keys[0]] : null;
  }, [doc.bitmapNotebooks, doc.paths, activeBitmapNotebookId]);

  const activeBitmapNotebookPath: VectorPath | null = useMemo(() => {
    if (!activeBitmapNotebook) return null;
    return doc.paths.find((p) => p.kind === "bitmap-notebook" && p.bitmapNotebookId === activeBitmapNotebook.id) ?? null;
  }, [doc.paths, activeBitmapNotebook]);

  const createNewBitmapNotebook = useCallback(
    (opts?: {
      name?: string;
      pixelWidth?: number;
      pixelHeight?: number;
      boundsRect?: Rect;
      initialImageDataUrl?: string;
      switchToBitmap?: boolean;
    }) => {
      const existingCount = Object.keys(doc.bitmapNotebooks ?? {}).length;
      const targetDpi = doc.artboard.dpi || DEFAULT_BITMAP_DPI;
      const defaultPx = computeDefaultNotebookPixelSize(doc.artboard.width, doc.artboard.height, targetDpi);
      const pixelWidth = opts?.pixelWidth ?? defaultPx.pixelWidth;
      const pixelHeight = opts?.pixelHeight ?? defaultPx.pixelHeight;
      const nb = createBitmapNotebook({
        name: opts?.name?.trim() || `Notebook ${existingCount + 1}`,
        pixelWidth,
        pixelHeight,
        dpi: opts?.pixelWidth || opts?.pixelHeight ? targetDpi : defaultPx.effectiveDpi,
        initialImageDataUrl: opts?.initialImageDataUrl
      });
      const bounds: Rect = opts?.boundsRect ?? {
        x: 0,
        y: 0,
        width: doc.artboard.width,
        height: doc.artboard.height
      };
      const nbPath = createBitmapNotebookPath(nb, bounds);
      commitDoc((prev) => ({
        ...prev,
        paths: [...prev.paths, nbPath],
        bitmapNotebooks: {
          ...(prev.bitmapNotebooks ?? {}),
          [nb.id]: nb
        }
      }));
      setActiveBitmapNotebookId(nb.id);
      setSelectedPathIds(new Set([nbPath.id]));
      if (opts?.switchToBitmap) {
        setStudioModeRaw("bitmap");
      }
      setStatusMessage(`Created Bitmap Notebook "${nb.name}" (${pixelWidth}×${pixelHeight} px)`);
      return nb;
    },
    [doc.artboard.width, doc.artboard.height, doc.artboard.dpi, doc.bitmapNotebooks, commitDoc]
  );

  /**
   * Flatten Vectors to Bitmap: composite visible vector objects into a new Bitmap Notebook
   * covering the artboard at the chosen DPI, in one undoable step.
   */
  const flattenVectorsToBitmap = useCallback(
    (options: FlattenVectorsOptions): boolean => {
      if (countFlattenableVectors(doc) === 0) {
        setStatusMessage("Nothing to flatten — no visible vector objects on the artboard");
        return false;
      }
      const dpi = Number.isFinite(options.dpi) && options.dpi > 0 ? Math.round(options.dpi) : 100;
      let rendered: ReturnType<typeof renderVectorArtworkToCanvas>;
      try {
        rendered = renderVectorArtworkToCanvas(doc, dpi);
      } catch (err) {
        setStatusMessage(
          `Flatten failed: ${err instanceof Error ? err.message : String(err)}`
        );
        return false;
      }
      const imageDataUrl = rendered.canvas.toDataURL("image/png");
      const result = applyFlattenVectorsToBitmap(doc, { ...options, dpi }, {
        imageDataUrl,
        pixelWidth: rendered.spec.widthPx,
        pixelHeight: rendered.spec.heightPx
      });
      if (!result.notebookId) return false;
      const notebookId = result.notebookId;
      commitDoc(() => result.doc);
      setActiveBitmapNotebookId(notebookId);
      const n = result.flattenedCount;
      setStatusMessage(
        `Flattened ${n} vector object${n === 1 ? "" : "s"} to a Bitmap Notebook (${rendered.spec.widthPx}×${rendered.spec.heightPx} px @ ${rendered.spec.effectiveDpi} DPI) — originals ${
          options.keepOriginals ? "hidden & kept" : "removed"
        }`
      );
      return true;
    },
    [doc, commitDoc]
  );

  const importImageAsBitmapNotebook = useCallback(
    (dataUrl: string, pixelWidth: number, pixelHeight: number, name?: string) => {
      const abW = Math.max(1, doc.artboard.width);
      const abH = Math.max(1, doc.artboard.height);
      const scale = Math.min(abW / Math.max(1, pixelWidth), abH / Math.max(1, pixelHeight), 1);
      const drawW = Math.max(16, pixelWidth * scale);
      const drawH = Math.max(16, pixelHeight * scale);
      const boundsRect: Rect = {
        x: (abW - drawW) / 2,
        y: (abH - drawH) / 2,
        width: drawW,
        height: drawH
      };
      return createNewBitmapNotebook({
        name: name?.trim() || "Imported Image",
        pixelWidth: Math.max(1, Math.round(pixelWidth)),
        pixelHeight: Math.max(1, Math.round(pixelHeight)),
        boundsRect,
        initialImageDataUrl: dataUrl,
        switchToBitmap: true
      });
    },
    [doc.artboard.width, doc.artboard.height, createNewBitmapNotebook]
  );

  const setStudioMode = useCallback(
    (mode: StudioMode, targetNotebookId?: string) => {
      if (mode === "vector") {
        setStudioModeRaw("vector");
        if (activeBitmapNotebookPath) {
          setSelectedPathIds(new Set([activeBitmapNotebookPath.id]));
        }
        setStatusMessage("Switched to Vector Studio");
        return;
      }

      // Switching to Bitmap mode: pick target -> selected notebook -> existing active/first -> auto-create
      const map = doc.bitmapNotebooks ?? {};
      let chosenId: string | null = null;
      if (targetNotebookId && map[targetNotebookId]) {
        chosenId = targetNotebookId;
      } else {
        const selectedNbPath = doc.paths.find(
          (p) => selectedPathIds.has(p.id) && p.kind === "bitmap-notebook" && p.bitmapNotebookId && map[p.bitmapNotebookId]
        );
        if (selectedNbPath?.bitmapNotebookId) {
          chosenId = selectedNbPath.bitmapNotebookId;
        } else if (activeBitmapNotebookId && map[activeBitmapNotebookId]) {
          chosenId = activeBitmapNotebookId;
        } else {
          const firstPath = doc.paths.find(
            (p) => p.kind === "bitmap-notebook" && p.bitmapNotebookId && map[p.bitmapNotebookId]
          );
          chosenId = firstPath?.bitmapNotebookId ?? Object.keys(map)[0] ?? null;
        }
      }

      if (chosenId) {
        setActiveBitmapNotebookId(chosenId);
        const nbPath = doc.paths.find((p) => p.kind === "bitmap-notebook" && p.bitmapNotebookId === chosenId);
        if (nbPath) setSelectedPathIds(new Set([nbPath.id]));
        setStudioModeRaw("bitmap");
        setStatusMessage(`Bitmap Studio — editing "${map[chosenId].name}"`);
      } else {
        createNewBitmapNotebook({ switchToBitmap: true });
      }
    },
    [doc.bitmapNotebooks, doc.paths, selectedPathIds, activeBitmapNotebookId, activeBitmapNotebookPath, createNewBitmapNotebook]
  );

  const enterBitmapNotebook = useCallback(
    (notebookId: string) => {
      setStudioMode("bitmap", notebookId);
    },
    [setStudioMode]
  );

  const updateActiveBitmapNotebook = useCallback(
    (updater: (nb: BitmapNotebook) => BitmapNotebook, message?: string) => {
      const targetId = activeBitmapNotebook?.id;
      if (!targetId) return;
      invalidateNotebookComposite(targetId);
      commitDoc((prev) => {
        const current = prev.bitmapNotebooks?.[targetId];
        if (!current) return prev;
        const nextNb = updater(current);
        return {
          ...prev,
          bitmapNotebooks: {
            ...(prev.bitmapNotebooks ?? {}),
            [targetId]: nextNb
          }
        };
      });
      if (message) setStatusMessage(message);
    },
    [activeBitmapNotebook, commitDoc]
  );

  const commitBitmapLayerImage = useCallback(
    (notebookId: string, layerId: string, imageDataUrl: string, message?: string) => {
      invalidateNotebookComposite(notebookId);
      commitDoc((prev) => {
        const current = prev.bitmapNotebooks?.[notebookId];
        if (!current) return prev;
        const nextNb = updatePageLayer(current, layerId, { imageDataUrl });
        return {
          ...prev,
          bitmapNotebooks: {
            ...(prev.bitmapNotebooks ?? {}),
            [notebookId]: nextNb
          }
        };
      }, message ?? "Edit raster layer");
      if (message) setStatusMessage(message);
    },
    [commitDoc]
  );

  const commitBitmapLayerMask = useCallback(
    (notebookId: string, layerId: string, maskDataUrl: string, message?: string) => {
      invalidateNotebookComposite(notebookId);
      commitDoc((prev) => {
        const current = prev.bitmapNotebooks?.[notebookId];
        if (!current) return prev;
        const nextNb = updatePageLayer(current, layerId, { maskDataUrl, maskEnabled: true });
        return {
          ...prev,
          bitmapNotebooks: {
            ...(prev.bitmapNotebooks ?? {}),
            [notebookId]: nextNb
          }
        };
      }, message ?? "Edit layer mask");
      if (message) setStatusMessage(message);
    },
    [commitDoc]
  );

  const addBitmapPage = useCallback(
    (name?: string) => updateActiveBitmapNotebook((nb) => addNotebookPage(nb, name), "Added notebook page"),
    [updateActiveBitmapNotebook]
  );
  const switchBitmapPage = useCallback(
    (pageId: string) => updateActiveBitmapNotebook((nb) => switchNotebookPage(nb, pageId)),
    [updateActiveBitmapNotebook]
  );
  const renameBitmapPage = useCallback(
    (pageId: string, name: string) => updateActiveBitmapNotebook((nb) => renameNotebookPage(nb, pageId, name)),
    [updateActiveBitmapNotebook]
  );
  const duplicateBitmapPage = useCallback(
    (pageId: string) => updateActiveBitmapNotebook((nb) => duplicateNotebookPage(nb, pageId), "Duplicated notebook page"),
    [updateActiveBitmapNotebook]
  );
  const deleteBitmapPage = useCallback(
    (pageId: string) => updateActiveBitmapNotebook((nb) => deleteNotebookPage(nb, pageId), "Deleted notebook page"),
    [updateActiveBitmapNotebook]
  );

  const setBitmapForegroundColor = useCallback((hex: string) => {
    if (typeof hex === "string" && hex.trim()) setBitmapForegroundColorState(hex);
  }, []);
  const setBitmapBackgroundColor = useCallback((hex: string) => {
    if (typeof hex === "string" && hex.trim()) setBitmapBackgroundColorState(hex);
  }, []);
  const swapBitmapColors = useCallback(() => {
    const fg = bitmapColorsRef.current.foreground;
    const bg = bitmapColorsRef.current.background;
    bitmapColorsRef.current = { foreground: bg, background: fg };
    setBitmapForegroundColorState(bg);
    setBitmapBackgroundColorState(fg);
  }, []);
  const resetBitmapColors = useCallback(() => {
    const d = resetBitmapColorPair();
    bitmapColorsRef.current = d;
    setBitmapForegroundColorState(d.foreground);
    setBitmapBackgroundColorState(d.background);
    setStatusMessage("Reset bitmap colors to default (foreground dark, background white)");
  }, []);
  const updateBitmapTypeSettings = useCallback((patch: Partial<BitmapTypeSettings>) => {
    setBitmapTypeSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  /** Add a new raster layer with the given pixels to the active page of a notebook (single undo step). */
  const addBitmapLayerWithImage = useCallback(
    (notebookId: string, name: string, imageDataUrl: string, message?: string) => {
      commitDoc((prev) => {
        const nb = prev.bitmapNotebooks?.[notebookId];
        if (!nb) return prev;
        const next = addPageLayer(nb, name, imageDataUrl);
        return {
          ...prev,
          bitmapNotebooks: { ...(prev.bitmapNotebooks ?? {}), [notebookId]: next }
        };
      });
      invalidateNotebookComposite(notebookId);
      if (message) setStatusMessage(message);
    },
    [commitDoc]
  );

  const addBitmapLayer = useCallback(
    (name?: string) => updateActiveBitmapNotebook((nb) => addPageLayer(nb, name), "Added raster layer"),
    [updateActiveBitmapNotebook]
  );
  const deleteBitmapLayer = useCallback(
    (layerId: string) => updateActiveBitmapNotebook((nb) => deletePageLayer(nb, layerId), "Deleted raster layer"),
    [updateActiveBitmapNotebook]
  );
  const reorderBitmapLayer = useCallback(
    (layerId: string, toIndex: number) => updateActiveBitmapNotebook((nb) => reorderPageLayer(nb, layerId, toIndex)),
    [updateActiveBitmapNotebook]
  );
  const renameBitmapLayer = useCallback(
    (layerId: string, name: string) => updateActiveBitmapNotebook((nb) => renamePageLayer(nb, layerId, name)),
    [updateActiveBitmapNotebook]
  );
  const updateBitmapLayer = useCallback(
    (
      layerId: string,
      patch: Partial<Pick<BitmapLayer, "visible" | "locked" | "opacity" | "blendMode" | "imageDataUrl" | "name" | "layerStyles">>
    ) => updateActiveBitmapNotebook((nb) => updatePageLayer(nb, layerId, patch)),
    [updateActiveBitmapNotebook]
  );

  /** Live-preview layer style slider drags without spamming Undo history. */
  const previewBitmapLayerStyles = useCallback(
    (layerId: string, layerStyles: BitmapLayerStyles | undefined) => {
      if (!activeBitmapNotebook) return;
      const nbId = activeBitmapNotebook.id;
      setHistory((prev) => {
        const cur = prev.present.bitmapNotebooks?.[nbId];
        if (!cur) return prev;
        const nextNb = updatePageLayer(cur, layerId, { layerStyles });
        return {
          ...prev,
          present: {
            ...prev.present,
            bitmapNotebooks: {
              ...(prev.present.bitmapNotebooks ?? {}),
              [nbId]: nextNb
            }
          }
        };
      });
      invalidateNotebookComposite(nbId);
    },
    [activeBitmapNotebook]
  );

  /** Commit layer style changes as a single undoable history entry. */
  const commitBitmapLayerStyles = useCallback(
    (layerId: string, layerStyles: BitmapLayerStyles | undefined, label = "Update layer styles") => {
      updateActiveBitmapNotebook((nb) => updatePageLayer(nb, layerId, { layerStyles }), label);
    },
    [updateActiveBitmapNotebook]
  );
  const setActiveBitmapLayer = useCallback(
    (layerId: string) => {
      setEditingBitmapMaskLayerId((cur) => (cur === layerId ? cur : null));
      updateActiveBitmapNotebook((nb) => setActivePageLayer(nb, layerId));
    },
    [updateActiveBitmapNotebook]
  );

  const duplicateBitmapLayer = useCallback(
    (layerId: string) =>
      updateActiveBitmapNotebook((nb) => duplicatePageLayer(nb, layerId), "Duplicated raster layer"),
    [updateActiveBitmapNotebook]
  );

  const mergeBitmapLayerDown = useCallback(
    async (layerId: string) => {
      const nb = activeBitmapNotebook;
      if (!nb) return;
      const page = getActivePage(nb);
      const idx = page.layers.findIndex((l) => l.id === layerId);
      if (idx <= 0) return;
      const lower = page.layers[idx - 1];
      const upper = page.layers[idx];

      const canvas = document.createElement("canvas");
      canvas.width = nb.pixelWidth;
      canvas.height = nb.pixelHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const drawMasked = async (layer: typeof lower) => {
        if (!layer.visible || layer.opacity <= 0) return;
        const lc = await loadLayerToCanvas(nb, layer);
        if (layer.maskDataUrl && layer.maskEnabled !== false) {
          const mc = await loadLayerMaskToCanvas(nb, layer);
          const lctx = lc.getContext("2d");
          const mctx = mc.getContext("2d");
          if (lctx && mctx) {
            const ld = lctx.getImageData(0, 0, lc.width, lc.height);
            const md = mctx.getImageData(0, 0, mc.width, mc.height).data;
            for (let i = 0; i < ld.data.length; i += 4) {
              if (ld.data[i + 3] === 0) continue;
              const lum = (0.299 * md[i] + 0.587 * md[i + 1] + 0.114 * md[i + 2]) / 255;
              ld.data[i + 3] = Math.round(ld.data[i + 3] * lum);
            }
            lctx.putImageData(ld, 0, 0);
          }
        }
        const styled = hasActiveLayerStyles(layer.layerStyles)
          ? renderStyledBitmapLayer(lc, layer.layerStyles)
          : lc;
        ctx.save();
        ctx.globalAlpha = clamp(layer.opacity, 0, 1);
        ctx.globalCompositeOperation = layer.blendMode;
        ctx.drawImage(styled, 0, 0);
        ctx.restore();
      };

      await drawMasked(lower);
      await drawMasked(upper);
      const mergedUrl = canvas.toDataURL("image/png");
      primeBitmapLayerCache(mergedUrl, canvas, lower.id);
      commitDoc((prev) => {
        const cur = prev.bitmapNotebooks?.[nb.id];
        if (!cur) return prev;
        return {
          ...prev,
          bitmapNotebooks: {
            ...(prev.bitmapNotebooks ?? {}),
            [nb.id]: mergePageLayerDown(cur, layerId, mergedUrl)
          }
        };
      }, "Merge layer down");
      invalidateNotebookComposite(nb.id);
      setEditingBitmapMaskLayerId(null);
      setStatusMessage(`Merged "${upper.name}" down into "${lower.name}"`);
    },
    [activeBitmapNotebook, commitDoc]
  );

  const flattenBitmapLayers = useCallback(async () => {
    const nb = activeBitmapNotebook;
    if (!nb) return;
    const page = getActivePage(nb);
    if (page.layers.length <= 1) return;
    const comp = getNotebookCompositeCanvas(nb);
    const flatUrl = comp ? comp.toDataURL("image/png") : "";
    if (comp && flatUrl) primeBitmapLayerCache(flatUrl, comp);
    commitDoc((prev) => {
      const cur = prev.bitmapNotebooks?.[nb.id];
      if (!cur) return prev;
      return {
        ...prev,
        bitmapNotebooks: {
          ...(prev.bitmapNotebooks ?? {}),
          [nb.id]: flattenPageLayers(cur, flatUrl)
        }
      };
    }, "Flatten bitmap layers");
    invalidateNotebookComposite(nb.id);
    setEditingBitmapMaskLayerId(null);
    setStatusMessage("Flattened visible bitmap layers");
  }, [activeBitmapNotebook, commitDoc]);

  const addBitmapLayerMask = useCallback(
    (layerId: string) => {
      const nb = activeBitmapNotebook;
      if (!nb) return;
      let whiteMaskUrl = "";
      if (typeof document !== "undefined") {
        const c = document.createElement("canvas");
        c.width = nb.pixelWidth;
        c.height = nb.pixelHeight;
        const ctx = c.getContext("2d");
        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, c.width, c.height);
          whiteMaskUrl = c.toDataURL("image/png");
        }
      }
      commitDoc((prev) => {
        const cur = prev.bitmapNotebooks?.[nb.id];
        if (!cur) return prev;
        return {
          ...prev,
          bitmapNotebooks: {
            ...(prev.bitmapNotebooks ?? {}),
            [nb.id]: addLayerMask(cur, layerId, whiteMaskUrl)
          }
        };
      }, "Add layer mask");
      invalidateNotebookComposite(nb.id);
      setEditingBitmapMaskLayerId(layerId);
      setStatusMessage("Added layer mask — paint black to hide, white to reveal");
    },
    [activeBitmapNotebook, commitDoc]
  );

  const toggleBitmapLayerMask = useCallback(
    (layerId: string) => {
      updateActiveBitmapNotebook((nb) => toggleLayerMask(nb, layerId), "Toggled layer mask");
    },
    [updateActiveBitmapNotebook]
  );

  const deleteBitmapLayerMask = useCallback(
    (layerId: string) => {
      setEditingBitmapMaskLayerId((cur) => (cur === layerId ? null : cur));
      updateActiveBitmapNotebook((nb) => deleteLayerMask(nb, layerId), "Deleted layer mask");
    },
    [updateActiveBitmapNotebook]
  );

  const flipActiveBitmapLayer = useCallback(
    async (axis: "horizontal" | "vertical") => {
      const nb = activeBitmapNotebook;
      if (!nb) return;
      const layer = getActiveLayer(nb);
      if (layer.locked) {
        setStatusMessage(`Layer "${layer.name}" is locked`);
        return;
      }
      const work = await loadLayerToCanvas(nb, layer);
      const wctx = work.getContext("2d");
      if (!wctx) return;
      const img = wctx.getImageData(0, 0, work.width, work.height);
      const flipped = flipLayerRgba(img.data, work.width, work.height, axis);
      wctx.putImageData(new ImageData(new Uint8ClampedArray(flipped), work.width, work.height), 0, 0);
      commitBitmapLayerImage(
        nb.id,
        layer.id,
        work.toDataURL("image/png"),
        axis === "horizontal" ? "Flipped layer horizontally" : "Flipped layer vertically"
      );
    },
    [activeBitmapNotebook, commitBitmapLayerImage]
  );

  const alignActiveBitmapLayer = useCallback(
    async (op: "left" | "centerH" | "right" | "top" | "centerV" | "bottom") => {
      const nb = activeBitmapNotebook;
      if (!nb) return;
      const layer = getActiveLayer(nb);
      if (layer.locked) {
        setStatusMessage(`Layer "${layer.name}" is locked`);
        return;
      }
      const work = await loadLayerToCanvas(nb, layer);
      const wctx = work.getContext("2d");
      if (!wctx) return;
      const activeMask =
        bitmapSelection &&
        bitmapSelection.bounds &&
        bitmapSelection.width === nb.pixelWidth &&
        bitmapSelection.height === nb.pixelHeight
          ? bitmapSelection
          : null;
      const bounds = activeMask ? activeMask.bounds : computeLayerNonTransparentBounds(work);
      if (!bounds) {
        setStatusMessage("Nothing to align on the active raster layer");
        return;
      }
      const { dx, dy } = computeBitmapAlignDelta(bounds, nb.pixelWidth, nb.pixelHeight, op);
      if (dx === 0 && dy === 0) return;
      const img = wctx.getImageData(0, 0, work.width, work.height);
      let nextData: Uint8ClampedArray;
      if (activeMask) {
        const lifted = extractSelectedPixels(img.data, work.width, work.height, activeMask);
        nextData = compositeFloatingPixels(lifted.remaining, lifted.floating, work.width, work.height, dx, dy);
        const shiftedMask = translateSelectionMask(activeMask, dx, dy);
        setBitmapSelection(shiftedMask.bounds ? shiftedMask : null);
      } else {
        nextData = translateLayerRgba(img.data, work.width, work.height, dx, dy);
      }
      wctx.putImageData(new ImageData(new Uint8ClampedArray(nextData), work.width, work.height), 0, 0);
      commitBitmapLayerImage(nb.id, layer.id, work.toDataURL("image/png"), `Aligned bitmap layer (${op})`);
    },
    [activeBitmapNotebook, bitmapSelection, commitBitmapLayerImage]
  );

  const applyBitmapAdjustments = useCallback(
    async (params: BitmapAdjustmentParams) => {
      const nb = activeBitmapNotebook;
      if (!nb) return;
      const layer = getActiveLayer(nb);
      if (layer.locked) {
        setStatusMessage(`Layer "${layer.name}" is locked`);
        return;
      }
      const work = await loadLayerToCanvas(nb, layer);
      const wctx = work.getContext("2d");
      if (!wctx) return;
      const img = wctx.getImageData(0, 0, work.width, work.height);
      const adjusted = applyBitmapAdjustmentsToRgba(img.data, work.width, work.height, params, bitmapSelection);
      wctx.putImageData(new ImageData(new Uint8ClampedArray(adjusted), work.width, work.height), 0, 0);
      commitBitmapLayerImage(nb.id, layer.id, work.toDataURL("image/png"), "Applied color/tone adjustments");
    },
    [activeBitmapNotebook, bitmapSelection, commitBitmapLayerImage]
  );

  const cancelBitmapCrop = useCallback(() => {
    setBitmapCropRect(null);
  }, []);

  const applyBitmapCrop = useCallback(async () => {
    const nb = activeBitmapNotebook;
    const nbPath = activeBitmapNotebookPath;
    const crop = bitmapCropRect;
    if (!nb || !nbPath || !crop || crop.width < 2 || crop.height < 2) {
      setBitmapCropRect(null);
      return;
    }
    const cx = clamp(Math.floor(crop.x), 0, nb.pixelWidth - 1);
    const cy = clamp(Math.floor(crop.y), 0, nb.pixelHeight - 1);
    const cw = clamp(Math.round(crop.width), 1, nb.pixelWidth - cx);
    const ch = clamp(Math.round(crop.height), 1, nb.pixelHeight - cy);
    const finalCrop: Rect = { x: cx, y: cy, width: cw, height: ch };

    const cropCanvasUrl = async (dataUrl: string, fillWhite = false): Promise<string> => {
      if (!dataUrl) return "";
      const src = document.createElement("canvas");
      src.width = nb.pixelWidth;
      src.height = nb.pixelHeight;
      const sctx = src.getContext("2d");
      if (!sctx) return "";
      if (fillWhite) {
        sctx.fillStyle = "#ffffff";
        sctx.fillRect(0, 0, src.width, src.height);
      }
      await new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = () => {
          sctx.drawImage(img, 0, 0, src.width, src.height);
          resolve();
        };
        img.onerror = () => resolve();
        img.src = dataUrl;
      });
      const dst = document.createElement("canvas");
      dst.width = cw;
      dst.height = ch;
      const dctx = dst.getContext("2d");
      if (!dctx) return "";
      dctx.drawImage(src, cx, cy, cw, ch, 0, 0, cw, ch);
      return dst.toDataURL("image/png");
    };

    const nextPages = await Promise.all(
      nb.pages.map(async (page) => ({
        ...page,
        layers: await Promise.all(
          page.layers.map(async (layer) => ({
            ...layer,
            imageDataUrl: await cropCanvasUrl(layer.imageDataUrl, false),
            maskDataUrl: layer.maskDataUrl !== undefined ? await cropCanvasUrl(layer.maskDataUrl, true) : undefined
          }))
        )
      }))
    );

    const nextNb = {
      ...nb,
      pixelWidth: cw,
      pixelHeight: ch,
      pages: nextPages
    };
    const nextPath = computeCroppedNotebookPath(nbPath, nb, finalCrop);

    commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) => (p.id === nbPath.id ? nextPath : p)),
      bitmapNotebooks: {
        ...(prev.bitmapNotebooks ?? {}),
        [nb.id]: nextNb
      }
    }), `Cropped notebook to ${cw}×${ch} px`);
    invalidateNotebookComposite(nb.id);
    setBitmapSelection(null);
    setBitmapCropRect(null);
    setStatusMessage(`Cropped Bitmap Notebook to ${cw}×${ch} px`);
  }, [activeBitmapNotebook, activeBitmapNotebookPath, bitmapCropRect, commitDoc]);

  const showBitmapHud = useCallback((message: string) => {
    setBitmapHudMessage(message);
    if (bitmapHudTimerRef.current !== null) {
      window.clearTimeout(bitmapHudTimerRef.current);
    }
    bitmapHudTimerRef.current = window.setTimeout(() => {
      bitmapHudTimerRef.current = null;
      setBitmapHudMessage(null);
    }, 1200);
  }, []);

  useEffect(() => {
    return () => {
      if (bitmapHudTimerRef.current !== null) {
        window.clearTimeout(bitmapHudTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setBitmapSelection(null);
  }, [activeBitmapNotebook?.id, studioMode]);

  const applyBitmapBrushPreset = useCallback(
    (target: "brush" | "eraser", presetId: BitmapBrushPresetId) => {
      const preset = getBrushPreset(presetId);
      if (target === "brush") {
        setBitmapBrush((prev) => ({
          ...prev,
          presetId: preset.id,
          hardness: preset.hardness,
          angle: preset.angle,
          pressureSize: preset.defaultPressureSize,
          pressureEnabled: preset.defaultPressureSize,
          pressureOpacity: preset.defaultPressureOpacity
        }));
      } else {
        setBitmapEraser((prev) => ({
          ...prev,
          presetId: preset.id,
          hardness: preset.hardness,
          angle: preset.angle
        }));
      }
      showBitmapHud(`${target === "brush" ? "Brush" : "Eraser"}: ${preset.name}`);
    },
    [showBitmapHud]
  );

  const clearBitmapSelection = useCallback(() => {
    setBitmapSelection(null);
  }, []);

  const invertBitmapSelection = useCallback(() => {
    const nb = activeBitmapNotebook;
    if (!nb) return;
    setBitmapSelection((prev) => {
      if (!prev || prev.width !== nb.pixelWidth || prev.height !== nb.pixelHeight) {
        const full = new Uint8Array(nb.pixelWidth * nb.pixelHeight);
        full.fill(255);
        return {
          width: nb.pixelWidth,
          height: nb.pixelHeight,
          data: full,
          bounds: { x: 0, y: 0, width: nb.pixelWidth, height: nb.pixelHeight }
        };
      }
      return invertSelectionMask(prev);
    });
    showBitmapHud("Inverted selection");
  }, [activeBitmapNotebook, showBitmapHud]);

  const clearSelectedBitmapPixels = useCallback(() => {
    const nb = activeBitmapNotebook;
    const mask = bitmapSelection;
    if (!nb || !mask?.bounds) return;
    const page = getActivePage(nb);
    const layer = getActiveLayer(nb);
    if (!page.visible || !layer.visible) {
      setStatusMessage("Active raster layer or page is hidden — unhide it to edit");
      return;
    }
    if (layer.locked) {
      setStatusMessage(`Layer "${layer.name}" is locked — unlock it in Layers to edit`);
      return;
    }
    void loadLayerToCanvas(nb, layer).then((workCanvas) => {
      const wctx = workCanvas.getContext("2d");
      if (!wctx) return;
      const imgData = wctx.getImageData(0, 0, workCanvas.width, workCanvas.height);
      const changed = clearSelectedPixels(imgData.data, workCanvas.width, workCanvas.height, mask);
      if (changed) {
        wctx.putImageData(imgData, 0, 0);
        commitBitmapLayerImage(nb.id, layer.id, workCanvas.toDataURL("image/png"), "Cleared selected raster pixels");
        showBitmapHud("Cleared selection");
      }
    });
  }, [activeBitmapNotebook, bitmapSelection, commitBitmapLayerImage, showBitmapHud]);

  return useMemo(() => ({
    doc,
    history,
    canUndo: canUndo(history),
    canRedo: canRedo(history),
    activeTool,
    setActiveTool,
    selectedPathIds,
    setSelectedPathIds,
    selectionOrder,
    lastSelectedPathId,
    alignTarget,
    setAlignTarget,
    keyObjectId: keyAlignUnit ? (keyAlignUnit.selectedIds[0] ?? keyAlignUnit.pathIds[0] ?? null) : null,
    keyObjectName: keyAlignUnit ? keyAlignUnit.name : null,
    alignUnitCount: alignUnitsNow.length,
    setKeyObjectId,
    cycleKeyObject,
    promoteKeyObject,
    alignSelectedPaths,
    distributeSelectedPaths,
    selectedPaths,
    selectedTextPath,
    selectedAnchor,
    setSelectedAnchor,
    selectedAnchors,
    setSelectedAnchors,
    selectedHandle,
    setSelectedHandle,
    selectedSegment,
    setSelectedSegment,
    selectedMeshNodes,
    setSelectedMeshNodes,
    editingTextId,
    setEditingTextId,
    defaultStyle,
    defaultFillGradient,
    activeStyle,
    defaultTextData,
    activeTextData,
    activePickedColor,
    colorTarget,
    setColorTarget,
    customSwatches,
    swatchLibraries,
    activeSwatchLibraryId,
    activeSwatchLibrary,
    setActiveSwatchLibraryId,
    addCustomSwatch,
    removeCustomSwatch,
    resetDefaultSwatchLibrary,
    createSwatchLibrary,
    importSwatchLibrary,
    deleteSwatchLibrary,
    viewport,
    setViewport,
    stylusDetected,
    setStylusDetected,
    penOnlyDraw,
    setPenOnlyDraw,
    pencilSmoothing,
    setPencilSmoothing,
    showGrid,
    setShowGrid,
    snapToGrid,
    setSnapToGrid,
    smartGuides,
    setSmartGuides,
    showRulers,
    setShowRulers,
    showUserGuides,
    setShowUserGuides,
    selectedGuideId,
    setSelectedGuideId,
    addGuide,
    moveGuide,
    removeGuide,
    clearGuides,
    recoveryDraft,
    restoreRecoveryDraft,
    dismissRecoveryDraft,
    toggleSmartGuides,
    outlineView,
    setOutlineView,
    toggleOutlineView,
    setDocumentUnit,
    toggleDocumentUnit,
    gridSize,
    isDirty,
    markSaved,
    setDocumentName,
    statusMessage,
    setStatusMessage,
    setLastTransform,
    canGroup,
    canUngroup,
    groupSelection,
    ungroupSelection,
    canClipMask,
    canReleaseClipMask,
    makeClippingMask,
    releaseClippingMask,
    canCompound,
    canReleaseCompound,
    makeCompoundPath,
    releaseCompoundPath,
    setFillGradientOnSelected,
    selectedGradientStopId,
    setSelectedGradientStopId,
    selectGradientStop,
    gradientStopColorArmed,
    gradientStopColorTarget,
    deleteSelectedGradientStop,
    commitDoc,
    previewDoc,
    pushSnapshot,
    undo,
    redo,
    loadDocument,
    newDocument,
    setArtboardPreset,
    setCustomArtboardSize,
    applyArtboardRect,
    importPaths,
    importSvgText,
    runPathfinder,
    offsetPreviewPaths,
    setOffsetPreviewPaths,
    applyOffsetPath,
    selectSimilarMode,
    setSelectSimilarMode,
    selectSimilar,
    addPath,
    updateSelectedStyle,
    applySwatchColor,
    applyFillGradient,
    sampleAppearanceFromPath,
    swapFillStroke,
    updateSelectedText,
    convertSelectedTextToOutlines,
    initMeshOnSelected,
    addMeshRowToSelected,
    addMeshColToSelected,
    clearSelectedMesh,
    deleteSelection,
    duplicateSelection,
    flipSelectedPaths,
    rotateSelectedBy,
    arrangeSelection,
    toggleLockSelection,
    lockSelection,
    unlockAllPaths,
    hideSelection,
    showAllPaths,
    transformAgain,
    selectAll,
    nudgeSelection,
    convertSelectedToPath,
    toggleSelectedAnchorMode,
    togglePathVisibility,
    togglePathLock,
    renamePath,
    renameGroup,
    reorderPath,
    movePathsToTarget,
    setPathsVisibility,
    setPathsLock,
    deletePathById,
    fitArtboardToView,
    studioMode,
    setStudioMode,
    enterBitmapNotebook,
    activeBitmapTool,
    setActiveBitmapTool,
    bitmapForegroundColor,
    bitmapBackgroundColor,
    setBitmapForegroundColor,
    setBitmapBackgroundColor,
    swapBitmapColors,
    resetBitmapColors,
    bitmapTypeSettings,
    updateBitmapTypeSettings,
    addBitmapLayerWithImage,
    activeBitmapNotebookId,
    setActiveBitmapNotebookId,
    activeBitmapNotebook,
    activeBitmapNotebookPath,
    bitmapBrush,
    setBitmapBrush,
    bitmapEraser,
    setBitmapEraser,
    bitmapFill,
    setBitmapFill,
    bitmapWand,
    setBitmapWand,
    bitmapSymmetry,
    setBitmapSymmetry,
    bitmapSelection,
    setBitmapSelection,
    clearBitmapSelection,
    invertBitmapSelection,
    clearSelectedBitmapPixels,
    applyBitmapBrushPreset,
    bitmapHudMessage,
    showBitmapHud,
    createNewBitmapNotebook,
    flattenVectorsToBitmap,
    importImageAsBitmapNotebook,
    updateActiveBitmapNotebook,
    commitBitmapLayerImage,
    addBitmapPage,
    switchBitmapPage,
    renameBitmapPage,
    duplicateBitmapPage,
    deleteBitmapPage,
    addBitmapLayer,
    deleteBitmapLayer,
    reorderBitmapLayer,
    renameBitmapLayer,
    updateBitmapLayer,
    previewBitmapLayerStyles,
    commitBitmapLayerStyles,
    twoFingerTapUndo,
    setTwoFingerTapUndo,
    comfortableUi,
    setComfortableUi,
    tabletQuickBar,
    setTabletQuickBar,
    bitmapEyedropperScope,
    setBitmapEyedropperScope,
    historyEntries,
    jumpToHistoryIndex,
    bitmapMarquee,
    setBitmapMarquee,
    bitmapClone,
    setBitmapClone,
    bitmapCloneSource,
    setBitmapCloneSource,
    bitmapRetouch,
    setBitmapRetouch,
    bitmapCropRect,
    setBitmapCropRect,
    applyBitmapCrop,
    cancelBitmapCrop,
    editingBitmapMaskLayerId,
    setEditingBitmapMaskLayerId,
    commitBitmapLayerMask,
    duplicateBitmapLayer,
    mergeBitmapLayerDown,
    flattenBitmapLayers,
    addBitmapLayerMask,
    toggleBitmapLayerMask,
    deleteBitmapLayerMask,
    flipActiveBitmapLayer,
    alignActiveBitmapLayer,
    applyBitmapAdjustments,
    setActiveBitmapLayer
  }), [
    doc,
    history,
    activeTool,
    selectedPathIds,
    selectionOrder,
    alignTarget,
    keyObjectId,
    keyAlignUnit,
    alignUnitsNow,
    selectedPaths,
    selectedTextPath,
    selectedAnchor,
    selectedAnchors,
    selectedHandle,
    selectedSegment,
    selectedMeshNodes,
    selectedGradientStopId,
    gradientStopColorArmed,
    gradientStopColorTarget,
    editingTextId,
    defaultStyle,
    defaultFillGradient,
    activeStyle,
    defaultTextData,
    activeTextData,
    activePickedColor,
    colorTarget,
    customSwatches,
    addCustomSwatch,
    removeCustomSwatch,
    viewport,
    stylusDetected,
    penOnlyDraw,
    pencilSmoothing,
    showGrid,
    snapToGrid,
    smartGuides,
    toggleSmartGuides,
    showRulers,
    showUserGuides,
    addGuide,
    moveGuide,
    removeGuide,
    clearGuides,
    recoveryDraft,
    restoreRecoveryDraft,
    dismissRecoveryDraft,
    outlineView,
    toggleOutlineView,
    setDocumentUnit,
    toggleDocumentUnit,
    gridSize,
    statusMessage,
    setLastTransform,
    canGroup,
    canUngroup,
    groupSelection,
    ungroupSelection,
    canClipMask,
    canReleaseClipMask,
    makeClippingMask,
    releaseClippingMask,
    canCompound,
    canReleaseCompound,
    makeCompoundPath,
    releaseCompoundPath,
    setFillGradientOnSelected,
    newDocument,
    setArtboardPreset,
    setCustomArtboardSize,
    applyArtboardRect,
    importSvgText,
    runPathfinder,
    offsetPreviewPaths,
    applyOffsetPath,
    selectSimilarMode,
    selectSimilar,
    updateSelectedStyle,
    applySwatchColor,
    applyFillGradient,
    sampleAppearanceFromPath,
    swapFillStroke,
    updateSelectedText,
    convertSelectedTextToOutlines,
    initMeshOnSelected,
    addMeshRowToSelected,
    addMeshColToSelected,
    clearSelectedMesh,
    deleteSelection,
    duplicateSelection,
    flipSelectedPaths,
    rotateSelectedBy,
    arrangeSelection,
    toggleLockSelection,
    lockSelection,
    unlockAllPaths,
    hideSelection,
    showAllPaths,
    promoteKeyObject,
    swatchLibraries,
    activeSwatchLibraryId,
    activeSwatchLibrary,
    setActiveSwatchLibraryId,
    resetDefaultSwatchLibrary,
    createSwatchLibrary,
    importSwatchLibrary,
    deleteSwatchLibrary,
    selectedGuideId,
    movePathsToTarget,
    setPathsVisibility,
    setPathsLock,
    transformAgain,
    selectAll,
    nudgeSelection,
    convertSelectedToPath,
    toggleSelectedAnchorMode,
    togglePathVisibility,
    togglePathLock,
    renamePath,
    renameGroup,
    reorderPath,
    deletePathById,
    fitArtboardToView,
    studioMode,
    setStudioMode,
    enterBitmapNotebook,
    activeBitmapTool,
    activeBitmapNotebookId,
    activeBitmapNotebook,
    activeBitmapNotebookPath,
    bitmapBrush,
    bitmapEraser,
    bitmapFill,
    bitmapWand,
    bitmapSymmetry,
    bitmapSelection,
    clearBitmapSelection,
    invertBitmapSelection,
    clearSelectedBitmapPixels,
    applyBitmapBrushPreset,
    bitmapHudMessage,
    showBitmapHud,
    createNewBitmapNotebook,
    flattenVectorsToBitmap,
    importImageAsBitmapNotebook,
    updateActiveBitmapNotebook,
    commitBitmapLayerImage,
    addBitmapPage,
    switchBitmapPage,
    renameBitmapPage,
    duplicateBitmapPage,
    deleteBitmapPage,
    addBitmapLayer,
    deleteBitmapLayer,
    reorderBitmapLayer,
    renameBitmapLayer,
    updateBitmapLayer,
    previewBitmapLayerStyles,
    commitBitmapLayerStyles,
    twoFingerTapUndo,
    setTwoFingerTapUndo,
    comfortableUi,
    setComfortableUi,
    tabletQuickBar,
    setTabletQuickBar,
    bitmapEyedropperScope,
    setBitmapEyedropperScope,
    historyEntries,
    jumpToHistoryIndex,
    bitmapMarquee,
    bitmapClone,
    bitmapCloneSource,
    bitmapRetouch,
    bitmapCropRect,
    applyBitmapCrop,
    cancelBitmapCrop,
    editingBitmapMaskLayerId,
    commitBitmapLayerMask,
    duplicateBitmapLayer,
    mergeBitmapLayerDown,
    flattenBitmapLayers,
    addBitmapLayerMask,
    toggleBitmapLayerMask,
    deleteBitmapLayerMask,
    flipActiveBitmapLayer,
    alignActiveBitmapLayer,
    applyBitmapAdjustments,
    setActiveBitmapLayer
  ]);
}

export type EditorStore = ReturnType<typeof useEditorStore>;
