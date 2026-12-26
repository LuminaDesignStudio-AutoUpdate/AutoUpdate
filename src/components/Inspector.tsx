import { propsEqualIgnoringViewport } from "./memoCompare";
import React, { useEffect, useRef, useState } from "react";
import type { EditorStore } from "../state/editorStore";
import { BITMAP_BRUSH_PRESETS } from "../core/bitmapEngine";
import { cloneBitmapLayerStyles, hasActiveLayerStyles } from "../core/bitmapLayerStyles";
import type { BitmapBlendMode, BitmapLayerStyles, BitmapStrokePosition } from "../types/document";
import type { BitmapBrushPresetId, BitmapPressureCurve, BitmapSymmetryMode } from "../types/document";

const BrushPresetThumb: React.FC<{ presetId: BitmapBrushPresetId }> = ({ presetId }) => {
  switch (presetId) {
    case "hard-round":
      return (
        <svg viewBox="0 0 36 16" width="32" height="14" aria-hidden="true">
          <path d="M5 11 C12 4, 24 12, 31 5" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" />
        </svg>
      );
    case "soft-airbrush":
      return (
        <svg viewBox="0 0 36 16" width="32" height="14" aria-hidden="true">
          <path d="M5 11 C12 4, 24 12, 31 5" fill="none" stroke="currentColor" strokeWidth="7.5" strokeLinecap="round" opacity="0.22" />
          <path d="M5 11 C12 4, 24 12, 31 5" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" opacity="0.55" />
          <path d="M5 11 C12 4, 24 12, 31 5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.95" />
        </svg>
      );
    case "inking-pen":
      return (
        <svg viewBox="0 0 36 16" width="32" height="14" aria-hidden="true">
          <path d="M4 11 C11 5, 22 10, 32 5 C24 12, 12 8, 4 11 Z" fill="currentColor" />
        </svg>
      );
    case "flat-chisel":
      return (
        <svg viewBox="0 0 36 16" width="32" height="14" aria-hidden="true">
          <path d="M6 12 L15 4 L23 11 L30 4" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="butt" strokeLinejoin="bevel" />
        </svg>
      );
    case "textured-charcoal":
      return (
        <svg viewBox="0 0 36 16" width="32" height="14" aria-hidden="true">
          <path d="M5 11 C12 5, 24 11, 31 5" fill="none" stroke="currentColor" strokeWidth="4.2" strokeLinecap="round" strokeDasharray="1.8 1.4" opacity="0.85" />
          <path d="M6 10 C13 6, 23 10, 30 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="0.9 1.7" />
        </svg>
      );
    case "pixel-sharp":
      return (
        <svg viewBox="0 0 36 16" width="32" height="14" aria-hidden="true">
          <rect x="4" y="10" width="4" height="4" fill="currentColor" />
          <rect x="8" y="8" width="4" height="4" fill="currentColor" />
          <rect x="12" y="6" width="4" height="4" fill="currentColor" />
          <rect x="16" y="8" width="4" height="4" fill="currentColor" />
          <rect x="20" y="10" width="4" height="4" fill="currentColor" />
          <rect x="24" y="6" width="4" height="4" fill="currentColor" />
          <rect x="28" y="4" width="4" height="4" fill="currentColor" />
        </svg>
      );
  }
};
import type { FillGradient, StrokeCap, StrokeJoin, TextFontStyle, TextFontWeight } from "../types/document";
import { getSelectionBounds, scalePathAround, translatePath } from "../core/math";
import { pxToUnitInput, unitToPx } from "../core/units";
import { DEFAULT_LIBRARY_ID, serializeSwatchLibraryToJson } from "../core/swatchLibraries";
import {
  ensureFontLoaded,
  getAllFontFamilies,
  isFontLoaded,
  registerCustomFont
} from "../core/textOutlines";
import { initTauriFontFolder, linkBrowserFontsFolder } from "../bridge/fonts";
import { ColorPicker } from "./ColorPicker";
import { LayersPanel } from "./LayersPanel";
import { HistoryPanel } from "./HistoryPanel";
import {
  applyBitmapAdjustmentsToRgba,
  DEFAULT_BITMAP_ADJUSTMENTS,
  isNeutralAdjustments,
  type BitmapAdjustmentParams
} from "../core/bitmapAdjustments";
import {
  getActiveLayer,
  getActivePage,
  invalidateNotebookComposite,
  loadLayerToCanvas,
  setLiveBitmapLayerOverride
} from "../core/bitmapEngine";
import { DockablePanel } from "./DockablePanel";
import { PathfinderPanel } from "./PathfinderPanel";
import { AlignPanel } from "./AlignPanel";
import { GradientPanel } from "./GradientPanel";
import { type PanelGroup, type PanelId, type PanelLayoutController } from "../state/panelLayout";
import type { SelectSimilarMode } from "../core/selectSimilar";

const InspectorImpl: React.FC<{ store: EditorStore; panelLayout: PanelLayoutController }> = ({ store, panelLayout }) => {
  const { activeStyle, selectedPaths, selectedPathIds, colorTarget } = store;
  const unit = store.doc.artboard.unit;
  const [swatchSearch, setSwatchSearch] = useState("");
  const [selectedSwatchId, setSelectedSwatchId] = useState<string | null>(null);
  const [newLibOpen, setNewLibOpen] = useState(false);
  const [newLibName, setNewLibName] = useState("");
  const swatchImportRef = useRef<HTMLInputElement | null>(null);
  const bitmapImageImportRef = useRef<HTMLInputElement | null>(null);

  const handleImportBitmapImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        const baseName = file.name.replace(/\.[^.]+$/, "") || "Imported Image";
        store.importImageAsBitmapNotebook(dataUrl, img.naturalWidth || 512, img.naturalHeight || 512, baseName);
      };
      img.onerror = () => {
        store.setStatusMessage("Could not decode image file");
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };
  const [, setFontVersion] = useState(0);
  const [fontFilter, setFontFilter] = useState("");
  const [linkedFolderLabel, setLinkedFolderLabel] = useState<string | null>(null);
  const fontFileRef = useRef<HTMLInputElement | null>(null);
  const [swatchCreatorOpen, setSwatchCreatorOpen] = useState(false);
  const [swatchDraftHex, setSwatchDraftHex] = useState("#2ef2d6");
  const [swatchDraftName, setSwatchDraftName] = useState("");
  const [swatchDraftKind, setSwatchDraftKind] = useState<"solid" | "gradient">("solid");
  const [adjOpen, setAdjOpen] = useState(false);
  const [fxOpen, setFxOpen] = useState(false);
  useEffect(() => {
    const onOpenFx = () => setFxOpen(true);
    window.addEventListener("lumina:open-layer-styles", onOpenFx);
    return () => window.removeEventListener("lumina:open-layer-styles", onOpenFx);
  }, []);
  const [adjParams, setAdjParams] = useState<BitmapAdjustmentParams>(DEFAULT_BITMAP_ADJUSTMENTS);
  const adjBaseRef = useRef<{ key: string; width: number; height: number; data: Uint8ClampedArray } | null>(null);

  // Live non-destructive adjustment preview on the active bitmap layer
  useEffect(() => {
    const nb = store.activeBitmapNotebook;
    if (store.studioMode !== "bitmap" || !nb || !adjOpen || isNeutralAdjustments(adjParams)) {
      if (adjBaseRef.current) {
        adjBaseRef.current = null;
        setLiveBitmapLayerOverride(null);
        invalidateNotebookComposite(nb?.id);
      }
      return;
    }
    const page = getActivePage(nb);
    const layer = getActiveLayer(nb);
    const key = `${nb.id}|${page.id}|${layer.id}|${layer.imageDataUrl.length}|${layer.imageDataUrl.slice(-16)}`;
    let cancelled = false;

    const renderPreview = (base: { width: number; height: number; data: Uint8ClampedArray }) => {
      if (cancelled) return;
      const out = applyBitmapAdjustmentsToRgba(base.data, base.width, base.height, adjParams, store.bitmapSelection);
      const canvas = document.createElement("canvas");
      canvas.width = base.width;
      canvas.height = base.height;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.putImageData(new ImageData(new Uint8ClampedArray(out), base.width, base.height), 0, 0);
        setLiveBitmapLayerOverride({
          notebookId: nb.id,
          pageId: page.id,
          layerId: layer.id,
          canvas
        });
      }
    };

    if (adjBaseRef.current && adjBaseRef.current.key === key) {
      renderPreview(adjBaseRef.current);
    } else {
      void loadLayerToCanvas(nb, layer).then((c) => {
        if (cancelled) return;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        const img = ctx.getImageData(0, 0, c.width, c.height);
        const base = { key, width: c.width, height: c.height, data: new Uint8ClampedArray(img.data) };
        adjBaseRef.current = base;
        renderPreview(base);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [store.studioMode, store.activeBitmapNotebook, store.bitmapSelection, adjOpen, adjParams]);

  const activeGradient: FillGradient | null =
    selectedPaths.find((p) => p.fillGradient && p.fillGradient.stops.length > 0)?.fillGradient ?? null;

  const gradientToCss = (grad: FillGradient): string => {
    const stops = [...grad.stops]
      .sort((a, b) => a.offset - b.offset)
      .map((s) => `${s.color} ${Math.round(s.offset * 100)}%`)
      .join(", ");
    return grad.type === "radial"
      ? `radial-gradient(circle, ${stops})`
      : `linear-gradient(135deg, ${stops})`;
  };

  const openSwatchCreator = () => {
    setSwatchDraftHex(store.activePickedColor || "#2ef2d6");
    setSwatchDraftName("");
    setSwatchDraftKind(activeGradient ? "gradient" : "solid");
    setSwatchCreatorOpen(true);
  };

  const handleAddCustomSwatch = () => {
    if (swatchDraftKind === "gradient" && activeGradient) {
      const firstHex = activeGradient.stops[0]?.color || swatchDraftHex;
      store.addCustomSwatch(firstHex, swatchDraftName.trim() || "Custom Gradient", activeGradient);
    } else {
      store.addCustomSwatch(swatchDraftHex, swatchDraftName.trim() || undefined);
    }
    setSwatchCreatorOpen(false);
    setSwatchDraftName("");
  };

  useEffect(() => {
    let cleanup: (() => void) | null = null;
    let active = true;
    void initTauriFontFolder(({ dir, count }) => {
      if (!active) return;
      setLinkedFolderLabel(`${count} in ${dir}`);
      setFontVersion((v) => v + 1);
      store.setStatusMessage(`Watching Fonts folder (${count} font${count === 1 ? "" : "s"}): ${dir}`);
    })
      .then((unlisten) => {
        if (!active) unlisten();
        else cleanup = unlisten;
      })
      .catch(() => {
        // Not running in Tauri or Fonts dir unavailable
      });
    return () => {
      active = false;
      cleanup?.();
    };
  }, []);

  const bounds = getSelectionBounds(selectedPaths);
  const posStep = unit === "mm" ? 1 : 0.05;
  const strokeStep = unit === "mm" ? 0.25 : 0.01;

  const hasMeshSelected = selectedPaths.some((p) => Boolean(p.mesh));
  const showMeshControls = store.activeTool === "mesh" || hasMeshSelected;
  const isMeshColorTarget = store.activeTool === "mesh" && store.selectedMeshNodes.length > 0;
  const colorTargetLabel = isMeshColorTarget
    ? `Mesh Node (${store.selectedMeshNodes.length})`
    : colorTarget === "fill"
      ? "Fill"
      : "Stroke";

  const applyTransformNumber = (axis: "x" | "y" | "w" | "h", rawVal: string) => {
    const valUnit = Number(rawVal);
    if (!Number.isFinite(valUnit) || !bounds || selectedPaths.length === 0) return;
    const valPx = unitToPx(valUnit, unit);

    store.commitDoc((prev) => ({
      ...prev,
      paths: prev.paths.map((p) => {
        if (!selectedPathIds.has(p.id) || p.locked) return p;
        if (axis === "x") return translatePath(p, valPx - bounds.x, 0);
        if (axis === "y") return translatePath(p, 0, valPx - bounds.y);
        if (axis === "w" && bounds.width > 0.1 && valPx > 0.5) {
          return scalePathAround(p, { x: bounds.x, y: bounds.y }, valPx / bounds.width, 1);
        }
        if (axis === "h" && bounds.height > 0.1 && valPx > 0.5) {
          return scalePathAround(p, { x: bounds.x, y: bounds.y }, 1, valPx / bounds.height);
        }
        return p;
      })
    }));
  };

  const handleLoadLocalFont = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const opt = await registerCustomFont(file.name, buf);
      setFontVersion((v) => v + 1);
      store.updateSelectedText({ fontFamily: opt.id });
      store.setStatusMessage(`Loaded offline font: ${opt.label}`);
    } catch (err) {
      store.setStatusMessage(`Font load failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      e.target.value = "";
    }
  };

  const handleLinkFontsFolder = async () => {
    try {
      const res = await linkBrowserFontsFolder();
      if (!res || res.cancelled) {
        // Cancelled: keep the currently linked folder and its label untouched.
        store.setStatusMessage("Font folder selection cancelled — linked folder unchanged");
        return;
      }
      setLinkedFolderLabel(`${res.count} in ${res.folderName}`);
      setFontVersion((v) => v + 1);
      store.setStatusMessage(
        res.count === 0
          ? `Linked ${res.folderName} — no .ttf or .otf fonts found yet`
          : `Linked ${res.folderName} (${res.count} font${res.count === 1 ? "" : "s"} loaded)`
      );
    } catch (err) {
      store.setStatusMessage(
        `Fonts folder link failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleSelectFontFamily = async (fontId: string) => {
    if (!isFontLoaded(fontId)) {
      store.setStatusMessage("Loading font on demand…");
      const ok = await ensureFontLoaded(fontId);
      setFontVersion((v) => v + 1);
      if (!ok) {
        store.setStatusMessage("Could not parse selected font file");
        return;
      }
    }
    store.updateSelectedText({ fontFamily: fontId });
  };

  // Display layers top-to-bottom (reverse of draw order)
  const fontOptions = getAllFontFamilies();
  const t = store.activeTextData;

  const renderPanelContent = (id: PanelId): { badge?: React.ReactNode; className?: string; body: React.ReactNode } => {
    switch (id) {
      case "properties":
        return {
          badge: selectedPaths.length > 0 ? `${selectedPaths.length} selected` : "Defaults",
          body: (
            <div className="panel-body">
          {store.studioMode === "bitmap" && (
            <div className="bitmap-options-card" data-testid="bitmap-options-card">
              <div className="bitmap-options-head">
                <span className="prop-label">Bitmap Studio</span>
                <span className="mono-val">
                  {store.activeBitmapNotebook
                    ? `${store.activeBitmapNotebook.pixelWidth}×${store.activeBitmapNotebook.pixelHeight} px`
                    : "No notebook"}
                </span>
              </div>

              <div className="bitmap-notebook-actions">
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => store.createNewBitmapNotebook({ switchToBitmap: true })}
                  title="Create a new blank artboard-sized Bitmap Notebook"
                >
                  + New Notebook
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => bitmapImageImportRef.current?.click()}
                  title="Import a PNG or JPG image into a new Bitmap Notebook"
                >
                  Import PNG/JPG
                </button>
                <input
                  ref={bitmapImageImportRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: "none" }}
                  onChange={handleImportBitmapImageFile}
                />
              </div>

              {(store.activeBitmapTool === "bitmap-brush" || store.activeBitmapTool === "bitmap-eraser") && (() => {
                const isErase = store.activeBitmapTool === "bitmap-eraser";
                const cur = isErase ? store.bitmapEraser : store.bitmapBrush;
                const updateTool = (patch: Partial<typeof store.bitmapEraser>) => {
                  if (isErase) {
                    store.setBitmapEraser((er) => ({ ...er, ...patch }));
                  } else {
                    store.setBitmapBrush((b) => ({
                      ...b,
                      ...patch,
                      pressureEnabled: patch.pressureSize !== undefined ? patch.pressureSize : b.pressureEnabled
                    }));
                  }
                };
                const curves: { id: BitmapPressureCurve; label: string }[] = [
                  { id: "soft", label: "Soft" },
                  { id: "linear", label: "Linear" },
                  { id: "firm", label: "Firm" }
                ];
                const symModes: { id: BitmapSymmetryMode; label: string }[] = [
                  { id: "off", label: "Off" },
                  { id: "vertical", label: "V" },
                  { id: "horizontal", label: "H" },
                  { id: "quad", label: "Quad" },
                  { id: "radial", label: "Radial" }
                ];
                return (
                  <div className="bitmap-tool-sliders">
                    <div className="bitmap-subhead">
                      <span className="prop-label">{isErase ? "Eraser Presets" : "Brush Presets"}</span>
                      <span className="mono-val">[ / ]</span>
                    </div>
                    <div className="bitmap-preset-grid" role="group" aria-label={isErase ? "Eraser presets" : "Brush presets"}>
                      {BITMAP_BRUSH_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={`bitmap-preset-btn ${cur.presetId === preset.id ? "active" : ""}`}
                          title={preset.name}
                          aria-pressed={cur.presetId === preset.id}
                          onClick={() => store.applyBitmapBrushPreset(isErase ? "eraser" : "brush", preset.id)}
                        >
                          <BrushPresetThumb presetId={preset.id} />
                          <span className="bitmap-preset-label">{preset.shortLabel}</span>
                        </button>
                      ))}
                    </div>

                    <label className="bitmap-slider-row">
                      <div className="bitmap-slider-head">
                        <span>{isErase ? "Eraser Size" : "Brush Size"}</span>
                        <span className="mono-val">{Math.round(cur.size)} px</span>
                      </div>
                      <input
                        type="range"
                        className="opacity-slider"
                        min={1}
                        max={300}
                        step={1}
                        value={cur.size}
                        onChange={(e) => updateTool({ size: Number(e.target.value) })}
                      />
                    </label>
                    <label className="bitmap-slider-row">
                      <div className="bitmap-slider-head">
                        <span>Hardness</span>
                        <span className="mono-val">{Math.round(cur.hardness * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        className="opacity-slider"
                        min={0}
                        max={100}
                        step={1}
                        value={Math.round(cur.hardness * 100)}
                        onChange={(e) => updateTool({ hardness: Number(e.target.value) / 100 })}
                      />
                    </label>
                    <label className="bitmap-slider-row">
                      <div className="bitmap-slider-head">
                        <span>Opacity</span>
                        <span className="mono-val">{Math.round(cur.opacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        className="opacity-slider"
                        min={1}
                        max={100}
                        step={1}
                        value={Math.round(cur.opacity * 100)}
                        onChange={(e) => updateTool({ opacity: Number(e.target.value) / 100 })}
                      />
                    </label>

                    {cur.presetId === "flat-chisel" && (
                      <label className="bitmap-slider-row">
                        <div className="bitmap-slider-head">
                          <span>Chisel Angle</span>
                          <span className="mono-val">{Math.round(cur.angle)}°</span>
                        </div>
                        <input
                          type="range"
                          className="opacity-slider"
                          min={-90}
                          max={90}
                          step={1}
                          value={Math.round(cur.angle)}
                          onChange={(e) => updateTool({ angle: Number(e.target.value) })}
                        />
                      </label>
                    )}

                    <div className="bitmap-subsection">
                      <span className="prop-label">Stylus Pressure</span>
                      <div className="bitmap-toggle-row">
                        <label className="bitmap-checkbox-row">
                          <input
                            type="checkbox"
                            checked={cur.pressureSize}
                            onChange={(e) => updateTool({ pressureSize: e.target.checked })}
                          />
                          <span>Size</span>
                        </label>
                        <label className="bitmap-checkbox-row">
                          <input
                            type="checkbox"
                            checked={cur.pressureOpacity}
                            onChange={(e) => updateTool({ pressureOpacity: e.target.checked })}
                          />
                          <span>Opacity</span>
                        </label>
                      </div>
                      {(cur.pressureSize || cur.pressureOpacity) && (
                        <>
                          <div className="bitmap-pill-row" role="group" aria-label="Pressure response curve">
                            {curves.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                className={`bitmap-pill-btn ${cur.pressureCurve === c.id ? "active" : ""}`}
                                aria-pressed={cur.pressureCurve === c.id}
                                onClick={() => updateTool({ pressureCurve: c.id })}
                              >
                                {c.label}
                              </button>
                            ))}
                          </div>
                          {cur.pressureSize && (
                            <label className="bitmap-slider-row">
                              <div className="bitmap-slider-head">
                                <span>Min Size</span>
                                <span className="mono-val">{Math.round(cur.minSizeRatio * 100)}%</span>
                              </div>
                              <input
                                type="range"
                                className="opacity-slider"
                                min={5}
                                max={100}
                                step={1}
                                value={Math.round(cur.minSizeRatio * 100)}
                                onChange={(e) => updateTool({ minSizeRatio: Number(e.target.value) / 100 })}
                              />
                            </label>
                          )}
                        </>
                      )}
                    </div>

                    <div className="bitmap-subsection">
                      <div className="bitmap-subhead">
                        <span className="prop-label">Symmetry</span>
                        {store.bitmapSymmetry.mode !== "off" && (
                          <button
                            type="button"
                            className="bitmap-mini-btn"
                            title="Center symmetry pivot on the notebook"
                            onClick={() => store.setBitmapSymmetry((sym) => ({ ...sym, centerX: 0.5, centerY: 0.5 }))}
                          >
                            Center
                          </button>
                        )}
                      </div>
                      <div className="bitmap-pill-row" role="group" aria-label="Symmetry mode">
                        {symModes.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className={`bitmap-pill-btn ${store.bitmapSymmetry.mode === m.id ? "active" : ""}`}
                            aria-pressed={store.bitmapSymmetry.mode === m.id}
                            onClick={() => store.setBitmapSymmetry((sym) => ({ ...sym, mode: m.id }))}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                      {store.bitmapSymmetry.mode === "radial" && (
                        <label className="bitmap-slider-row">
                          <div className="bitmap-slider-head">
                            <span>Radial Spokes</span>
                            <span className="mono-val">{store.bitmapSymmetry.radialSpokes}</span>
                          </div>
                          <input
                            type="range"
                            className="opacity-slider"
                            min={3}
                            max={12}
                            step={1}
                            value={store.bitmapSymmetry.radialSpokes}
                            onChange={(e) =>
                              store.setBitmapSymmetry((sym) => ({ ...sym, radialSpokes: Number(e.target.value) }))
                            }
                          />
                        </label>
                      )}
                    </div>
                  </div>
                );
              })()}

              {store.activeBitmapTool === "bitmap-fill" && (
                <div className="bitmap-tool-sliders">
                  <label className="bitmap-slider-row">
                    <div className="bitmap-slider-head">
                      <span>Tolerance</span>
                      <span className="mono-val">{store.bitmapFill.tolerance}</span>
                    </div>
                    <input
                      type="range"
                      className="opacity-slider"
                      min={0}
                      max={255}
                      step={1}
                      value={store.bitmapFill.tolerance}
                      onChange={(e) => store.setBitmapFill({ tolerance: Number(e.target.value) })}
                    />
                  </label>
                  <div className="bitmap-tool-hint">Hold Alt to sample color. Clips to active selection when present.</div>
                </div>
              )}

              {store.activeBitmapTool === "bitmap-wand" && (
                <div className="bitmap-tool-sliders">
                  <label className="bitmap-slider-row">
                    <div className="bitmap-slider-head">
                      <span>Wand Tolerance</span>
                      <span className="mono-val">{store.bitmapWand.tolerance}</span>
                    </div>
                    <input
                      type="range"
                      className="opacity-slider"
                      min={0}
                      max={255}
                      step={1}
                      value={store.bitmapWand.tolerance}
                      onChange={(e) => store.setBitmapWand({ tolerance: Number(e.target.value) })}
                    />
                  </label>
                  <div className="bitmap-tool-hint">Click to select similar contiguous pixels. Shift adds, Alt subtracts.</div>
                </div>
              )}

              {store.activeBitmapTool === "bitmap-lasso" && (
                <div className="bitmap-tool-hint">
                  Draw a freehand loop to select raster pixels. Shift adds, Alt subtracts. Switch to Move (V) to lift and reposition.
                </div>
              )}

              {store.activeBitmapTool === "bitmap-move" && (
                <div className="bitmap-tool-hint">
                  {store.bitmapSelection?.bounds
                    ? "Drag inside to move the selected pixels. Drag corner/edge handles to resize (Shift keeps proportions) or the top handle to rotate (Shift snaps to 15°)."
                    : "Drag inside to move the active layer's pixels. Drag corner/edge handles to resize (Shift keeps proportions) or the top handle to rotate (Shift snaps to 15°)."}
                </div>
              )}

              {store.activeBitmapTool === "bitmap-type" && (
                <div className="bitmap-subsection" data-testid="bitmap-type-controls">
                  <div className="bitmap-subhead">
                    <span className="prop-label">Bitmap Type</span>
                  </div>
                  <label className="num-field">
                    <span>Font</span>
                    <select
                      value={store.bitmapTypeSettings.fontFamily}
                      aria-label="Bitmap text font family"
                      onChange={(e) => {
                        const id = e.target.value;
                        store.updateBitmapTypeSettings({ fontFamily: id });
                        void ensureFontLoaded(id).then(() => setFontVersion((v) => v + 1));
                      }}
                    >
                      {fontOptions.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="num-field">
                    <span>Size (pt)</span>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      step={1}
                      value={store.bitmapTypeSettings.fontSize}
                      aria-label="Bitmap text font size"
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) store.updateBitmapTypeSettings({ fontSize: v });
                      }}
                    />
                  </label>
                  <div className="bitmap-pill-row">
                    <button
                      type="button"
                      className={`bitmap-pill-btn ${store.bitmapTypeSettings.fontWeight === "bold" ? "active" : ""}`}
                      aria-pressed={store.bitmapTypeSettings.fontWeight === "bold"}
                      onClick={() =>
                        store.updateBitmapTypeSettings({
                          fontWeight: store.bitmapTypeSettings.fontWeight === "bold" ? "normal" : "bold"
                        })
                      }
                    >
                      <strong>B</strong>
                    </button>
                    <button
                      type="button"
                      className={`bitmap-pill-btn ${store.bitmapTypeSettings.fontStyle === "italic" ? "active" : ""}`}
                      aria-pressed={store.bitmapTypeSettings.fontStyle === "italic"}
                      onClick={() =>
                        store.updateBitmapTypeSettings({
                          fontStyle: store.bitmapTypeSettings.fontStyle === "italic" ? "normal" : "italic"
                        })
                      }
                    >
                      <em>I</em>
                    </button>
                    {(["left", "center", "right"] as const).map((al) => (
                      <button
                        key={al}
                        type="button"
                        className={`bitmap-pill-btn ${store.bitmapTypeSettings.align === al ? "active" : ""}`}
                        aria-pressed={store.bitmapTypeSettings.align === al}
                        aria-label={`Align ${al}`}
                        onClick={() => store.updateBitmapTypeSettings({ align: al })}
                      >
                        {al === "left" ? "Left" : al === "center" ? "Center" : "Right"}
                      </button>
                    ))}
                  </div>
                  <div className="bitmap-tool-hint">
                    <span
                      className="bitmap-fg-swatch"
                      style={{ background: store.bitmapForegroundColor }}
                      aria-hidden="true"
                    />{" "}
                    Text uses the Bitmap Foreground Color ({store.bitmapForegroundColor.toUpperCase()}). Click the
                    notebook to type; Enter or Apply commits to a new layer, Esc cancels.
                  </div>
                </div>
              )}

              {store.activeBitmapTool === "bitmap-eyedropper" && (
                <div className="bitmap-subsection" data-testid="bitmap-eyedropper-controls">
                  <div className="bitmap-subhead">
                    <span className="prop-label">Sample Scope</span>
                  </div>
                  <div className="bitmap-pill-row">
                    <button
                      type="button"
                      className={`bitmap-pill-btn ${store.bitmapEyedropperScope === "all" ? "active" : ""}`}
                      onClick={() => store.setBitmapEyedropperScope("all")}
                    >
                      All Artwork
                    </button>
                    <button
                      type="button"
                      className={`bitmap-pill-btn ${store.bitmapEyedropperScope === "notebook" ? "active" : ""}`}
                      onClick={() => store.setBitmapEyedropperScope("notebook")}
                    >
                      Active Notebook Only
                    </button>
                  </div>
                  <div className="bitmap-tool-hint">
                    Samples vectors, gradients, and bitmaps anywhere on the artboard. Hold Shift for active notebook only.
                  </div>
                </div>
              )}

              {store.activeBitmapTool === "bitmap-marquee" && (
                <div className="bitmap-subsection" data-testid="bitmap-marquee-controls">
                  <div className="bitmap-subhead">
                    <span className="prop-label">Marquee Shape</span>
                  </div>
                  <div className="bitmap-pill-row">
                    <button
                      type="button"
                      className={`bitmap-pill-btn ${store.bitmapMarquee.shape === "rect" ? "active" : ""}`}
                      onClick={() => store.setBitmapMarquee((m) => ({ ...m, shape: "rect" }))}
                    >
                      Rectangle
                    </button>
                    <button
                      type="button"
                      className={`bitmap-pill-btn ${store.bitmapMarquee.shape === "ellipse" ? "active" : ""}`}
                      onClick={() => store.setBitmapMarquee((m) => ({ ...m, shape: "ellipse" }))}
                    >
                      Ellipse
                    </button>
                  </div>
                  <div className="bitmap-subhead" style={{ marginTop: 6 }}>
                    <span className="prop-label">Feather</span>
                    <span className="mono-val">{store.bitmapMarquee.feather} px</span>
                  </div>
                  <input
                    type="range"
                    className="insp-slider"
                    min={0}
                    max={40}
                    step={1}
                    aria-label="Marquee feather radius"
                    value={store.bitmapMarquee.feather}
                    onChange={(e) =>
                      store.setBitmapMarquee((m) => ({ ...m, feather: Number(e.target.value) }))
                    }
                  />
                </div>
              )}

              {store.activeBitmapTool === "bitmap-crop" && (
                <div className="bitmap-subsection" data-testid="bitmap-crop-controls">
                  <div className="bitmap-subhead">
                    <span className="prop-label">Crop Notebook</span>
                    {store.bitmapCropRect && (
                      <span className="mono-val">
                        {Math.round(store.bitmapCropRect.width)}×{Math.round(store.bitmapCropRect.height)} px
                      </span>
                    )}
                  </div>
                  <div className="bitmap-tool-hint">
                    Drag on the notebook to define the crop area. Crops all layers proportionally.
                  </div>
                  <div className="bitmap-pill-row" style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="bitmap-pill-btn active"
                      disabled={!store.bitmapCropRect}
                      onClick={() => void store.applyBitmapCrop()}
                    >
                      Apply Crop
                    </button>
                    <button
                      type="button"
                      className="bitmap-pill-btn"
                      disabled={!store.bitmapCropRect}
                      onClick={() => store.cancelBitmapCrop()}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {(store.activeBitmapTool === "bitmap-clone" || store.activeBitmapTool === "bitmap-heal") && (
                <div className="bitmap-subsection" data-testid="bitmap-clone-controls">
                  <div className="bitmap-subhead">
                    <span className="prop-label">
                      {store.activeBitmapTool === "bitmap-clone" ? "Clone Stamp" : "Healing Brush"}
                    </span>
                    <span className="mono-val">
                      {store.bitmapCloneSource
                        ? `Src ${Math.round(store.bitmapCloneSource.x)},${Math.round(store.bitmapCloneSource.y)}`
                        : "Alt+Click source"}
                    </span>
                  </div>
                  <div className="bitmap-subhead">
                    <span className="prop-label">Size</span>
                    <span className="mono-val">{store.bitmapClone.size} px</span>
                  </div>
                  <input
                    type="range"
                    className="insp-slider"
                    min={2}
                    max={200}
                    step={1}
                    aria-label="Clone brush size"
                    value={store.bitmapClone.size}
                    onChange={(e) => store.setBitmapClone((c) => ({ ...c, size: Number(e.target.value) }))}
                  />
                  <div className="bitmap-subhead">
                    <span className="prop-label">Hardness</span>
                    <span className="mono-val">{Math.round(store.bitmapClone.hardness * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    className="insp-slider"
                    min={5}
                    max={100}
                    step={1}
                    aria-label="Clone brush hardness"
                    value={Math.round(store.bitmapClone.hardness * 100)}
                    onChange={(e) =>
                      store.setBitmapClone((c) => ({ ...c, hardness: Number(e.target.value) / 100 }))
                    }
                  />
                  <div className="bitmap-subhead">
                    <span className="prop-label">Opacity</span>
                    <span className="mono-val">{Math.round(store.bitmapClone.opacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    className="insp-slider"
                    min={5}
                    max={100}
                    step={1}
                    aria-label="Clone brush opacity"
                    value={Math.round(store.bitmapClone.opacity * 100)}
                    onChange={(e) =>
                      store.setBitmapClone((c) => ({ ...c, opacity: Number(e.target.value) / 100 }))
                    }
                  />
                </div>
              )}

              {store.activeBitmapTool === "bitmap-retouch" && (
                <div className="bitmap-subsection" data-testid="bitmap-retouch-controls">
                  <div className="bitmap-subhead">
                    <span className="prop-label">Retouch Mode</span>
                  </div>
                  <div className="bitmap-pill-row" style={{ flexWrap: "wrap" }}>
                    {(["smudge", "blur", "sharpen", "dodge", "burn"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={`bitmap-pill-btn ${store.bitmapRetouch.mode === mode ? "active" : ""}`}
                        onClick={() => store.setBitmapRetouch((r) => ({ ...r, mode }))}
                      >
                        {mode.charAt(0).toUpperCase() + mode.slice(1)}
                      </button>
                    ))}
                  </div>
                  <div className="bitmap-subhead" style={{ marginTop: 6 }}>
                    <span className="prop-label">Size</span>
                    <span className="mono-val">{store.bitmapRetouch.size} px</span>
                  </div>
                  <input
                    type="range"
                    className="insp-slider"
                    min={2}
                    max={150}
                    step={1}
                    aria-label="Retouch brush size"
                    value={store.bitmapRetouch.size}
                    onChange={(e) => store.setBitmapRetouch((r) => ({ ...r, size: Number(e.target.value) }))}
                  />
                  <div className="bitmap-subhead">
                    <span className="prop-label">Hardness</span>
                    <span className="mono-val">{Math.round(store.bitmapRetouch.hardness * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    className="insp-slider"
                    min={5}
                    max={100}
                    step={1}
                    aria-label="Retouch brush hardness"
                    value={Math.round(store.bitmapRetouch.hardness * 100)}
                    onChange={(e) =>
                      store.setBitmapRetouch((r) => ({ ...r, hardness: Number(e.target.value) / 100 }))
                    }
                  />
                  <div className="bitmap-subhead">
                    <span className="prop-label">Strength</span>
                    <span className="mono-val">{Math.round(store.bitmapRetouch.strength * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    className="insp-slider"
                    min={5}
                    max={100}
                    step={1}
                    aria-label="Retouch strength"
                    value={Math.round(store.bitmapRetouch.strength * 100)}
                    onChange={(e) =>
                      store.setBitmapRetouch((r) => ({ ...r, strength: Number(e.target.value) / 100 }))
                    }
                  />
                </div>
              )}

              {/* Non-Destructive Bitmap Layer Styles (fx) */}
              {store.activeBitmapNotebook && (() => {
                const activeLayer = getActiveLayer(store.activeBitmapNotebook);
                const styles = cloneBitmapLayerStyles(activeLayer.layerStyles);
                const activeFx = hasActiveLayerStyles(activeLayer.layerStyles);
                const previewFx = (next: BitmapLayerStyles) => {
                  store.previewBitmapLayerStyles(activeLayer.id, next);
                };
                const commitFx = (next: BitmapLayerStyles | undefined, label = "Update layer styles") => {
                  store.commitBitmapLayerStyles(activeLayer.id, next, label);
                };
                return (
                  <div className="bitmap-subsection fx-card" data-testid="bitmap-layer-styles">
                    <div className="bitmap-subhead">
                      <button
                        type="button"
                        className="fx-collapse-btn"
                        aria-expanded={fxOpen}
                        onClick={() => setFxOpen((v) => !v)}
                      >
                        <span>{fxOpen ? "▾" : "▸"} Layer Styles (fx)</span>
                        {activeFx && <span className="fx-badge">fx</span>}
                      </button>
                      {activeFx && (
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() => commitFx(undefined, "Clear layer styles")}
                        >
                          Clear Styles
                        </button>
                      )}
                    </div>
                    {fxOpen && (
                      <div className="fx-body">
                        {/* 1. Drop Shadow */}
                        <div className="fx-style-block">
                          <label className="fx-toggle-row">
                            <input
                              type="checkbox"
                              checked={styles.dropShadow.enabled}
                              onChange={(e) =>
                                commitFx({ ...styles, dropShadow: { ...styles.dropShadow, enabled: e.target.checked } }, "Toggle Drop Shadow")
                              }
                            />
                            <span>Drop Shadow</span>
                            <input
                              type="color"
                              value={styles.dropShadow.color}
                              onChange={(e) => commitFx({ ...styles, dropShadow: { ...styles.dropShadow, color: e.target.value } }, "Drop Shadow color")}
                            />
                          </label>
                          {styles.dropShadow.enabled && (
                            <div className="fx-sliders">
                              <label><span>Opacity {Math.round(styles.dropShadow.opacity * 100)}%</span><input type="range" min={0} max={100} value={Math.round(styles.dropShadow.opacity * 100)} onChange={(e) => previewFx({ ...styles, dropShadow: { ...styles.dropShadow, opacity: Number(e.target.value) / 100 } })} onPointerUp={() => commitFx(styles, "Drop Shadow opacity")} /></label>
                              <label><span>Offset X {styles.dropShadow.offsetX}px</span><input type="range" min={-60} max={60} value={styles.dropShadow.offsetX} onChange={(e) => previewFx({ ...styles, dropShadow: { ...styles.dropShadow, offsetX: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Drop Shadow offset X")} /></label>
                              <label><span>Offset Y {styles.dropShadow.offsetY}px</span><input type="range" min={-60} max={60} value={styles.dropShadow.offsetY} onChange={(e) => previewFx({ ...styles, dropShadow: { ...styles.dropShadow, offsetY: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Drop Shadow offset Y")} /></label>
                              <label><span>Blur {styles.dropShadow.blur}px</span><input type="range" min={0} max={40} value={styles.dropShadow.blur} onChange={(e) => previewFx({ ...styles, dropShadow: { ...styles.dropShadow, blur: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Drop Shadow blur")} /></label>
                            </div>
                          )}
                        </div>

                        {/* 2. Stroke (Outline) */}
                        <div className="fx-style-block">
                          <label className="fx-toggle-row">
                            <input
                              type="checkbox"
                              checked={styles.stroke.enabled}
                              onChange={(e) =>
                                commitFx({ ...styles, stroke: { ...styles.stroke, enabled: e.target.checked } }, "Toggle Stroke")
                              }
                            />
                            <span>Stroke (Outline)</span>
                            <input
                              type="color"
                              value={styles.stroke.color}
                              onChange={(e) => commitFx({ ...styles, stroke: { ...styles.stroke, color: e.target.value } }, "Stroke color")}
                            />
                          </label>
                          {styles.stroke.enabled && (
                            <div className="fx-sliders">
                              <label><span>Size {styles.stroke.size}px</span><input type="range" min={1} max={32} value={styles.stroke.size} onChange={(e) => previewFx({ ...styles, stroke: { ...styles.stroke, size: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Stroke size")} /></label>
                              <label><span>Opacity {Math.round(styles.stroke.opacity * 100)}%</span><input type="range" min={0} max={100} value={Math.round(styles.stroke.opacity * 100)} onChange={(e) => previewFx({ ...styles, stroke: { ...styles.stroke, opacity: Number(e.target.value) / 100 } })} onPointerUp={() => commitFx(styles, "Stroke opacity")} /></label>
                              <label>
                                <span>Position</span>
                                <select
                                  value={styles.stroke.position}
                                  onChange={(e) =>
                                    commitFx({ ...styles, stroke: { ...styles.stroke, position: e.target.value as BitmapStrokePosition } }, "Stroke position")
                                  }
                                >
                                  <option value="outside">Outside</option>
                                  <option value="center">Center</option>
                                  <option value="inside">Inside</option>
                                </select>
                              </label>
                            </div>
                          )}
                        </div>

                        {/* 3. Outer Glow */}
                        <div className="fx-style-block">
                          <label className="fx-toggle-row">
                            <input
                              type="checkbox"
                              checked={styles.outerGlow.enabled}
                              onChange={(e) =>
                                commitFx({ ...styles, outerGlow: { ...styles.outerGlow, enabled: e.target.checked } }, "Toggle Outer Glow")
                              }
                            />
                            <span>Outer Glow</span>
                            <input
                              type="color"
                              value={styles.outerGlow.color}
                              onChange={(e) => commitFx({ ...styles, outerGlow: { ...styles.outerGlow, color: e.target.value } }, "Outer Glow color")}
                            />
                          </label>
                          {styles.outerGlow.enabled && (
                            <div className="fx-sliders">
                              <label><span>Opacity {Math.round(styles.outerGlow.opacity * 100)}%</span><input type="range" min={0} max={100} value={Math.round(styles.outerGlow.opacity * 100)} onChange={(e) => previewFx({ ...styles, outerGlow: { ...styles.outerGlow, opacity: Number(e.target.value) / 100 } })} onPointerUp={() => commitFx(styles, "Outer Glow opacity")} /></label>
                              <label><span>Blur {styles.outerGlow.blur}px</span><input type="range" min={1} max={40} value={styles.outerGlow.blur} onChange={(e) => previewFx({ ...styles, outerGlow: { ...styles.outerGlow, blur: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Outer Glow blur")} /></label>
                              <label><span>Spread {styles.outerGlow.spread}px</span><input type="range" min={0} max={20} value={styles.outerGlow.spread} onChange={(e) => previewFx({ ...styles, outerGlow: { ...styles.outerGlow, spread: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Outer Glow spread")} /></label>
                            </div>
                          )}
                        </div>

                        {/* 4. Inner Glow */}
                        <div className="fx-style-block">
                          <label className="fx-toggle-row">
                            <input
                              type="checkbox"
                              checked={styles.innerGlow.enabled}
                              onChange={(e) =>
                                commitFx({ ...styles, innerGlow: { ...styles.innerGlow, enabled: e.target.checked } }, "Toggle Inner Glow")
                              }
                            />
                            <span>Inner Glow</span>
                            <input
                              type="color"
                              value={styles.innerGlow.color}
                              onChange={(e) => commitFx({ ...styles, innerGlow: { ...styles.innerGlow, color: e.target.value } }, "Inner Glow color")}
                            />
                          </label>
                          {styles.innerGlow.enabled && (
                            <div className="fx-sliders">
                              <label><span>Opacity {Math.round(styles.innerGlow.opacity * 100)}%</span><input type="range" min={0} max={100} value={Math.round(styles.innerGlow.opacity * 100)} onChange={(e) => previewFx({ ...styles, innerGlow: { ...styles.innerGlow, opacity: Number(e.target.value) / 100 } })} onPointerUp={() => commitFx(styles, "Inner Glow opacity")} /></label>
                              <label><span>Blur {styles.innerGlow.blur}px</span><input type="range" min={1} max={40} value={styles.innerGlow.blur} onChange={(e) => previewFx({ ...styles, innerGlow: { ...styles.innerGlow, blur: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Inner Glow blur")} /></label>
                            </div>
                          )}
                        </div>

                        {/* 5. Color Overlay */}
                        <div className="fx-style-block">
                          <label className="fx-toggle-row">
                            <input
                              type="checkbox"
                              checked={styles.colorOverlay.enabled}
                              onChange={(e) =>
                                commitFx({ ...styles, colorOverlay: { ...styles.colorOverlay, enabled: e.target.checked } }, "Toggle Color Overlay")
                              }
                            />
                            <span>Color Overlay</span>
                            <input
                              type="color"
                              value={styles.colorOverlay.color}
                              onChange={(e) => commitFx({ ...styles, colorOverlay: { ...styles.colorOverlay, color: e.target.value } }, "Color Overlay color")}
                            />
                          </label>
                          {styles.colorOverlay.enabled && (
                            <div className="fx-sliders">
                              <label><span>Opacity {Math.round(styles.colorOverlay.opacity * 100)}%</span><input type="range" min={0} max={100} value={Math.round(styles.colorOverlay.opacity * 100)} onChange={(e) => previewFx({ ...styles, colorOverlay: { ...styles.colorOverlay, opacity: Number(e.target.value) / 100 } })} onPointerUp={() => commitFx(styles, "Color Overlay opacity")} /></label>
                              <label>
                                <span>Blend</span>
                                <select
                                  value={styles.colorOverlay.blendMode}
                                  onChange={(e) =>
                                    commitFx({ ...styles, colorOverlay: { ...styles.colorOverlay, blendMode: e.target.value as BitmapBlendMode } }, "Color Overlay blend")
                                  }
                                >
                                  <option value="source-over">Normal</option>
                                  <option value="multiply">Multiply</option>
                                  <option value="screen">Screen</option>
                                  <option value="overlay">Overlay</option>
                                </select>
                              </label>
                            </div>
                          )}
                        </div>

                        {/* 6. Bevel & Emboss */}
                        <div className="fx-style-block">
                          <label className="fx-toggle-row">
                            <input
                              type="checkbox"
                              checked={styles.bevel.enabled}
                              onChange={(e) =>
                                commitFx({ ...styles, bevel: { ...styles.bevel, enabled: e.target.checked } }, "Toggle Bevel & Emboss")
                              }
                            />
                            <span>Bevel &amp; Emboss</span>
                          </label>
                          {styles.bevel.enabled && (
                            <div className="fx-sliders">
                              <label><span>Size {styles.bevel.size}px</span><input type="range" min={1} max={24} value={styles.bevel.size} onChange={(e) => previewFx({ ...styles, bevel: { ...styles.bevel, size: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Bevel size")} /></label>
                              <label><span>Angle {styles.bevel.angle}°</span><input type="range" min={0} max={360} value={styles.bevel.angle} onChange={(e) => previewFx({ ...styles, bevel: { ...styles.bevel, angle: Number(e.target.value) } })} onPointerUp={() => commitFx(styles, "Bevel angle")} /></label>
                              <label><span>Highlight {Math.round(styles.bevel.highlightOpacity * 100)}%</span><input type="range" min={0} max={100} value={Math.round(styles.bevel.highlightOpacity * 100)} onChange={(e) => previewFx({ ...styles, bevel: { ...styles.bevel, highlightOpacity: Number(e.target.value) / 100 } })} onPointerUp={() => commitFx(styles, "Bevel highlight")} /></label>
                              <label><span>Shadow {Math.round(styles.bevel.shadowOpacity * 100)}%</span><input type="range" min={0} max={100} value={Math.round(styles.bevel.shadowOpacity * 100)} onChange={(e) => previewFx({ ...styles, bevel: { ...styles.bevel, shadowOpacity: Number(e.target.value) / 100 } })} onPointerUp={() => commitFx(styles, "Bevel shadow")} /></label>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Color & Tone Adjustments */}
              <div className="bitmap-subsection" data-testid="bitmap-adjustments-section">
                <div className="bitmap-subhead">
                  <span className="prop-label">Color &amp; Tone Adjustments</span>
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => setAdjOpen((v) => !v)}
                  >
                    {adjOpen ? "Hide" : "Open"}
                  </button>
                </div>
                {adjOpen && (
                  <div className="bitmap-adjustments-body">
                    <div className="bitmap-subhead">
                      <span>Brightness</span>
                      <span className="mono-val">{adjParams.brightness}</span>
                    </div>
                    <input
                      type="range"
                      className="insp-slider"
                      min={-100}
                      max={100}
                      step={1}
                      value={adjParams.brightness}
                      onChange={(e) => setAdjParams((p) => ({ ...p, brightness: Number(e.target.value) }))}
                    />
                    <div className="bitmap-subhead">
                      <span>Contrast</span>
                      <span className="mono-val">{adjParams.contrast}</span>
                    </div>
                    <input
                      type="range"
                      className="insp-slider"
                      min={-100}
                      max={100}
                      step={1}
                      value={adjParams.contrast}
                      onChange={(e) => setAdjParams((p) => ({ ...p, contrast: Number(e.target.value) }))}
                    />
                    <div className="bitmap-subhead">
                      <span>Exposure (EV)</span>
                      <span className="mono-val">{adjParams.exposure.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      className="insp-slider"
                      min={-2}
                      max={2}
                      step={0.05}
                      value={adjParams.exposure}
                      onChange={(e) => setAdjParams((p) => ({ ...p, exposure: Number(e.target.value) }))}
                    />
                    <div className="bitmap-subhead">
                      <span>Hue</span>
                      <span className="mono-val">{adjParams.hue}°</span>
                    </div>
                    <input
                      type="range"
                      className="insp-slider"
                      min={-180}
                      max={180}
                      step={1}
                      value={adjParams.hue}
                      onChange={(e) => setAdjParams((p) => ({ ...p, hue: Number(e.target.value) }))}
                    />
                    <div className="bitmap-subhead">
                      <span>Saturation</span>
                      <span className="mono-val">{adjParams.saturation}</span>
                    </div>
                    <input
                      type="range"
                      className="insp-slider"
                      min={-100}
                      max={100}
                      step={1}
                      value={adjParams.saturation}
                      onChange={(e) => setAdjParams((p) => ({ ...p, saturation: Number(e.target.value) }))}
                    />
                    <div className="bitmap-subhead">
                      <span>Lightness</span>
                      <span className="mono-val">{adjParams.lightness}</span>
                    </div>
                    <input
                      type="range"
                      className="insp-slider"
                      min={-100}
                      max={100}
                      step={1}
                      value={adjParams.lightness}
                      onChange={(e) => setAdjParams((p) => ({ ...p, lightness: Number(e.target.value) }))}
                    />
                    <div className="bitmap-subhead">
                      <span>Levels: Black / Gamma / White</span>
                      <span className="mono-val">
                        {adjParams.levelsBlack}/{adjParams.levelsGamma.toFixed(2)}/{adjParams.levelsWhite}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="insp-slider"
                      min={0}
                      max={250}
                      step={1}
                      aria-label="Levels black point"
                      value={adjParams.levelsBlack}
                      onChange={(e) => setAdjParams((p) => ({ ...p, levelsBlack: Number(e.target.value) }))}
                    />
                    <input
                      type="range"
                      className="insp-slider"
                      min={0.2}
                      max={3.0}
                      step={0.05}
                      aria-label="Levels gamma"
                      value={adjParams.levelsGamma}
                      onChange={(e) => setAdjParams((p) => ({ ...p, levelsGamma: Number(e.target.value) }))}
                    />
                    <input
                      type="range"
                      className="insp-slider"
                      min={5}
                      max={255}
                      step={1}
                      aria-label="Levels white point"
                      value={adjParams.levelsWhite}
                      onChange={(e) => setAdjParams((p) => ({ ...p, levelsWhite: Number(e.target.value) }))}
                    />
                    <div className="bitmap-pill-row" style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className="bitmap-pill-btn active"
                        disabled={isNeutralAdjustments(adjParams)}
                        onClick={() => {
                          const params = { ...adjParams };
                          adjBaseRef.current = null;
                          setLiveBitmapLayerOverride(null);
                          setAdjParams(DEFAULT_BITMAP_ADJUSTMENTS);
                          void store.applyBitmapAdjustments(params);
                        }}
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        className="bitmap-pill-btn"
                        disabled={isNeutralAdjustments(adjParams)}
                        onClick={() => {
                          adjBaseRef.current = null;
                          setLiveBitmapLayerOverride(null);
                          setAdjParams(DEFAULT_BITMAP_ADJUSTMENTS);
                          invalidateNotebookComposite(store.activeBitmapNotebook?.id);
                        }}
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {(store.bitmapSelection?.bounds ||
                store.activeBitmapTool === "bitmap-marquee" ||
                store.activeBitmapTool === "bitmap-lasso" ||
                store.activeBitmapTool === "bitmap-wand") && (
                <div className="bitmap-subsection">
                  <div className="bitmap-subhead">
                    <span className="prop-label">Selection</span>
                    {store.bitmapSelection?.bounds && (
                      <span className="mono-val">
                        {store.bitmapSelection.bounds.width}×{store.bitmapSelection.bounds.height}
                      </span>
                    )}
                  </div>
                  <div className="bitmap-pill-row">
                    <button
                      type="button"
                      className="bitmap-pill-btn"
                      disabled={!store.bitmapSelection?.bounds}
                      title="Deselect (Ctrl+D)"
                      onClick={() => {
                        store.clearBitmapSelection();
                        store.showBitmapHud("Deselected");
                      }}
                    >
                      Deselect
                    </button>
                    <button
                      type="button"
                      className="bitmap-pill-btn"
                      title="Invert selection mask"
                      onClick={() => store.invertBitmapSelection()}
                    >
                      Invert
                    </button>
                    <button
                      type="button"
                      className="bitmap-pill-btn"
                      disabled={!store.bitmapSelection?.bounds}
                      title="Clear selected pixels (Del)"
                      onClick={() => store.clearSelectedBitmapPixels()}
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {store.studioMode === "vector" && store.activeTool === "pencil" && (
            <div className="pencil-smoothing-card" data-testid="pencil-smoothing-card">
              <div className="pencil-smoothing-head">
                <span className="prop-label">Pencil Smoothing</span>
                <span className="mono-val">{store.pencilSmoothing} / 10</span>
              </div>
              <input
                type="range"
                min={0}
                max={10}
                step={1}
                aria-label="Pencil Smoothing"
                value={store.pencilSmoothing}
                onChange={(e) => store.setPencilSmoothing(Number(e.target.value))}
              />
              <div className="pencil-smoothing-ends">
                <span>Accurate</span>
                <span>Smooth</span>
              </div>
            </div>
          )}

          {store.studioMode === "vector" && (
          <>
          {/* Fill & Stroke Target Pills */}
          <div className="prop-row">
            <button
              type="button"
              className={`target-chip ${colorTarget === "fill" && !isMeshColorTarget ? "active" : ""}`}
              onClick={() => store.setColorTarget("fill")}
            >
              <span
                className="chip-dot"
                style={{ background: activeStyle.fill ?? "transparent" }}
              />
              <span>Fill</span>
            </button>
            <div className="color-controls">
              <span className="hex-text">{activeStyle.fill ?? "None"}</span>
              <button
                type="button"
                className={`mini-btn ${activeStyle.fill === null ? "active" : ""}`}
                onClick={() =>
                  store.updateSelectedStyle({ fill: activeStyle.fill ? null : "#a855f7" })
                }
              >
                {activeStyle.fill ? "None" : "Enable"}
              </button>
            </div>
          </div>

          <div className="prop-row">
            <button
              type="button"
              className={`target-chip ${colorTarget === "stroke" && !isMeshColorTarget ? "active" : ""}`}
              onClick={() => store.setColorTarget("stroke")}
            >
              <span
                className="chip-dot stroke-dot"
                style={{ borderColor: activeStyle.stroke ?? "#6d5c99" }}
              />
              <span>Stroke</span>
            </button>
            <div className="color-controls">
              <span className="hex-text">{activeStyle.stroke ?? "None"}</span>
              <button
                type="button"
                className={`mini-btn ${activeStyle.stroke === null ? "active" : ""}`}
                onClick={() =>
                  store.updateSelectedStyle({ stroke: activeStyle.stroke ? null : "#0f172a" })
                }
              >
                {activeStyle.stroke ? "None" : "Enable"}
              </button>
            </div>
          </div>

          {/* Stroke Width & Opacity */}
          <div className="prop-grid-2">
            <label className="num-field">
              <span>Width ({unit})</span>
              <input
                type="number"
                min={0}
                step={strokeStep}
                value={pxToUnitInput(activeStyle.strokeWidth, unit)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isFinite(val)) return;
                  store.updateSelectedStyle({ strokeWidth: Math.max(0, unitToPx(val, unit)) });
                }}
              />
            </label>
            <label className="num-field">
              <span>Opacity %</span>
              <input
                type="number"
                min={0}
                max={100}
                step={5}
                value={Math.round(activeStyle.opacity * 100)}
                onChange={(e) =>
                  store.updateSelectedStyle({
                    opacity: Math.max(0, Math.min(100, Number(e.target.value))) / 100
                  })
                }
              />
            </label>
          </div>

          {/* Cap & Join */}
          <div className="prop-grid-2">
            <label className="num-field">
              <span>Cap</span>
              <select
                value={activeStyle.strokeCap}
                onChange={(e) =>
                  store.updateSelectedStyle({ strokeCap: e.target.value as StrokeCap })
                }
              >
                <option value="butt">Butt</option>
                <option value="round">Round</option>
                <option value="square">Square</option>
              </select>
            </label>
            <label className="num-field">
              <span>Join</span>
              <select
                value={activeStyle.strokeJoin}
                onChange={(e) =>
                  store.updateSelectedStyle({ strokeJoin: e.target.value as StrokeJoin })
                }
              >
                <option value="miter">Miter</option>
                <option value="round">Round</option>
                <option value="bevel">Bevel</option>
              </select>
            </label>
          </div>

          {/* Transform X, Y, W, H in active unit */}
          {bounds && (
            <>
              <div className="prop-grid-2">
                <label className="num-field">
                  <span>X ({unit})</span>
                  <input
                    type="number"
                    step={posStep}
                    value={pxToUnitInput(bounds.x, unit)}
                    onChange={(e) => applyTransformNumber("x", e.target.value)}
                  />
                </label>
                <label className="num-field">
                  <span>Y ({unit})</span>
                  <input
                    type="number"
                    step={posStep}
                    value={pxToUnitInput(bounds.y, unit)}
                    onChange={(e) => applyTransformNumber("y", e.target.value)}
                  />
                </label>
                <label className="num-field">
                  <span>W ({unit})</span>
                  <input
                    type="number"
                    min={0.01}
                    step={posStep}
                    value={pxToUnitInput(bounds.width, unit)}
                    onChange={(e) => applyTransformNumber("w", e.target.value)}
                  />
                </label>
                <label className="num-field">
                  <span>H ({unit})</span>
                  <input
                    type="number"
                    min={0.01}
                    step={posStep}
                    value={pxToUnitInput(bounds.height, unit)}
                    onChange={(e) => applyTransformNumber("h", e.target.value)}
                  />
                </label>
              </div>

              {(store.canGroup || store.canUngroup) && (
                <div className="prop-grid-2">
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={!store.canGroup}
                    onClick={store.groupSelection}
                    title="Group selected objects (Ctrl+G)"
                  >
                    Group
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={!store.canUngroup}
                    onClick={store.ungroupSelection}
                    title="Ungroup selected objects (Ctrl+Shift+G)"
                  >
                    Ungroup
                  </button>
                </div>
              )}

              {(store.canClipMask || store.canReleaseClipMask) && (
                <div className="prop-grid-2">
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={!store.canClipMask}
                    onClick={store.makeClippingMask}
                    title="Make Clipping Mask using topmost shape (Ctrl+7)"
                  >
                    Clip Mask
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={!store.canReleaseClipMask}
                    onClick={store.releaseClippingMask}
                    title="Release Clipping Mask (Ctrl+Alt+7)"
                  >
                    Release Clip
                  </button>
                </div>
              )}

              {(store.canCompound || store.canReleaseCompound) && (
                <div className="prop-grid-2">
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={!store.canCompound}
                    onClick={store.makeCompoundPath}
                    title="Combine selected paths into one Compound Path (Ctrl+8)"
                  >
                    Compound
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    disabled={!store.canReleaseCompound}
                    onClick={store.releaseCompoundPath}
                    title="Release Compound Path back into individual paths (Ctrl+Alt+8)"
                  >
                    Release Cmpd
                  </button>
                </div>
              )}

              {selectedPaths.some((p) => p.kind !== "path" && p.kind !== "text") && (
                <button
                  type="button"
                  className="full-btn"
                  onClick={store.convertSelectedToPath}
                  title="Mark shape as freeform editable Bézier path"
                >
                  Convert Shape to Path
                </button>
              )}
            </>
          )}
        
          {/* Select Similar (Ctrl+Alt+A) */}
          <div className="select-similar-box">
            <div className="subpanel-title">Select Similar (Ctrl+Alt+A)</div>
            <div className="select-similar-row">
              <select
                className="select-input"
                value={store.selectSimilarMode}
                aria-label="Select Similar match mode"
                onChange={(e) => store.setSelectSimilarMode(e.target.value as SelectSimilarMode)}
              >
                <option value="fillAndStroke">Fill &amp; Stroke</option>
                <option value="fill">Fill Color</option>
                <option value="stroke">Stroke Color</option>
                <option value="strokeWeight">Stroke Weight</option>
                <option value="fillStrokeWeight">Fill + Stroke + Weight</option>
              </select>
              <button
                type="button"
                className="mini-btn"
                disabled={selectedPaths.length === 0}
                onClick={() => store.selectSimilar()}
                title="Select all visible unlocked objects matching this attribute (Ctrl+Alt+A)"
              >
                Select
              </button>
            </div>
          </div>

          {/* Gradient Mesh controls when Mesh tool or meshed object is active */}
          {showMeshControls && (
            <div className="mesh-inline-wrap">
              <div className="subpanel-title">Gradient Mesh</div>
              <div className="panel-body">
            {!hasMeshSelected ? (
              <button
                type="button"
                className="full-btn accent-btn"
                disabled={selectedPaths.filter((p) => p.closed && p.kind !== "text").length === 0}
                onClick={store.initMeshOnSelected}
              >
                Create 3 × 3 Gradient Mesh
              </button>
            ) : (
              <div className="prop-grid-3">
                <button type="button" className="mini-btn" onClick={store.addMeshRowToSelected}>
                  + Row
                </button>
                <button type="button" className="mini-btn" onClick={store.addMeshColToSelected}>
                  + Col
                </button>
                <button type="button" className="mini-btn danger-btn" onClick={store.clearSelectedMesh}>
                  Clear
                </button>
              </div>
            )}
          </div>
            </div>
          )}
          </>
          )}

        </div>
          )
        };
      case "pathfinder":
        return {
          badge: "10 Ops",
          body: <PathfinderPanel store={store} />
        };
      case "colors": {
        const isBmp = store.studioMode === "bitmap";
        return {
          badge: isBmp ? "Foreground" : colorTargetLabel,
          body: (
            <div className="panel-body">
              <ColorPicker
                color={isBmp ? store.bitmapForegroundColor : store.activePickedColor}
                targetLabel={isBmp ? "Foreground" : colorTargetLabel}
                eyedropperActive={
                  isBmp ? store.activeBitmapTool === "bitmap-eyedropper" : store.activeTool === "eyedropper"
                }
                onChange={(hex) =>
                  isBmp ? store.setBitmapForegroundColor(hex) : store.applySwatchColor(hex)
                }
                onToggleEyedropper={() => {
                  if (isBmp) {
                    store.setActiveBitmapTool(
                      store.activeBitmapTool === "bitmap-eyedropper" ? "bitmap-brush" : "bitmap-eyedropper"
                    );
                  } else {
                    store.setActiveTool(store.activeTool === "eyedropper" ? "select" : "eyedropper");
                  }
                }}
                onSaveSwatch={(hex) => store.addCustomSwatch(hex)}
              />
            </div>
          )
        };
      }
      case "align":
        return {
          body: <AlignPanel store={store} />
        };
      case "gradient":
        return {
          body: <GradientPanel store={store} />
        };

      case "swatches": {
        const activeLib = store.activeSwatchLibrary;
        const allSwatches = activeLib?.swatches ?? [];
        const query = swatchSearch.trim().toLowerCase();
        const visibleSwatches = query
          ? allSwatches.filter(
              (sw) =>
                sw.name.toLowerCase().includes(query) ||
                sw.hex.toLowerCase().includes(query) ||
                (sw.code && sw.code.toLowerCase().includes(query))
            )
          : allSwatches;
        const isDefaultLib = activeLib?.id === DEFAULT_LIBRARY_ID;
        const canDeleteLib = Boolean(activeLib && !activeLib.builtIn);

        const handleExportLibrary = () => {
          if (!activeLib) return;
          const json = serializeSwatchLibraryToJson(activeLib);
          const blob = new Blob([json], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${activeLib.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "swatches"}.json`;
          a.click();
          URL.revokeObjectURL(url);
          store.setStatusMessage(`Exported "${activeLib.name}" (${activeLib.swatches.length} swatches)`);
        };

        const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          const text = await file.text();
          store.importSwatchLibrary(file.name, text);
          setSwatchSearch("");
          setSelectedSwatchId(null);
        };

        const handleCreateLibrary = () => {
          const trimmed = newLibName.trim();
          if (!trimmed) return;
          store.createSwatchLibrary(trimmed);
          setNewLibName("");
          setNewLibOpen(false);
          setSwatchSearch("");
          setSelectedSwatchId(null);
        };

        return {
          badge: allSwatches.length,
          body: (
            <div className="panel-body">
              <div className="swatch-lib-bar">
                <select
                  className="swatch-lib-select"
                  data-testid="swatch-library-select"
                  aria-label="Swatch library"
                  value={store.activeSwatchLibraryId}
                  onChange={(e) => {
                    store.setActiveSwatchLibraryId(e.target.value);
                    setSwatchSearch("");
                    setSelectedSwatchId(null);
                  }}
                >
                  {store.swatchLibraries.map((lib) => (
                    <option key={lib.id} value={lib.id}>
                      {lib.name} ({lib.swatches.length})
                    </option>
                  ))}
                </select>
                <div className="swatch-lib-actions">
                  <button
                    type="button"
                    className={`mini-btn ${newLibOpen ? "active" : ""}`}
                    data-testid="new-swatch-library-btn"
                    title="Create a new empty swatch library"
                    onClick={() => setNewLibOpen((v) => !v)}
                  >
                    + New
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="import-swatch-library-btn"
                    title="Import a swatch library (.json, .csv, or .gpl)"
                    onClick={() => swatchImportRef.current?.click()}
                  >
                    Import
                  </button>
                  <input
                    ref={swatchImportRef}
                    type="file"
                    accept=".json,.csv,.gpl"
                    data-testid="import-swatch-library-input"
                    style={{ display: "none" }}
                    onChange={handleImportFile}
                  />
                  <button
                    type="button"
                    className="mini-btn"
                    data-testid="export-swatch-library-btn"
                    title="Export active swatch library as JSON"
                    onClick={handleExportLibrary}
                  >
                    Export
                  </button>
                  {isDefaultLib ? (
                    <button
                      type="button"
                      className="mini-btn"
                      data-testid="reset-default-swatches-btn"
                      title="Restore the 16 default starter swatches"
                      onClick={() => {
                        store.resetDefaultSwatchLibrary();
                        setSelectedSwatchId(null);
                      }}
                    >
                      Reset
                    </button>
                  ) : canDeleteLib && activeLib ? (
                    <button
                      type="button"
                      className="mini-btn danger"
                      data-testid="delete-swatch-library-btn"
                      title={`Delete library "${activeLib.name}"`}
                      onClick={() => {
                        store.deleteSwatchLibrary(activeLib.id);
                        setSelectedSwatchId(null);
                      }}
                    >
                      Del Lib
                    </button>
                  ) : null}
                </div>
              </div>

              {newLibOpen && (
                <div
                  className="swatch-new-lib-row"
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Escape") setNewLibOpen(false);
                    else if (e.key === "Enter") handleCreateLibrary();
                  }}
                >
                  <input
                    type="text"
                    className="swatch-search-input"
                    placeholder="New library name..."
                    value={newLibName}
                    autoFocus
                    onChange={(e) => setNewLibName(e.target.value)}
                  />
                  <button type="button" className="mini-btn primary" onClick={handleCreateLibrary}>
                    Create
                  </button>
                </div>
              )}

              <input
                type="text"
                className="swatch-search-input"
                data-testid="swatch-search-input"
                placeholder="Filter by name, code, or hex..."
                value={swatchSearch}
                onChange={(e) => setSwatchSearch(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
              />

              <div
                className="swatch-grid"
                data-testid="unified-swatch-grid"
                onKeyDown={(e) => {
                  if ((e.key === "Delete" || e.key === "Backspace") && selectedSwatchId) {
                    e.preventDefault();
                    e.stopPropagation();
                    store.removeCustomSwatch(selectedSwatchId);
                    setSelectedSwatchId(null);
                  }
                }}
              >
                <button
                  type="button"
                  className="swatch-item none-swatch"
                  title="No Color (/)"
                  onClick={() => store.applySwatchColor(null)}
                />
                {visibleSwatches.map((sw) => {
                  const isSelected = selectedSwatchId === sw.id;
                  const codePrefix = sw.code ? `[${sw.code}] ` : "";
                  const tip = sw.gradient
                    ? `${codePrefix}${sw.name} (${sw.gradient.type} gradient) — right-click or Del to delete`
                    : `${codePrefix}${sw.name} (${sw.hex}) — right-click or Del to delete`;
                  return (
                    <div
                      key={sw.id}
                      className={`custom-swatch-wrap ${isSelected ? "selected-swatch" : ""}`}
                      data-testid="swatch-tile-item"
                      data-swatch-id={sw.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        store.removeCustomSwatch(sw.id);
                        if (selectedSwatchId === sw.id) setSelectedSwatchId(null);
                      }}
                    >
                      <button
                        type="button"
                        className="swatch-item"
                        style={
                          sw.gradient
                            ? { background: gradientToCss(sw.gradient) }
                            : { backgroundColor: sw.hex }
                        }
                        title={tip}
                        onClick={() => {
                          setSelectedSwatchId(sw.id);
                          if (sw.gradient) store.applyFillGradient(sw.gradient);
                          else if (store.studioMode === "bitmap") store.setBitmapForegroundColor(sw.hex);
                          else store.applySwatchColor(sw.hex);
                        }}
                      />
                      <button
                        type="button"
                        className="custom-swatch-del"
                        title={`Delete ${sw.name}`}
                        aria-label={`Delete ${sw.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          store.removeCustomSwatch(sw.id);
                          if (selectedSwatchId === sw.id) setSelectedSwatchId(null);
                        }}
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  className={`swatch-item swatch-add-tile ${swatchCreatorOpen ? "active" : ""}`}
                  data-testid="add-custom-swatch-tile"
                  title="Add swatch to active library"
                  aria-label="Add swatch to active library"
                  onClick={() => {
                    if (swatchCreatorOpen) setSwatchCreatorOpen(false);
                    else openSwatchCreator();
                  }}
                >
                  +
                </button>
              </div>

              {swatchCreatorOpen && (
                <div
                  className="custom-swatch-creator"
                  data-testid="custom-swatch-creator"
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Escape") setSwatchCreatorOpen(false);
                    else if (e.key === "Enter") handleAddCustomSwatch();
                  }}
                >
                  <div className="custom-swatch-creator-title">New Custom Swatch</div>
                  {activeGradient && (
                    <div className="custom-swatch-kind-row">
                      <button
                        type="button"
                        className={`mini-btn ${swatchDraftKind === "solid" ? "active" : ""}`}
                        onClick={() => setSwatchDraftKind("solid")}
                      >
                        Solid Color
                      </button>
                      <button
                        type="button"
                        className={`mini-btn ${swatchDraftKind === "gradient" ? "active" : ""}`}
                        onClick={() => setSwatchDraftKind("gradient")}
                      >
                        Active Gradient
                      </button>
                    </div>
                  )}
                  {swatchDraftKind === "gradient" && activeGradient ? (
                    <div
                      className="custom-swatch-grad-preview"
                      style={{ background: gradientToCss(activeGradient) }}
                      title={`${activeGradient.type} gradient (${activeGradient.stops.length} stops)`}
                    />
                  ) : (
                    <div className="custom-swatch-color-row">
                      <input
                        type="color"
                        className="custom-swatch-color-input"
                        aria-label="Pick swatch color"
                        value={/^#[0-9a-fA-F]{6}$/.test(swatchDraftHex) ? swatchDraftHex : "#2ef2d6"}
                        onChange={(e) => setSwatchDraftHex(e.target.value)}
                      />
                      <input
                        type="text"
                        className="custom-swatch-hex-input"
                        aria-label="Swatch hex color"
                        value={swatchDraftHex}
                        spellCheck={false}
                        onChange={(e) => setSwatchDraftHex(e.target.value)}
                      />
                    </div>
                  )}
                  <input
                    type="text"
                    className="custom-swatch-name-input"
                    aria-label="Swatch name"
                    placeholder={
                      swatchDraftKind === "gradient"
                        ? "Name (default: Custom Gradient)"
                        : `Name (default: ${swatchDraftHex.toUpperCase()})`
                    }
                    value={swatchDraftName}
                    onChange={(e) => setSwatchDraftName(e.target.value)}
                  />
                  <div className="custom-swatch-creator-actions">
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setSwatchCreatorOpen(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="mini-btn accent-btn"
                      data-testid="confirm-add-custom-swatch"
                      onClick={handleAddCustomSwatch}
                    >
                      Add Swatch
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        };
      }
      case "typography":
        return {
          badge: store.selectedTextPath ? "Text" : "Defaults",
          body: (
            <div className="panel-body">
            {store.selectedTextPath && (
              <label className="num-field">
                <span>Text Content</span>
                <textarea
                  className="text-content-input"
                  rows={2}
                  value={t.content}
                  onChange={(e) => store.updateSelectedText({ content: e.target.value })}
                />
              </label>
            )}

            {fontOptions.length > 8 && (
              <label className="num-field">
                <span>Filter Fonts ({fontOptions.length})</span>
                <input
                  type="text"
                  className="font-filter-input"
                  placeholder="Search fonts…"
                  value={fontFilter}
                  onChange={(e) => setFontFilter(e.target.value)}
                />
              </label>
            )}

            <div className="font-row">
              <label className="num-field" style={{ flex: 1 }}>
                <span>
                  Font Family{linkedFolderLabel ? ` (${linkedFolderLabel})` : ""}
                </span>
                <select
                  value={t.fontFamily}
                  onChange={(e) => void handleSelectFontFamily(e.target.value)}
                >
                  {fontOptions
                    .filter((f) => {
                      const q = fontFilter.trim().toLowerCase();
                      return !q || f.label.toLowerCase().includes(q) || f.id === t.fontFamily;
                    })
                    .map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}{f.lazy ? " •" : ""}
                      </option>
                    ))}
                </select>
              </label>
              <input
                ref={fontFileRef}
                type="file"
                accept=".ttf,.otf"
                style={{ display: "none" }}
                onChange={handleLoadLocalFont}
              />
              <button
                type="button"
                className="mini-btn font-upload-btn"
                title="Load a single local .TTF or .OTF font file offline"
                onClick={() => fontFileRef.current?.click()}
              >
                + TTF
              </button>
              <button
                type="button"
                className="mini-btn font-folder-btn"
                title="Link a Fonts folder (.ttf/.otf scanned lazily on demand; remembered between sessions in the desktop app)"
                onClick={() => void handleLinkFontsFolder()}
              >
                Link Folder
              </button>
            </div>

            <div className="prop-grid-2">
              <label className="num-field">
                <span>Size (pt)</span>
                <input
                  type="number"
                  min={8}
                  max={400}
                  step={2}
                  value={t.fontSize}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val) && val >= 4) {
                      store.updateSelectedText({ fontSize: Math.min(400, val) });
                    }
                  }}
                />
              </label>
              <label className="num-field">
                <span>Weight</span>
                <select
                  value={t.fontWeight}
                  onChange={(e) =>
                    store.updateSelectedText({ fontWeight: Number(e.target.value) as TextFontWeight })
                  }
                >
                  <option value={400}>400 Regular</option>
                  <option value={600}>600 SemiBold</option>
                  <option value={700}>700 Bold</option>
                  <option value={900}>900 Black</option>
                </select>
              </label>
            </div>

            <div className="prop-grid-2">
              <label className="num-field">
                <span>Style</span>
                <select
                  value={t.fontStyle}
                  onChange={(e) =>
                    store.updateSelectedText({ fontStyle: e.target.value as TextFontStyle })
                  }
                >
                  <option value="normal">Normal</option>
                  <option value="italic">Italic</option>
                </select>
              </label>
              <div className="num-field">
                <span>Size Slider</span>
                <input
                  type="range"
                  className="insp-slider"
                  min={8}
                  max={240}
                  step={1}
                  value={Math.min(240, t.fontSize)}
                  onChange={(e) => store.updateSelectedText({ fontSize: Number(e.target.value) })}
                />
              </div>
            </div>

            <label className="slider-row">
              <div className="slider-label-row">
                <span>Tracking</span>
                <span className="mono-val">{t.tracking}</span>
              </div>
              <input
                type="range"
                className="insp-slider"
                min={-200}
                max={500}
                step={5}
                value={t.tracking}
                onChange={(e) => store.updateSelectedText({ tracking: Number(e.target.value) })}
              />
            </label>

            <label className="slider-row">
              <div className="slider-label-row">
                <span>Kerning</span>
                <span className="mono-val">{t.kerning}</span>
              </div>
              <input
                type="range"
                className="insp-slider"
                min={-200}
                max={200}
                step={5}
                value={t.kerning}
                onChange={(e) => store.updateSelectedText({ kerning: Number(e.target.value) })}
              />
            </label>

            {store.selectedTextPath?.text?.textOnPath && (
              <div className="type-on-path-controls" aria-label="Type on Path controls">
                <div className="subpanel-title">Type on Path</div>
                <label className="slider-row">
                  <div className="slider-label-row">
                    <span>Start Offset</span>
                    <span className="mono-val">
                      {Math.round(store.selectedTextPath.text.textOnPath.pathOffset)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    className="insp-slider"
                    aria-label="Type on Path start offset"
                    min={0}
                    max={100}
                    step={1}
                    value={store.selectedTextPath.text.textOnPath.pathOffset}
                    onChange={(e) => {
                      const prevTop = store.selectedTextPath?.text?.textOnPath;
                      if (!prevTop) return;
                      store.updateSelectedText({
                        textOnPath: {
                          ...prevTop,
                          pathOffset: Number(e.target.value)
                        }
                      });
                    }}
                  />
                </label>
                <button
                  type="button"
                  className={`full-btn ${store.selectedTextPath.text.textOnPath.flipPath ? "active-toggle-btn" : ""}`}
                  aria-pressed={store.selectedTextPath.text.textOnPath.flipPath}
                  onClick={() => {
                    const prevTop = store.selectedTextPath?.text?.textOnPath;
                    if (!prevTop) return;
                    store.updateSelectedText({
                      textOnPath: {
                        ...prevTop,
                        flipPath: !prevTop.flipPath
                      }
                    });
                  }}
                >
                  Flip Orientation: {store.selectedTextPath.text.textOnPath.flipPath ? "Inside" : "Outside"}
                </button>
              </div>
            )}

            {store.selectedTextPath && (
              <button
                type="button"
                className="full-btn accent-btn"
                onClick={store.convertSelectedTextToOutlines}
                title="Convert text to editable cubic Bézier vector outlines for print (Ctrl+Shift+O)"
              >
                Convert to Outlines (Ctrl+Shift+O)
              </button>
            )}
          </div>
          )
        };
      case "layers":
        return {
          badge:
            store.studioMode === "bitmap" && store.activeBitmapNotebook
              ? getActivePage(store.activeBitmapNotebook).layers.length
              : store.doc.paths.length,
          className: "layers-panel-host",
          body: <LayersPanel store={store} />
        };
      case "history":
        return {
          badge: store.historyEntries.length,
          body: <HistoryPanel store={store} />
        };
    }
  };

  const VECTOR_ONLY_PANELS = new Set<PanelId>(["pathfinder", "gradient", "typography"]);
  const filterGroupForMode = (g: PanelGroup): PanelGroup | null => {
    if (store.studioMode !== "bitmap") return g;
    const tabs = g.tabs.filter((t) => !VECTOR_ONLY_PANELS.has(t));
    if (tabs.length === 0) return null;
    const activeTab = tabs.includes(g.activeTab) ? g.activeTab : tabs[0];
    return { ...g, tabs, activeTab };
  };

  const dockedGroups = panelLayout.groups
    .filter((g) => g.docked)
    .map(filterGroupForMode)
    .filter((g): g is PanelGroup => g !== null);
  const floatingGroups = panelLayout.groups
    .filter((g) => !g.docked)
    .map(filterGroupForMode)
    .filter((g): g is PanelGroup => g !== null);

  const renderGroup = (group: PanelGroup) => {
    const { badge, className, body } = renderPanelContent(group.activeTab);
    return (
      <DockablePanel
        key={group.id}
        group={group}
        badge={badge}
        className={className}
        onClosePanel={panelLayout.closePanel}
        onCloseGroup={panelLayout.closeGroup}
        onSelectTab={panelLayout.setActiveTab}
        onToggleCollapse={panelLayout.toggleCollapsed}
        onToggleDock={panelLayout.toggleDocked}
        onMoveGroup={panelLayout.moveGroup}
        onResizeGroup={panelLayout.resizeGroup}
        onMergeIntoGroup={panelLayout.mergeIntoGroup}
        onTearOutTab={panelLayout.tearOutTab}
        onReorderDockedGroup={panelLayout.reorderDockedGroup}
        onInsertTornTabIntoDock={panelLayout.insertTornTabIntoDock}
        onFocusGroup={panelLayout.bringGroupToFront}
      >
        {body}
      </DockablePanel>
    );
  };

  return (
    <>
      {dockedGroups.length > 0 && (
        <aside className="inspector" aria-label="Inspector">
          {dockedGroups.map(renderGroup)}
        </aside>
      )}
      {floatingGroups.map(renderGroup)}
    </>
  );
};

export const Inspector = React.memo(InspectorImpl, propsEqualIgnoringViewport);
