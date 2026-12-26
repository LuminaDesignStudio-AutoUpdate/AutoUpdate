import { propsEqualIgnoringViewport } from "./memoCompare";
import React, { useEffect, useRef, useState } from "react";
import type { EditorStore } from "../state/editorStore";
import { ARTBOARD_PRESETS, formatPresetLabel } from "../core/presets";
import {
  checkLargeFormatDpiGuard,
  DEFAULT_CUSTOM_ARTBOARD_DPI
} from "../core/customArtboardDpi";
import {
  clearRecentFiles,
  loadRecentFiles,
  recordRecentFile,
  type RecentFileEntry
} from "../core/recentFiles";
import { PX_PER_INCH } from "../core/units";
import { pxToUnitInput, unitToPx } from "../core/units";
import { exportArtworkFile, exportFlattenedEpsFile, importArtworkFile, openProjectFile, openProjectFileAtPath, saveProject } from "../bridge/files";
import {
  baseNameOf,
  browserPickerAvailable,
  getActiveFile,
  isTauriRuntime,
  planSaveAction,
  rememberOpenedFile
} from "../bridge/fileSession";
import { UpdatesModal } from "./UpdatesModal";
import { buildEmbeddedWorkspaceHtml, PANEL_ORDER, type PanelLayoutController } from "../state/panelLayout";
import { RedoIcon, UndoIcon } from "./Icons";
import { LuminaLogo } from "./LuminaLogo";
import { FileNameDialog, type ExportDialogOptions, type FileDialogMode } from "./FileNameDialog";
import { FlattenVectorsDialog } from "./FlattenVectorsDialog";
import { analyzeEpsExport } from "../core/eps";
import { countFlattenableVectors } from "../core/flattenVectors";
import { stripKnownExtension, type ExportFormat, type SaveFormat } from "../core/filename";

interface TopBarProps {
  store: EditorStore;
  panelLayout: PanelLayoutController;
  onFitView?: (overrideW?: number, overrideH?: number) => void;
  onOpenShortcuts?: () => void;
}

type OpenMenu = "file" | "view" | "window" | null;

const TopBarImpl: React.FC<TopBarProps> = ({ store, panelLayout, onFitView, onOpenShortcuts }) => {
  const [presetInputOpen, setPresetInputOpen] = useState(false);
  const [presetName, setPresetName] = useState("");
  const importJsonInputRef = useRef<HTMLInputElement | null>(null);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const menusRef = useRef<HTMLDivElement | null>(null);
  const [fileDialog, setFileDialog] = useState<FileDialogMode | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);

  const [updatesOpen, setUpdatesOpen] = useState(false);

  // Ctrl+S / Ctrl+Shift+S (dispatched from App) run Save / Save As.
  const saveRequestRef = useRef<(saveAs: boolean) => void>(() => undefined);
  useEffect(() => {
    const onOpenSave = () => saveRequestRef.current(false);
    const onOpenSaveAs = () => saveRequestRef.current(true);
    window.addEventListener("lumina:open-save", onOpenSave);
    window.addEventListener("lumina:open-save-as", onOpenSaveAs);
    return () => {
      window.removeEventListener("lumina:open-save", onOpenSave);
      window.removeEventListener("lumina:open-save-as", onOpenSaveAs);
    };
  }, []);

  const skipNameCommitRef = useRef(false);
  const commitNameDraft = () => {
    if (skipNameCommitRef.current) {
      skipNameCommitRef.current = false;
      return;
    }
    if (nameDraft === null) return;
    const next = stripKnownExtension(nameDraft).trim();
    if (next && next !== store.doc.name) {
      store.setDocumentName(next);
      store.setStatusMessage(`Document renamed: ${next}`);
    }
    setNameDraft(null);
  };

  const confirmDiscardIfDirty = (action: string): boolean => {
    if (!store.isDirty) return true;
    return window.confirm(`You have unsaved changes. Are you sure you want to discard them and ${action}?`);
  };

  useEffect(() => {
    if (!openMenu) return;
    const onDocDown = (e: MouseEvent) => {
      if (menusRef.current && !menusRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(null);
    };
    window.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenu]);

  const unit = store.doc.artboard.unit;
  const isCustom = store.doc.artboard.presetId === "custom";
  const [customW, setCustomW] = useState(() => String(pxToUnitInput(store.doc.artboard.width, unit)));
  const [customH, setCustomH] = useState(() => String(pxToUnitInput(store.doc.artboard.height, unit)));
  const [customDpi, setCustomDpi] = useState(() => String(store.doc.artboard.dpi || DEFAULT_CUSTOM_ARTBOARD_DPI));
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(() => loadRecentFiles());
  const [flattenOpen, setFlattenOpen] = useState(false);

  useEffect(() => {
    setCustomW(String(pxToUnitInput(store.doc.artboard.width, unit)));
    setCustomH(String(pxToUnitInput(store.doc.artboard.height, unit)));
  }, [store.doc.artboard.width, store.doc.artboard.height, unit]);

  useEffect(() => {
    setCustomDpi(String(store.doc.artboard.dpi || DEFAULT_CUSTOM_ARTBOARD_DPI));
  }, [store.doc.artboard.dpi, store.doc.artboard.presetId]);

  const handleApplyCustom = () => {
    const wVal = Number(customW);
    const hVal = Number(customH);
    if (!Number.isFinite(wVal) || !Number.isFinite(hVal) || wVal <= 0 || hVal <= 0) return;
    const wPx = unitToPx(wVal, unit);
    const hPx = unitToPx(hVal, unit);
    const dpiVal = Number(customDpi);
    store.setCustomArtboardSize(wPx, hPx, Number.isFinite(dpiVal) && dpiVal > 0 ? dpiVal : DEFAULT_CUSTOM_ARTBOARD_DPI);
    onFitView?.(wPx, hPx);
  };

  const handleSave = async (chosenName: string, format: SaveFormat = "pdf", saveAs = false) => {
    setFileDialog(null);
    const clean = stripKnownExtension(chosenName).trim() || store.doc.name;
    const docToSave = clean !== store.doc.name ? { ...store.doc, name: clean } : store.doc;
    if (docToSave !== store.doc) store.setDocumentName(clean);
    try {
      const res = await saveProject(docToSave, { fileName: clean, format, saveAs });
      if (res.cancelled) {
        store.setStatusMessage("Save cancelled");
        return;
      }
      if (res.saved) {
        store.markSaved();
        store.setStatusMessage(
          res.inPlace ? `Saved in place: ${baseNameOf(res.location)}` : `Saved project: ${res.location}`
        );
      }
    } catch (err) {
      store.setStatusMessage(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /**
   * Save (Ctrl+S): overwrite the active file in place when there is one; otherwise ask where to save.
   * Save As (Ctrl+Shift+S): always ask for a new location.
   */
  const requestSave = async (saveAs: boolean) => {
    setOpenMenu(null);
    const active = getActiveFile();
    const tauri = isTauriRuntime();
    const plan = planSaveAction({
      saveAs,
      tauri,
      activePath: active.path,
      hasBrowserHandle: Boolean(active.handle),
      browserPickerAvailable: browserPickerAvailable()
    });
    if (plan === "native-overwrite" || plan === "native-dialog" || plan === "browser-overwrite") {
      // Keep the document name; just write it.
      try {
        const res = await saveProject(store.doc, {
          fileName: store.doc.name,
          format: plan === "native-overwrite" ? undefined : active.format,
          saveAs
        });
        if (res.cancelled) {
          store.setStatusMessage("Save cancelled");
          return;
        }
        if (res.saved) {
          store.markSaved();
          store.setStatusMessage(
            res.inPlace ? `Saved in place: ${baseNameOf(res.location)}` : `Saved project: ${res.location}`
          );
        }
      } catch (err) {
        store.setStatusMessage(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }
    setFileDialog("save");
    saveAsPendingRef.current = saveAs;
  };
  const saveAsPendingRef = useRef(false);
  saveRequestRef.current = (saveAs: boolean) => {
    void requestSave(saveAs);
  };

  /**
   * Save before a self-update ("Save & Update"). Same behaviour as Ctrl+S, but reports
   * whether the document was actually saved (false if the save dialog was cancelled or failed).
   */
  const saveBeforeUpdate = async (): Promise<boolean> => {
    try {
      const res = await saveProject(store.doc, { fileName: store.doc.name, saveAs: false });
      if (res.cancelled || !res.saved) {
        store.setStatusMessage("Save cancelled");
        return false;
      }
      store.markSaved();
      store.setStatusMessage(
        res.inPlace ? "Saved in place: " + baseNameOf(res.location) : "Saved project: " + res.location
      );
      return true;
    } catch (err) {
      store.setStatusMessage("Save failed: " + (err instanceof Error ? err.message : String(err)));
      return false;
    }
  };

  const handleOpen = async () => {
    setOpenMenu(null);
    if (!confirmDiscardIfDirty("open another project")) return;
    try {
      const res = await openProjectFile();
      if (res) {
        store.loadDocument(res.doc, `Opened ${res.source}`);
        rememberOpenedFile(res.path ?? res.source, Boolean(res.path));
        setRecentFiles(recordRecentFile(res.path ?? res.source, Boolean(res.path)));
        onFitView?.(res.doc.artboard.width, res.doc.artboard.height);
      }
    } catch (err) {
      store.setStatusMessage(`Open failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleOpenRecent = async (entry: RecentFileEntry) => {
    setOpenMenu(null);
    if (!confirmDiscardIfDirty("open another project")) return;
    if (!entry.isDesktopPath) {
      await handleOpen();
      return;
    }
    try {
      const res = await openProjectFileAtPath(entry.path);
      store.loadDocument(res.doc, `Opened ${res.source}`);
      rememberOpenedFile(res.path ?? res.source, Boolean(res.path));
      setRecentFiles(recordRecentFile(res.path ?? res.source, Boolean(res.path)));
      onFitView?.(res.doc.artboard.width, res.doc.artboard.height);
    } catch (err) {
      store.setStatusMessage(`Could not open recent file: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportArtwork = async () => {
    setOpenMenu(null);
    try {
      const res = await importArtworkFile();
      if (res) {
        store.importPaths(res.paths, res.name);
      }
    } catch (err) {
      store.setStatusMessage(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleExport = async (
    chosenName: string,
    format: ExportFormat = "pdf",
    options?: ExportDialogOptions
  ) => {
    setFileDialog(null);
    const clean = stripKnownExtension(chosenName).trim() || store.doc.name;
    const docToExport = clean !== store.doc.name ? { ...store.doc, name: clean } : store.doc;
    if (clean !== store.doc.name) store.setDocumentName(clean);
    try {
      const res =
        format === "eps" && options?.flattenEps
          ? await exportFlattenedEpsFile(docToExport, clean, options.epsDpi ?? 150)
          : await exportArtworkFile(docToExport, clean, format);
      if (res.exported) {
        store.setStatusMessage(
          res.detail
            ? `Exported ${format.toUpperCase()}: ${res.location} — ${res.detail}`
            : `Exported ${format.toUpperCase()}: ${res.location}`
        );
      }
    } catch (err) {
      store.setStatusMessage(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSavePreset = () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    panelLayout.savePreset(trimmed);
    setPresetName("");
    setPresetInputOpen(false);
    store.setStatusMessage(`Saved workspace preset "${trimmed}"`);
  };

  const handleExportPresetsJson = () => {
    const json = panelLayout.exportPresetsJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "lumina-workspaces.json";
    a.click();
    URL.revokeObjectURL(url);
    store.setStatusMessage("Exported workspace presets JSON");
  };

  const handleImportPresetsJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const res = panelLayout.importPresetsJson(String(reader.result ?? ""));
        store.setStatusMessage(`Imported ${res.imported} workspace preset(s)`);
      } catch (err) {
        store.setStatusMessage(
          `Workspace import failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    };
    reader.readAsText(file);
  };

  const handleSaveEmbeddedHtml = () => {
    try {
      const payload = panelLayout.getEmbeddedPayload();
      const html = buildEmbeddedWorkspaceHtml(payload);
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "lumina.html";
      a.click();
      URL.revokeObjectURL(url);
      setOpenMenu(null);
      store.setStatusMessage(
        `Saved lumina.html with workspace & ${payload.presets.length} preset(s) embedded`
      );
    } catch (err) {
      store.setStatusMessage(
        `Could not build HTML copy: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const guideCount = store.doc.guides?.length ?? 0;

  return (
    <header className="top-bar">
      <div className="top-group brand-group">
        <LuminaLogo height={40} />
      </div>

      <div className="studio-mode-toggle" role="tablist" aria-label="Studio Mode" data-testid="studio-mode-toggle">
        <button
          type="button"
          role="tab"
          aria-selected={store.studioMode === "vector"}
          className={`studio-mode-btn ${store.studioMode === "vector" ? "active" : ""}`}
          onClick={() => store.setStudioMode("vector")}
          title="Vector Studio — Bezier paths, typography, boolean shapes"
        >
          Vector
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={store.studioMode === "bitmap"}
          className={`studio-mode-btn ${store.studioMode === "bitmap" ? "active" : ""}`}
          onClick={() => store.setStudioMode("bitmap")}
          title="Bitmap Studio — layered raster notebooks (pages & layers)"
        >
          Bitmap
        </button>
      </div>

      <div className="top-divider" />

      <div className="top-group menu-group" ref={menusRef}>
        {/* File ▾ Dropdown */}
        <div className="window-menu-wrap">
          <button
            type="button"
            className={`top-btn ${openMenu === "file" ? "active" : ""}`}
            aria-haspopup="menu"
            aria-expanded={openMenu === "file"}
            onClick={() => setOpenMenu((m) => (m === "file" ? null : "file"))}
          >
            File ▾
          </button>
          {openMenu === "file" && (
            <div className="window-dropdown" role="menu" aria-label="File menu">
              <button
                type="button"
                role="menuitem"
                className="window-menu-item"
                onClick={() => {
                  setOpenMenu(null);
                  if (!confirmDiscardIfDirty("start a new document")) return;
                  store.newDocument();
                  onFitView?.();
                }}
              >
                <span className="window-check" />
                <span>New Document</span>
                <span className="menu-shortcut">Ctrl+N</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="window-menu-item"
                onClick={handleOpen}
              >
                <span className="window-check" />
                <span>Open Project…</span>
                <span className="menu-shortcut">.pdf / .json</span>
              </button>
              {recentFiles.length > 0 && (
                <>
                  <div className="window-menu-section-label">Open Recent</div>
                  {recentFiles.map((rf) => (
                    <button
                      key={rf.path}
                      type="button"
                      role="menuitem"
                      className="window-menu-item recent-file-item"
                      title={rf.path}
                      onClick={() => void handleOpenRecent(rf)}
                    >
                      <span className="window-check" />
                      <span className="recent-file-name">{rf.name}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    role="menuitem"
                    className="window-menu-item reset-item"
                    onClick={() => {
                      clearRecentFiles();
                      setRecentFiles([]);
                    }}
                  >
                    <span className="window-check" />
                    <span>Clear Recent</span>
                  </button>
                  <div className="window-menu-sep" />
                </>
              )}
              <button
                type="button"
                role="menuitem"
                className="window-menu-item"
                onClick={() => {
                  void requestSave(false);
                }}
              >
                <span className="window-check" />
                <span>Save Project</span>
                <span className="menu-shortcut">Ctrl+S</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="window-menu-item"
                onClick={() => {
                  void requestSave(true);
                }}
              >
                <span className="window-check" />
                <span>Save As…</span>
                <span className="menu-shortcut">Ctrl+Shift+S</span>
              </button>
              <div className="window-menu-sep" />
              <button
                type="button"
                role="menuitem"
                className="window-menu-item"
                onClick={handleImportArtwork}
              >
                <span className="window-check" />
                <span>Import Artwork…</span>
                <span className="menu-shortcut">SVG / PDF</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="window-menu-item"
                onClick={() => {
                  setOpenMenu(null);
                  setFileDialog("export");
                }}
              >
                <span className="window-check" />
                <span>Export Artwork…</span>
                <span className="menu-shortcut">PNG/DXF/PDF</span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="window-menu-item"
                onClick={() => {
                  setOpenMenu(null);
                  setFlattenOpen(true);
                }}
              >
                <span className="window-check" />
                <span>Flatten Vectors to Bitmap…</span>
              </button>
              <div className="window-menu-sep" />
              <button
                type="button"
                role="menuitem"
                className="window-menu-item"
                onClick={() => {
                  setOpenMenu(null);
                  setUpdatesOpen(true);
                }}
              >
                <span className="window-check" />
                <span>Check for Updates…</span>
              </button>
            </div>
          )}
        </div>

        {/* View ▾ Dropdown */}
        <div className="window-menu-wrap">
          <button
            type="button"
            className={`top-btn ${openMenu === "view" ? "active" : ""}`}
            aria-haspopup="menu"
            aria-expanded={openMenu === "view"}
            onClick={() => setOpenMenu((m) => (m === "view" ? null : "view"))}
          >
            View ▾
          </button>
          {openMenu === "view" && (
            <div className="window-dropdown" role="menu" aria-label="View options">
              <div className="window-menu-section-label">Surface & Ergonomics</div>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.comfortableUi}
                className="window-menu-item"
                onClick={() => store.setComfortableUi(!store.comfortableUi)}
              >
                <span className="window-check">{store.comfortableUi ? "✓" : ""}</span>
                <span>Comfortable UI (Pen / Touch)</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.tabletQuickBar}
                className="window-menu-item"
                onClick={() => store.setTabletQuickBar(!store.tabletQuickBar)}
              >
                <span className="window-check">{store.tabletQuickBar ? "✓" : ""}</span>
                <span>Tablet Quick-Bar</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.twoFingerTapUndo}
                className="window-menu-item"
                onClick={() => store.setTwoFingerTapUndo(!store.twoFingerTapUndo)}
              >
                <span className="window-check">{store.twoFingerTapUndo ? "✓" : ""}</span>
                <span>Two-Finger Tap Undo</span>
              </button>
              <div className="window-menu-sep" />
              <div className="window-menu-section-label">Canvas & Snapping</div>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.showRulers}
                className="window-menu-item"
                onClick={() => store.setShowRulers(!store.showRulers)}
              >
                <span className="window-check">{store.showRulers ? "✓" : ""}</span>
                <span>Rulers</span>
                <span className="menu-shortcut">{unit}</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.showUserGuides}
                className="window-menu-item"
                onClick={() => store.setShowUserGuides(!store.showUserGuides)}
              >
                <span className="window-check">{store.showUserGuides ? "✓" : ""}</span>
                <span>Ruler Guides{guideCount > 0 ? ` (${guideCount})` : ""}</span>
                <span className="menu-shortcut">Ctrl+;</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.smartGuides}
                className="window-menu-item"
                onClick={() => store.setSmartGuides(!store.smartGuides)}
              >
                <span className="window-check">{store.smartGuides ? "✓" : ""}</span>
                <span>Smart Guides</span>
                <span className="menu-shortcut">Ctrl+U</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.showGrid}
                className="window-menu-item"
                onClick={() => store.setShowGrid(!store.showGrid)}
              >
                <span className="window-check">{store.showGrid ? "✓" : ""}</span>
                <span>Show Grid</span>
                <span className="menu-shortcut">Ctrl+'</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.snapToGrid}
                className="window-menu-item"
                onClick={() => store.setSnapToGrid(!store.snapToGrid)}
              >
                <span className="window-check">{store.snapToGrid ? "✓" : ""}</span>
                <span>Snap to Grid</span>
              </button>
              {store.studioMode === "vector" && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={store.outlineView}
                  className="window-menu-item"
                  onClick={() => store.setOutlineView(!store.outlineView)}
                >
                  <span className="window-check">{store.outlineView ? "✓" : ""}</span>
                  <span>Outline View</span>
                  <span className="menu-shortcut">Ctrl+Y</span>
                </button>
              )}
              <div className="window-menu-sep" />
              <div className="window-menu-section-label">Touch & Stylus</div>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={store.penOnlyDraw}
                className="window-menu-item"
                title="Ignore single-finger touch when drawing (touch screen palm rejection)"
                onClick={() => store.setPenOnlyDraw(!store.penOnlyDraw)}
              >
                <span className="window-check">{store.penOnlyDraw ? "✓" : ""}</span>
                <span>Pen-Only (Palm Reject)</span>
              </button>
              {guideCount > 0 && (
                <>
                  <div className="window-menu-sep" />
                  <button
                    type="button"
                    role="menuitem"
                    className="window-menu-item reset-item"
                    onClick={() => {
                      store.clearGuides();
                      setOpenMenu(null);
                    }}
                  >
                    <span className="window-check" />
                    <span>Clear Ruler Guides ({guideCount})</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Window ▾ Dropdown */}
        <div className="window-menu-wrap">
          <button
            type="button"
            className={`top-btn ${openMenu === "window" ? "active" : ""}`}
            aria-haspopup="menu"
            aria-expanded={openMenu === "window"}
            onClick={() => setOpenMenu((m) => (m === "window" ? null : "window"))}
          >
            Window ▾
          </button>
          {openMenu === "window" && (
            <div className="window-dropdown" role="menu" aria-label="Workspace panels and presets">
              <div className="window-menu-section-label">Panels</div>
              {PANEL_ORDER.filter(
                (id) =>
                  store.studioMode !== "bitmap" ||
                  (id !== "pathfinder" && id !== "gradient" && id !== "typography")
              ).map((id) => {
                const s = panelLayout.panels[id];
                return (
                  <button
                    key={id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={s.open}
                    className="window-menu-item"
                    onClick={() => panelLayout.toggleOpen(id)}
                  >
                    <span className="window-check">{s.open ? "✓" : ""}</span>
                    <span>{s.title}</span>
                    {s.open && !s.docked && <span className="window-tag">Float</span>}
                    {s.open && s.tabbed && <span className="window-tag">Tab</span>}
                  </button>
                );
              })}

              <div className="window-menu-sep" />
              <div className="window-menu-section-label">Workspace Presets</div>
              {panelLayout.presets.length === 0 ? (
                <div className="window-menu-empty">No saved presets yet</div>
              ) : (
                panelLayout.presets.map((p) => (
                  <div key={p.id} className="window-preset-row">
                    <button
                      type="button"
                      className="window-menu-item preset-load-btn"
                      onClick={() => {
                        panelLayout.loadPreset(p.id);
                        setOpenMenu(null);
                        store.setStatusMessage(`Loaded workspace "${p.name}"`);
                      }}
                    >
                      <span className="window-check">
                        {panelLayout.activePresetId === p.id ? "●" : ""}
                      </span>
                      <span className="preset-name-text">{p.name}</span>
                    </button>
                    <button
                      type="button"
                      className="window-preset-del"
                      title={`Delete preset "${p.name}"`}
                      aria-label={`Delete preset ${p.name}`}
                      onClick={() => {
                        panelLayout.deletePreset(p.id);
                        store.setStatusMessage(`Deleted workspace "${p.name}"`);
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))
              )}

              {presetInputOpen ? (
                <div className="window-preset-form">
                  <input
                    type="text"
                    className="window-preset-input"
                    placeholder="Preset name…"
                    aria-label="Workspace preset name"
                    value={presetName}
                    autoFocus
                    onChange={(e) => setPresetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSavePreset();
                      else if (e.key === "Escape") {
                        setPresetInputOpen(false);
                        setPresetName("");
                      }
                    }}
                  />
                  <button type="button" className="mini-btn accent-btn" onClick={handleSavePreset}>
                    Save
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  className="window-menu-item"
                  onClick={() => setPresetInputOpen(true)}
                >
                  <span className="window-check">+</span>
                  <span>Save Workspace Preset…</span>
                </button>
              )}

              <div className="window-menu-btn-row">
                <button type="button" className="mini-btn" onClick={handleExportPresetsJson}>
                  Export JSON
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => importJsonInputRef.current?.click()}
                >
                  Import JSON
                </button>
              </div>
              <input
                ref={importJsonInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: "none" }}
                onChange={handleImportPresetsJsonFile}
              />

              <button
                type="button"
                role="menuitem"
                className="window-menu-item embed-html-item"
                onClick={handleSaveEmbeddedHtml}
                title="Save a standalone offline HTML copy with your current workspace & presets baked inside"
              >
                <span className="window-check">⬇</span>
                <span>Save HTML with Workspace Embedded</span>
              </button>

              <div className="window-menu-sep" />
              <button
                type="button"
                role="menuitem"
                className="window-menu-item reset-item"
                onClick={() => {
                  panelLayout.resetLayout();
                  setOpenMenu(null);
                }}
              >
                <span className="window-check" />
                <span>Reset Layout</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className="top-btn shortcuts-btn"
          title="Keyboard Shortcuts (?)"
          aria-label="Keyboard Shortcuts"
          onClick={() => onOpenShortcuts?.()}
        >
          ?
        </button>
      </div>

      <div className="top-divider" />

      <div className="top-group doc-name-group" title="Document file name (used by Save & Export)">
        <input
          type="text"
          className="doc-name-input"
          aria-label="Document file name"
          spellCheck={false}
          autoComplete="off"
          value={nameDraft ?? store.doc.name}
          onFocus={(e) => {
            setNameDraft(store.doc.name);
            const el = e.currentTarget;
            requestAnimationFrame(() => el.select());
          }}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={commitNameDraft}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              commitNameDraft();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              skipNameCommitRef.current = true;
              setNameDraft(null);
              e.currentTarget.blur();
            }
          }}
        />
        {store.isDirty && (
          <span
            className="unsaved-dot"
            title="Unsaved changes — press Ctrl+S or click Save"
            aria-label="Unsaved changes"
          />
        )}
      </div>

      <div className="top-group">
        <button
          type="button"
          className="top-icon-btn"
          onClick={store.undo}
          disabled={!store.canUndo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
        >
          <UndoIcon />
        </button>
        <button
          type="button"
          className="top-icon-btn"
          onClick={store.redo}
          disabled={!store.canRedo}
          title="Redo (Ctrl+Shift+Z)"
          aria-label="Redo"
        >
          <RedoIcon />
        </button>
        <button
          type="button"
          className="top-btn accent"
          onClick={() => setFileDialog("save")}
          title="Save Project (Ctrl+S)"
        >
          Save
        </button>
        <button
          type="button"
          className="top-btn"
          onClick={() => setFileDialog("export")}
          title={`Export Artwork (PDF, EPS, SVG, PNG @ ${store.doc.artboard.dpi || DEFAULT_CUSTOM_ARTBOARD_DPI} DPI, DXF)`}
        >
          Export
        </button>
        {(() => {
          const ab = store.doc.artboard;
          const abDpi = ab.dpi || DEFAULT_CUSTOM_ARTBOARD_DPI;
          const wIn = ab.width / PX_PER_INCH;
          const hIn = ab.height / PX_PER_INCH;
          const pxW = Math.max(1, Math.round(wIn * abDpi));
          const pxH = Math.max(1, Math.round(hIn * abDpi));
          const fmtDim = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
          return (
            <span
              className="print-size-readout"
              title={`Export print dimensions: ${fmtDim(wIn)} × ${fmtDim(hIn)} in at ${abDpi} DPI (${pxW} × ${pxH} px)`}
            >
              {fmtDim(wIn)}×{fmtDim(hIn)} in @ {abDpi} DPI ({pxW}×{pxH} px)
            </span>
          );
        })()}
      </div>

      {store.studioMode === "vector" &&
        (store.activeTool === "directSelect" || store.activeTool === "anchorPoint") &&
        store.selectedAnchors.length > 0 && (
          <button
            type="button"
            className="top-btn"
            onClick={store.toggleSelectedAnchorMode}
            title="Toggle selected anchor(s) between Smooth and Corner"
          >
            Smooth / Corner
          </button>
        )}

      <div className="top-spacer" />

      <div className="top-group unit-group" role="group" aria-label="Measurement units">
        <div className="unit-toggle" title="Toggle measurement units (Inches / Millimeters)">
          <button
            type="button"
            className={`unit-btn ${unit === "in" ? "active" : ""}`}
            onClick={() => store.setDocumentUnit("in")}
          >
            in
          </button>
          <button
            type="button"
            className={`unit-btn ${unit === "mm" ? "active" : ""}`}
            onClick={() => store.setDocumentUnit("mm")}
          >
            mm
          </button>
        </div>
      </div>

      <div className="top-group artboard-group">
        <label className="preset-label" htmlFor="artboard-preset">
          Artboard
        </label>
        <select
          id="artboard-preset"
          className="preset-select"
          value={store.doc.artboard.presetId}
          onChange={(e) => {
            const val = e.target.value;
            store.setArtboardPreset(val);
            if (val !== "custom") {
              const preset = ARTBOARD_PRESETS.find((p) => p.id === val);
              if (preset) onFitView?.(preset.width, preset.height);
            }
          }}
        >
          {ARTBOARD_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {formatPresetLabel(preset, unit)}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </select>

        {isCustom && (
          <div className="custom-artboard-inputs" aria-label="Custom artboard dimensions">
            <label className="custom-dim-field">
              <span>W</span>
              <input
                type="number"
                min={0.25}
                max={unit === "mm" ? 63500 : 2500}
                step={unit === "mm" ? 10 : 0.5}
                value={customW}
                aria-label="Custom artboard width"
                onChange={(e) => setCustomW(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleApplyCustom();
                }}
              />
            </label>
            <span className="custom-dim-x">×</span>
            <label className="custom-dim-field">
              <span>H</span>
              <input
                type="number"
                min={0.25}
                max={unit === "mm" ? 63500 : 2500}
                step={unit === "mm" ? 10 : 0.5}
                value={customH}
                aria-label="Custom artboard height"
                onChange={(e) => setCustomH(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleApplyCustom();
                }}
              />
            </label>
            <span className="custom-dim-unit">{unit}</span>
            <label className="custom-dim-field custom-dpi-field">
              <span>DPI</span>
              <input
                type="number"
                min={36}
                max={600}
                step={1}
                value={customDpi}
                aria-label="Custom artboard DPI"
                title="Custom artboard resolution (36–600 DPI). Remembered for next time."
                onChange={(e) => setCustomDpi(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleApplyCustom();
                }}
              />
            </label>
            <button
              type="button"
              className="top-btn accent custom-apply-btn"
              onClick={handleApplyCustom}
            >
              Apply
            </button>
            {(() => {
              const wVal = parseFloat(customW);
              const hVal = parseFloat(customH);
              const dVal = parseFloat(customDpi);
              if (!Number.isFinite(wVal) || !Number.isFinite(hVal) || !Number.isFinite(dVal)) return null;
              const guard = checkLargeFormatDpiGuard(
                unitToPx(wVal, unit),
                unitToPx(hVal, unit),
                dVal
              );
              if (!guard.triggered) return null;
              return (
                <div className="large-format-dpi-guard" role="status" title={guard.message}>
                  <span className="lfdg-text">Large format (&gt;36 in):</span>
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => {
                      setCustomDpi("150");
                      store.setCustomArtboardSize(unitToPx(wVal, unit), unitToPx(hVal, unit), 150);
                    }}
                  >
                    Set 150 DPI
                  </button>
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => {
                      setCustomDpi("75");
                      store.setCustomArtboardSize(unitToPx(wVal, unit), unitToPx(hVal, unit), 75);
                    }}
                  >
                    Set 75 DPI
                  </button>
                </div>
              );
            })()}
          </div>
        )}
      </div>
      {updatesOpen && (
        <UpdatesModal
          onClose={() => setUpdatesOpen(false)}
          isDirty={store.isDirty}
          onSaveBeforeUpdate={saveBeforeUpdate}
        />
      )}
      {flattenOpen && (
        <FlattenVectorsDialog
          artboard={store.doc.artboard}
          vectorCount={countFlattenableVectors(store.doc)}
          onCancel={() => setFlattenOpen(false)}
          onFlatten={(options) => {
            setFlattenOpen(false);
            store.flattenVectorsToBitmap(options);
          }}
        />
      )}
      {fileDialog && (
        <FileNameDialog
          mode={fileDialog}
          initialName={store.doc.name}
          artboard={store.doc.artboard}
          epsAnalysis={fileDialog === "export" ? analyzeEpsExport(store.doc) : undefined}
          onCancel={() => setFileDialog(null)}
          onConfirm={(name, format, options) => {
            if (fileDialog === "save") {
              const saveAs = saveAsPendingRef.current;
              saveAsPendingRef.current = false;
              void handleSave(name, format as SaveFormat, saveAs);
            }
            else void handleExport(name, format as ExportFormat, options);
          }}
        />
      )}
    </header>
  );
};

export const TopBar = React.memo(TopBarImpl, propsEqualIgnoringViewport);
