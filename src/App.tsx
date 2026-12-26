import React, { useCallback, useEffect, useRef, useState } from "react";
import { useEditorStore } from "./state/editorStore";
import { parseOpacityDigitKey, stepBrushHardness, stepBrushSize } from "./core/bitmapEngine";
import { usePanelLayout } from "./state/panelLayout";
import { TopBar } from "./components/TopBar";
import { ToolRail } from "./components/ToolRail";
import { CanvasViewport } from "./components/CanvasViewport";
import { Inspector } from "./components/Inspector";
import { StatusBar } from "./components/StatusBar";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { clamp } from "./core/math";
import { liveViewportRef } from "./state/liveChannel";
import { completeStartupUpdateCheck } from "./bridge/updater";
import { startupUpdateNotice, type StartupNotice } from "./core/updates";

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export const App: React.FC = () => {
  const store = useEditorStore();

  // Unsaved-work guard: ask the browser to confirm before refresh / close while there are unsaved edits.
  useEffect(() => {
    if (!store.isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [store.isDirty]);
  // After a self-update restart, report success or automatic rollback (desktop build only; no network).
  const [updateNotice, setUpdateNotice] = useState<StartupNotice | null>(null);
  useEffect(() => {
    let active = true;
    void completeStartupUpdateCheck().then((status) => {
      const notice = startupUpdateNotice(status);
      if (active && notice) setUpdateNotice(notice);
    });
    return () => {
      active = false;
    };
  }, []);
  const panelLayout = usePanelLayout();
  const [spacePanning, setSpacePanning] = useState(false);
  const opacityDigitRef = useRef<{ digit: number | null; time: number }>({ digit: null, time: 0 });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const viewportElRef = useRef<HTMLDivElement | null>(null);

  const handleContainerReady = useCallback((el: HTMLDivElement | null) => {
    viewportElRef.current = el;
  }, []);

  const handleFitView = useCallback((overrideW?: number, overrideH?: number) => {
    const el = viewportElRef.current;
    if (!el) return;
    liveViewportRef.current = null;
    store.fitArtboardToView(el.clientWidth, el.clientHeight, overrideW, overrideH);
  }, [store]);

  const zoomBy = useCallback(
    (factor: number) => {
      const el = viewportElRef.current;
      const cx = el ? el.clientWidth / 2 : 400;
      const cy = el ? el.clientHeight / 2 : 300;
      const pending = liveViewportRef.current;
      liveViewportRef.current = null;
      store.setViewport((prev) => {
        const vp = pending ?? prev;
        const nextZoom = clamp(vp.zoom * factor, 0.002, 16);
        const wx = (cx - vp.panX) / vp.zoom;
        const wy = (cy - vp.panY) / vp.zoom;
        return {
          zoom: nextZoom,
          panX: cx - wx * nextZoom,
          panY: cy - wy * nextZoom
        };
      });
    },
    [store]
  );

  useEffect(() => {
    if (store.activeTool === "type") {
      panelLayout.openPanel("typography");
    }
  }, [store.activeTool, panelLayout.openPanel]);

  // Illustrator-familiar keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // While inline canvas text editing is active, keystrokes must never switch tools
      // or trigger canvas shortcuts, even if focus momentarily drifted off the catcher.
      if (store.editingTextId && !isTypingTarget(e.target)) {
        const active = document.activeElement;
        const activeInForm = isTypingTarget(active);
        if (e.key === "Escape") {
          e.preventDefault();
          store.setEditingTextId(null);
          return;
        }
        if (!activeInForm && !e.ctrlKey && !e.metaKey) {
          const catcher = document.querySelector<HTMLTextAreaElement>("textarea.inline-text-catcher");
          if (catcher) {
            catcher.focus({ preventScroll: true });
            // Forward the keystroke that would otherwise be dropped.
            if (e.key.length === 1 || e.key === "Enter") {
              e.preventDefault();
              const start = catcher.selectionStart ?? catcher.value.length;
              const end = catcher.selectionEnd ?? start;
              const insert = e.key === "Enter" ? "\n" : e.key;
              catcher.setRangeText(insert, start, end, "end");
              catcher.dispatchEvent(new Event("input", { bubbles: true }));
            } else if (e.key === "Backspace" || e.key === "Delete") {
              e.preventDefault();
              let start = catcher.selectionStart ?? catcher.value.length;
              let end = catcher.selectionEnd ?? start;
              if (start === end) {
                if (e.key === "Backspace") start = Math.max(0, start - 1);
                else end = Math.min(catcher.value.length, end + 1);
              }
              catcher.setRangeText("", start, end, "end");
              catcher.dispatchEvent(new Event("input", { bubbles: true }));
            }
          }
        }
        if (!e.ctrlKey && !e.metaKey) return;
      }

      if (isTypingTarget(e.target)) return;

      const mod = e.ctrlKey || e.metaKey;
      // Ctrl+S / Cmd+S: open the Save Project dialog (choose file name before saving)
      if (mod && !e.altKey && !e.shiftKey && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        window.dispatchEvent(new Event("lumina:open-save"));
        return;
      }
      // Ctrl+Shift+S / Cmd+Shift+S: Save As (always asks for a new file name / location)
      if (mod && !e.altKey && e.shiftKey && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        window.dispatchEvent(new Event("lumina:open-save-as"));
        return;
      }
      const key = e.key.toLowerCase();

      // Arrange stacking order (Illustrator-familiar)
      if (mod && !e.altKey && (e.code === "BracketRight" || e.code === "BracketLeft" || e.key === "]" || e.key === "[" || e.key === "}" || e.key === "{")) {
        const right = e.code === "BracketRight" || e.key === "]" || e.key === "}";
        e.preventDefault();
        if (store.editingTextId || store.selectedPathIds.size === 0) return;
        if (right) store.arrangeSelection(e.shiftKey ? "front" : "forward");
        else store.arrangeSelection(e.shiftKey ? "back" : "backward");
        return;
      }

      if (!mod && e.key === "?" && !store.editingTextId) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        setSpacePanning(true);
        return;
      }

      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && key === "y") {
        e.preventDefault();
        if (store.studioMode === "vector") store.toggleOutlineView();
        return;
      }
      if (mod && key === "u") {
        e.preventDefault();
        store.toggleSmartGuides();
        return;
      }
      if (mod && !e.altKey && (e.key === "'" || e.code === "Quote")) {
        e.preventDefault();
        const next = !store.showGrid;
        store.setShowGrid(next);
        store.setStatusMessage(next ? "Grid shown (Ctrl+')" : "Grid hidden (Ctrl+')");
        return;
      }
      if (mod && !e.altKey && (e.key === ";" || e.code === "Semicolon")) {
        e.preventDefault();
        const next = !store.showUserGuides;
        store.setShowUserGuides(next);
        store.setStatusMessage(next ? "Ruler guides shown (Ctrl+;)" : "Ruler guides hidden (Ctrl+;)");
        return;
      }
      if (mod && e.altKey && (key === "2" || e.code === "Digit2")) {
        e.preventDefault();
        store.unlockAllPaths();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && (key === "2" || e.code === "Digit2")) {
        e.preventDefault();
        store.lockSelection();
        return;
      }
      // Ctrl+3: Hide selection. With Alt held, some keyboard layouts report e.key as a symbol,
      // so also match the physical key via e.code.
      if (mod && e.altKey && (e.key === "3" || e.code === "Digit3")) {
        e.preventDefault();
        store.showAllPaths();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && (e.key === "3" || e.code === "Digit3")) {
        e.preventDefault();
        store.hideSelection();
        return;
      }
      if (mod && key === "g") {
        e.preventDefault();
        if (store.studioMode === "bitmap") return;
        if (e.shiftKey) store.ungroupSelection();
        else store.groupSelection();
        return;
      }
      if (mod && key === "d") {
        e.preventDefault();
        if (store.studioMode === "bitmap") {
          if (store.bitmapSelection?.bounds) {
            store.clearBitmapSelection();
            store.showBitmapHud("Deselected");
          }
          return;
        }
        store.transformAgain();
        return;
      }
      if (mod && e.altKey && key === "a") {
        e.preventDefault();
        if (store.studioMode === "bitmap") return;
        store.selectSimilar();
        return;
      }
      if (mod && key === "a") {
        e.preventDefault();
        if (store.studioMode === "bitmap") return;
        store.selectAll();
        return;
      }
      if (mod && e.altKey && (key === "7" || e.code === "Digit7")) {
        e.preventDefault();
        if (store.studioMode === "bitmap") return;
        store.releaseClippingMask();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && (key === "7" || e.code === "Digit7")) {
        e.preventDefault();
        if (store.studioMode === "bitmap") return;
        store.makeClippingMask();
        return;
      }
      if (mod && e.altKey && (key === "8" || e.code === "Digit8")) {
        e.preventDefault();
        if (store.studioMode === "bitmap") return;
        store.releaseCompoundPath();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && (key === "8" || e.code === "Digit8")) {
        e.preventDefault();
        if (store.studioMode === "bitmap") return;
        store.makeCompoundPath();
        return;
      }
      if (mod && e.shiftKey && key === "o") {
        e.preventDefault();
        if (store.studioMode === "bitmap") return;
        store.convertSelectedTextToOutlines();
        return;
      }
      if (mod && key === "0") {
        e.preventDefault();
        handleFitView();
        return;
      }

      if (!mod) {
        if (store.studioMode === "bitmap") {
          if (key === "b") { store.setActiveBitmapTool("bitmap-brush"); return; }
          if (key === "e") { store.setActiveBitmapTool("bitmap-eraser"); return; }
          if (key === "k") { store.setActiveBitmapTool("bitmap-fill"); return; }
          if (key === "l") { store.setActiveBitmapTool("bitmap-lasso"); return; }
          if (key === "w") { store.setActiveBitmapTool("bitmap-wand"); return; }
          if (key === "v") { store.setActiveBitmapTool("bitmap-move"); return; }
          if (key === "i") { store.setActiveBitmapTool("bitmap-eyedropper"); return; }
          if (key === "m" && !e.shiftKey) { store.setActiveBitmapTool("bitmap-marquee"); return; }
          if (key === "c" && !e.shiftKey) { store.setActiveBitmapTool("bitmap-crop"); return; }
          if (key === "s" && !e.shiftKey) { store.setActiveBitmapTool("bitmap-clone"); return; }
          if (key === "j" && !e.shiftKey) { store.setActiveBitmapTool("bitmap-heal"); return; }
          if (key === "r" && !e.shiftKey) { store.setActiveBitmapTool("bitmap-retouch"); return; }
          if (key === "t" && !e.shiftKey) { store.setActiveBitmapTool("bitmap-type"); return; }
          if (key === "x" && !e.shiftKey) { store.swapBitmapColors(); return; }
          if (key === "d" && !e.shiftKey) { store.resetBitmapColors(); return; }
          if (e.key === "Enter" && store.activeBitmapTool === "bitmap-crop" && store.bitmapCropRect) {
            e.preventDefault();
            void store.applyBitmapCrop();
            return;
          }
          if (e.key === "Escape" && store.bitmapCropRect) {
            e.preventDefault();
            store.cancelBitmapCrop();
            return;
          }

          // [ / ] for adaptive Brush/Eraser size, Shift+[ / Shift+] for hardness (bare brackets, !mod)
          if (
            !e.altKey &&
            (e.code === "BracketLeft" ||
              e.code === "BracketRight" ||
              e.key === "[" ||
              e.key === "]" ||
              e.key === "{" ||
              e.key === "}")
          ) {
            e.preventDefault();
            const dir: 1 | -1 =
              e.code === "BracketRight" || e.key === "]" || e.key === "}" ? 1 : -1;
            const isEraser = store.activeBitmapTool === "bitmap-eraser";
            if (e.shiftKey) {
              if (isEraser) {
                const nextH = stepBrushHardness(store.bitmapEraser.hardness, dir);
                store.setBitmapEraser((er) => ({ ...er, hardness: nextH }));
                store.showBitmapHud(`Eraser Hardness: ${Math.round(nextH * 100)}%`);
              } else {
                const nextH = stepBrushHardness(store.bitmapBrush.hardness, dir);
                store.setBitmapBrush((b) => ({ ...b, hardness: nextH }));
                store.showBitmapHud(`Brush Hardness: ${Math.round(nextH * 100)}%`);
              }
            } else {
              if (isEraser) {
                const nextS = stepBrushSize(store.bitmapEraser.size, dir);
                store.setBitmapEraser((er) => ({ ...er, size: nextS }));
                store.showBitmapHud(`Eraser Size: ${nextS} px`);
              } else {
                const nextS = stepBrushSize(store.bitmapBrush.size, dir);
                store.setBitmapBrush((b) => ({ ...b, size: nextS }));
                store.showBitmapHud(`Brush Size: ${nextS} px`);
              }
            }
            return;
          }

          // Number keys 1..9, 0 (and rapid two-digit entry) for Brush/Eraser opacity
          if (!e.altKey && !e.shiftKey && /^[0-9]$/.test(e.key)) {
            e.preventDefault();
            const digit = Number(e.key);
            const now = performance.now();
            const parsed = parseOpacityDigitKey(
              digit,
              opacityDigitRef.current.digit,
              opacityDigitRef.current.time,
              now
            );
            opacityDigitRef.current = { digit: parsed.nextPrevDigit, time: parsed.nextTimestamp };
            const pct = Math.round(parsed.opacity * 100);
            if (store.activeBitmapTool === "bitmap-eraser") {
              store.setBitmapEraser((er) => ({ ...er, opacity: parsed.opacity }));
              store.showBitmapHud(`Eraser Opacity: ${pct}%`);
            } else {
              store.setBitmapBrush((b) => ({ ...b, opacity: parsed.opacity }));
              store.showBitmapHud(`Opacity: ${pct}%`);
            }
            return;
          }

          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            if (store.bitmapSelection?.bounds) {
              store.clearSelectedBitmapPixels();
            }
            return;
          }
          // Block all vector-only shortcuts (A, P, N, G, U, O, \, H, Arrow nudges, etc.) in Bitmap mode
          return;
        }
        if (key === "v") store.setActiveTool("select");
        else if (key === "a") store.setActiveTool("directSelect");
        else if (key === "c" && e.shiftKey) store.setActiveTool("anchorPoint");
        else if (key === "p") store.setActiveTool("pen");
        else if (key === "n") store.setActiveTool("pencil");
        else if (key === "t") store.setActiveTool("type");
        else if (key === "m" && e.shiftKey) store.setActiveTool("shapeBuilder");
        else if (key === "m") store.setActiveTool("rect");
        else if (key === "g") store.setActiveTool("gradient");
        else if (key === "u") store.setActiveTool("mesh");
        else if (key === "o" && e.shiftKey) store.setActiveTool("artboard");
        else if (key === "i") store.setActiveTool("eyedropper");
        else if (key === "l") store.setActiveTool("ellipse");
        else if (e.key === "\\") store.setActiveTool("line");
        else if (key === "h") store.setActiveTool("hand");
        else if (key === "x") store.swapFillStroke();
        else if (e.key === "/") store.applySwatchColor(null);
        else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          if (store.selectedGuideId) {
            store.removeGuide(store.selectedGuideId);
            return;
          }
          // Gradient Tool (G): Delete removes the selected color stop, not the shape.
          if (
            store.activeTool === "gradient" &&
            store.selectedGradientStopId &&
            store.deleteSelectedGradientStop()
          ) {
            return;
          }
          store.deleteSelection();
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          store.nudgeSelection(e.shiftKey ? -10 : -1, 0);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          store.nudgeSelection(e.shiftKey ? 10 : 1, 0);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          store.nudgeSelection(0, e.shiftKey ? -10 : -1);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          store.nudgeSelection(0, e.shiftKey ? 10 : 1);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setSpacePanning(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [store, handleFitView]);

  return (
    <div className={`editor-shell${store.comfortableUi ? " comfortable-ui" : ""}`}>
      <TopBar store={store} panelLayout={panelLayout} onFitView={handleFitView} onOpenShortcuts={() => setShortcutsOpen(true)} />
      {updateNotice && (
        <div
          className={"recovery-banner update-notice update-notice-" + updateNotice.kind}
          role={updateNotice.kind === "warning" ? "alert" : "status"}
          data-testid="update-notice"
        >
          <span>{updateNotice.text}</span>
          <div className="recovery-actions">
            <button type="button" className="mini-btn" onClick={() => setUpdateNotice(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      {store.recoveryDraft && (
        <div className="recovery-banner" role="status" data-testid="recovery-banner">
          <span>
            Unsaved session found: <strong>{store.recoveryDraft.doc.name}</strong>
          </span>
          <div className="recovery-actions">
            <button type="button" className="mini-btn accent-btn" onClick={store.restoreRecoveryDraft}>
              Restore
            </button>
            <button type="button" className="mini-btn" onClick={store.dismissRecoveryDraft}>
              Dismiss
            </button>
          </div>
        </div>
      )}
      <div className="workspace-body">
        <ToolRail store={store} />
        {store.tabletQuickBar && (
          <div className="tablet-quick-bar" role="toolbar" aria-label="Tablet Quick-Bar">
            <button
              type="button"
              className="tqb-btn"
              disabled={!store.canUndo}
              onClick={store.undo}
              title="Undo"
            >
              ↶ Undo
            </button>
            <button
              type="button"
              className="tqb-btn"
              disabled={!store.canRedo}
              onClick={store.redo}
              title="Redo"
            >
              ↷ Redo
            </button>
            <span className="tqb-sep" aria-hidden="true" />
            <button
              type="button"
              className="tqb-btn"
              onClick={() => {
                if (store.activeBitmapTool === "bitmap-eraser") {
                  store.setBitmapEraser((prev) => ({ ...prev, size: Math.max(1, Math.round(prev.size * 0.8)) }));
                } else {
                  store.setBitmapBrush((prev) => ({ ...prev, size: Math.max(1, Math.round(prev.size * 0.8)) }));
                }
              }}
              title="Decrease Brush Size"
            >
              − Size
            </button>
            <button
              type="button"
              className="tqb-btn"
              onClick={() => {
                if (store.activeBitmapTool === "bitmap-eraser") {
                  store.setBitmapEraser((prev) => ({ ...prev, size: Math.min(400, Math.round(prev.size * 1.25 + 1)) }));
                } else {
                  store.setBitmapBrush((prev) => ({ ...prev, size: Math.min(400, Math.round(prev.size * 1.25 + 1)) }));
                }
              }}
              title="Increase Brush Size"
            >
              + Size
            </button>
            <span className="tqb-sep" aria-hidden="true" />
            <button
              type="button"
              className="tqb-btn"
              onClick={() => {
                if (store.studioMode === "bitmap") {
                  store.swapBitmapColors();
                } else {
                  store.swapFillStroke();
                }
              }}
              title="Swap Foreground / Background Colors (X)"
            >
              ⇄ Swap
            </button>
            <button
              type="button"
              className="tqb-btn tqb-close"
              onClick={() => store.setTabletQuickBar(false)}
              title="Hide Tablet Quick-Bar"
              aria-label="Hide Tablet Quick-Bar"
            >
              ×
            </button>
          </div>
        )}
        <CanvasViewport
          store={store}
          spacePanning={spacePanning}
          onContainerReady={handleContainerReady}
        />
        <ErrorBoundary scope="Inspector">
          <Inspector store={store} panelLayout={panelLayout} />
        </ErrorBoundary>
      </div>
      <StatusBar
        store={store}
        onZoomIn={() => zoomBy(1.25)}
        onZoomOut={() => zoomBy(0.8)}
        onFitView={handleFitView}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
};

export default App;
