import React, { useMemo, useRef, useState } from "react";
import type { AnchorPoint, BitmapBlendMode, VectorPath } from "../types/document";
import { BITMAP_BLEND_MODE_LABELS, getActiveLayer, getActivePage } from "../core/bitmapEngine";
import { hasActiveLayerStyles } from "../core/bitmapLayerStyles";
import type { EditorStore } from "../state/editorStore";
import { buildLayerTree, type LayerGroupNode, type LayerTreeNode } from "../core/layersTree";
import { getPathBounds } from "../core/math";
import { sortGradientStops } from "../core/gradient";

interface LayersPanelProps {
  store: EditorStore;
}

function contourToNormalizedSvgPath(
  anchors: AnchorPoint[],
  closed: boolean,
  minX: number,
  minY: number,
  scale: number,
  padX: number,
  padY: number
): string {
  if (anchors.length === 0) return "";
  const tx = (x: number) => ((x - minX) * scale + padX).toFixed(2);
  const ty = (y: number) => ((y - minY) * scale + padY).toFixed(2);

  let d = `M${tx(anchors[0].x)} ${ty(anchors[0].y)}`;
  const segCount = closed ? anchors.length : anchors.length - 1;
  for (let i = 0; i < segCount; i++) {
    const a = anchors[i];
    const b = anchors[(i + 1) % anchors.length];
    if (a.outHandle || b.inHandle) {
      const c1 = a.outHandle ?? a;
      const c2 = b.inHandle ?? b;
      d += ` C${tx(c1.x)} ${ty(c1.y)} ${tx(c2.x)} ${ty(c2.y)} ${tx(b.x)} ${ty(b.y)}`;
    } else {
      d += ` L${tx(b.x)} ${ty(b.y)}`;
    }
  }
  if (closed) d += " Z";
  return d;
}

const LayerThumbnail: React.FC<{ path: VectorPath }> = React.memo(({ path }) => {
  if (path.kind === "bitmap-notebook") {
    return (
      <span className="layer-thumb layer-thumb-notebook" title="Bitmap Notebook — double-click on canvas to edit" aria-hidden="true">
        <span>NB</span>
      </span>
    );
  }

  if (path.kind === "text") {
    const color = path.style.fill ?? path.style.stroke ?? "#e2e8f0";
    return (
      <span className="layer-thumb layer-thumb-text" title="Text object" aria-hidden="true">
        <span style={{ color }}>T</span>
      </span>
    );
  }

  const bounds = getPathBounds(path);
  const size = 22;
  const pad = 2.5;
  const inner = size - pad * 2;
  const bw = Math.max(1e-3, bounds.width);
  const bh = Math.max(1e-3, bounds.height);
  const scale = Math.min(inner / bw, inner / bh);
  const padX = pad + (inner - bw * scale) / 2;
  const padY = pad + (inner - bh * scale) / 2;

  let d = contourToNormalizedSvgPath(path.anchors, path.closed, bounds.x, bounds.y, scale, padX, padY);
  if (path.subpaths && path.subpaths.length > 0) {
    for (const sub of path.subpaths) {
      const subD = contourToNormalizedSvgPath(sub, true, bounds.x, bounds.y, scale, padX, padY);
      if (subD) d += " " + subD;
    }
  }

  const grad = path.fillGradient ?? null;
  const gradId = grad ? `lt-grad-${path.id.replace(/[^a-zA-Z0-9_-]/g, "")}` : null;
  const fillVal = grad && gradId ? `url(#${gradId})` : (path.style.fill ?? "none");
  const strokeVal = path.style.stroke ?? (fillVal === "none" ? "#94a3b8" : "none");
  const strokeW = strokeVal !== "none" ? Math.min(2.2, Math.max(1, path.style.strokeWidth * scale)) : 0;

  return (
    <span className="layer-thumb" aria-hidden="true">
      <svg viewBox="0 0 22 22" width="22" height="22">
        {grad && gradId && (
          <defs>
            {grad.type === "radial" ? (
              <radialGradient id={gradId} cx="50%" cy="50%" r="50%">
                {sortGradientStops(grad.stops).map((st) => (
                  <stop
                    key={st.id}
                    offset={`${Math.round(st.offset * 100)}%`}
                    stopColor={st.color}
                    stopOpacity={st.opacity}
                  />
                ))}
              </radialGradient>
            ) : (
              <linearGradient
                id={gradId}
                x1={`${Math.round(grad.x1 * 100)}%`}
                y1={`${Math.round(grad.y1 * 100)}%`}
                x2={`${Math.round(grad.x2 * 100)}%`}
                y2={`${Math.round(grad.y2 * 100)}%`}
              >
                {sortGradientStops(grad.stops).map((st) => (
                  <stop
                    key={st.id}
                    offset={`${Math.round(st.offset * 100)}%`}
                    stopColor={st.color}
                    stopOpacity={st.opacity}
                  />
                ))}
              </linearGradient>
            )}
          </defs>
        )}
        <path
          d={d}
          fill={fillVal}
          fillRule="evenodd"
          stroke={strokeVal}
          strokeWidth={strokeW}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
});

const EyeIcon: React.FC<{ visible: boolean }> = ({ visible }) => (
  <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    {visible ? (
      <>
        <path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4-6.5-4-6.5-4z" />
        <circle cx="8" cy="8" r="1.9" fill="currentColor" stroke="none" />
      </>
    ) : (
      <>
        <path d="M2 2l12 12" />
        <path d="M6.4 4.3A6.9 6.9 0 0 1 8 4c4.1 0 6.5 4 6.5 4a12 12 0 0 1-2.1 2.5" />
        <path d="M9.6 11.7A6.9 6.9 0 0 1 8 12c-4.1 0-6.5-4-6.5-4a12 12 0 0 1 2.2-2.6" />
      </>
    )}
  </svg>
);

const LockIcon: React.FC<{ locked: boolean }> = ({ locked }) => (
  <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3.2" y="7.2" width="9.6" height="6.8" rx="1.6" />
    {locked ? (
      <path d="M5.4 7.2V5a2.6 2.6 0 0 1 5.2 0v2.2" />
    ) : (
      <path d="M5.4 7.2V5a2.6 2.6 0 0 1 4.9-1.2" />
    )}
  </svg>
);

const FolderIcon: React.FC = () => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round">
    <path d="M2 4.2A1.2 1.2 0 0 1 3.2 3h3.1l1.4 1.5h5.1A1.2 1.2 0 0 1 14 5.7v6.1a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 11.8V4.2z" />
  </svg>
);

interface DragState {
  sourceKey: string;
  movingIds: string[];
  startY: number;
  active: boolean;
}

interface DropIndicator {
  targetKey: string;
  targetPathId: string;
  position: "above" | "below";
}


const BitmapNotebookLayersView: React.FC<{ store: EditorStore }> = ({ store }) => {
  const nb = store.activeBitmapNotebook;
  const notebooks = Object.values(store.doc.bitmapNotebooks ?? {});
  const [renamingPageId, setRenamingPageId] = useState<string | null>(null);
  const [pageNameDraft, setPageNameDraft] = useState("");
  const [renamingLayerId, setRenamingLayerId] = useState<string | null>(null);
  const [layerNameDraft, setLayerNameDraft] = useState("");

  if (!nb) {
    return (
      <div className="layers-panel bitmap-layers-panel" data-testid="bitmap-layers-panel">
        <div className="hint-text layers-empty">No Bitmap Notebook yet.</div>
        <button
          type="button"
          className="full-btn accent-btn"
          onClick={() => store.createNewBitmapNotebook({ switchToBitmap: true })}
        >
          + Create Bitmap Notebook
        </button>
      </div>
    );
  }

  const activePage = getActivePage(nb);
  const activeLayer = getActiveLayer(nb);
  // Display raster layers top-to-bottom (topmost layer first in list)
  const displayLayers = [...activePage.layers].reverse();

  return (
    <div className="layers-panel bitmap-layers-panel" data-testid="bitmap-layers-panel">
      {/* Notebook header / switcher */}
      <div className="bitmap-nb-header">
        {notebooks.length > 1 ? (
          <select
            className="bitmap-nb-select"
            aria-label="Active Bitmap Notebook"
            value={nb.id}
            onChange={(e) => store.enterBitmapNotebook(e.target.value)}
          >
            {notebooks.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} ({item.pixelWidth}×{item.pixelHeight})
              </option>
            ))}
          </select>
        ) : (
          <span className="bitmap-nb-title" title={nb.name}>
            {nb.name} <span className="mono-val">({nb.pixelWidth}×{nb.pixelHeight})</span>
          </span>
        )}
        <button
          type="button"
          className="mini-btn"
          onClick={() => store.createNewBitmapNotebook({ switchToBitmap: true })}
          title="New Bitmap Notebook"
        >
          + NB
        </button>
      </div>

      {/* Pages switcher */}
      <div className="bitmap-pages-section" aria-label="Notebook pages">
        <div className="bitmap-section-head">
          <span className="prop-label">Pages ({nb.pages.length})</span>
          <div className="bitmap-section-actions">
            <button
              type="button"
              className="mini-btn"
              onClick={() => store.addBitmapPage()}
              title="Add new page"
            >
              + Page
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => store.duplicateBitmapPage(activePage.id)}
              title="Duplicate current page"
            >
              Dup
            </button>
            <button
              type="button"
              className="mini-btn danger"
              disabled={nb.pages.length <= 1}
              onClick={() => store.deleteBitmapPage(activePage.id)}
              title="Delete current page"
            >
              Del
            </button>
          </div>
        </div>
        <div className="bitmap-page-tabs" role="tablist">
          {nb.pages.map((page) => {
            const isAct = page.id === activePage.id;
            return (
              <div
                key={page.id}
                role="tab"
                aria-selected={isAct}
                className={`bitmap-page-tab ${isAct ? "active" : ""}`}
                onClick={() => store.switchBitmapPage(page.id)}
                onDoubleClick={() => {
                  setRenamingPageId(page.id);
                  setPageNameDraft(page.name);
                }}
                title="Click to switch page, double-click to rename"
              >
                {renamingPageId === page.id ? (
                  <input
                    type="text"
                    className="layer-rename-input"
                    value={pageNameDraft}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setPageNameDraft(e.target.value)}
                    onBlur={() => {
                      store.renameBitmapPage(page.id, pageNameDraft);
                      setRenamingPageId(null);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        store.renameBitmapPage(page.id, pageNameDraft);
                        setRenamingPageId(null);
                      } else if (e.key === "Escape") {
                        setRenamingPageId(null);
                      }
                    }}
                  />
                ) : (
                  <span>{page.name}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Active layer blend mode & opacity */}
      {activeLayer && (
        <div className="bitmap-layer-blend-bar">
          <select
            className="bitmap-blend-select"
            aria-label="Layer blend mode"
            value={activeLayer.blendMode}
            onChange={(e) =>
              store.updateBitmapLayer(activeLayer.id, {
                blendMode: e.target.value as BitmapBlendMode
              })
            }
          >
            {(Object.keys(BITMAP_BLEND_MODE_LABELS) as BitmapBlendMode[]).map((mode) => (
              <option key={mode} value={mode}>
                {BITMAP_BLEND_MODE_LABELS[mode]}
              </option>
            ))}
          </select>
          <div className="bitmap-layer-opacity">
            <span className="mono-val">{Math.round(activeLayer.opacity * 100)}%</span>
            <input
              type="range"
              className="insp-slider"
              aria-label="Layer opacity"
              min={0}
              max={100}
              step={1}
              value={Math.round(activeLayer.opacity * 100)}
              onChange={(e) =>
                store.updateBitmapLayer(activeLayer.id, {
                  opacity: Number(e.target.value) / 100
                })
              }
            />
          </div>
        </div>
      )}

      {/* Raster layers stack */}
      <div className="layer-tree-list bitmap-raster-layers">
        {displayLayers.map((layer) => {
          const stackIdx = activePage.layers.findIndex((l) => l.id === layer.id);
          const isAct = layer.id === activeLayer?.id;
          return (
            <div
              key={layer.id}
              data-testid="bitmap-layer-row"
              className={[
                "layer-tree-row",
                isAct ? "selected" : "",
                !layer.visible ? "is-hidden" : "",
                layer.locked ? "is-locked" : ""
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => store.setActiveBitmapLayer(layer.id)}
            >
              <button
                type="button"
                className={`layer-col-btn layer-eye-col ${layer.visible ? "quiet" : "off"}`}
                title={layer.visible ? "Hide layer" : "Show layer"}
                onClick={(e) => {
                  e.stopPropagation();
                  store.updateBitmapLayer(layer.id, { visible: !layer.visible });
                }}
              >
                <EyeIcon visible={layer.visible} />
              </button>
              <button
                type="button"
                className={`layer-col-btn layer-lock-col ${layer.locked ? "locked" : "quiet"}`}
                title={layer.locked ? "Unlock layer" : "Lock layer"}
                onClick={(e) => {
                  e.stopPropagation();
                  store.updateBitmapLayer(layer.id, { locked: !layer.locked });
                }}
              >
                <LockIcon locked={layer.locked} />
              </button>
              <div className="layer-main-cell">
                <span className="layer-thumb bitmap-layer-thumb" aria-hidden="true">
                  {layer.imageDataUrl ? (
                    <img src={layer.imageDataUrl} alt="" />
                  ) : (
                    <span className="bitmap-thumb-blank" />
                  )}
                </span>
                {layer.maskDataUrl !== undefined && (
                  <button
                    type="button"
                    className={`mini-btn bitmap-mask-badge ${store.editingBitmapMaskLayerId === layer.id ? "active" : ""} ${layer.maskEnabled === false ? "off" : ""}`}
                    title={
                      store.editingBitmapMaskLayerId === layer.id
                        ? "Editing layer mask (click to return to painting layer pixels)"
                        : "Click to paint on this layer's mask (white=reveal, black=hide)"
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      store.setActiveBitmapLayer(layer.id);
                      store.setEditingBitmapMaskLayerId(
                        store.editingBitmapMaskLayerId === layer.id ? null : layer.id
                      );
                    }}
                  >
                    {layer.maskEnabled === false ? "M✕" : "M"}
                  </button>
                )}
                {hasActiveLayerStyles(layer.layerStyles) && (
                  <button
                    type="button"
                    className="mini-btn fx-badge"
                    title="Active Layer Styles (click to edit in Bitmap Studio)"
                    onClick={(e) => {
                      e.stopPropagation();
                      store.setActiveBitmapLayer(layer.id);
                      window.dispatchEvent(new Event("lumina:open-layer-styles"));
                    }}
                  >
                    fx
                  </button>
                )}
                {renamingLayerId === layer.id ? (
                  <input
                    type="text"
                    className="layer-rename-input"
                    value={layerNameDraft}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setLayerNameDraft(e.target.value)}
                    onBlur={() => {
                      store.renameBitmapLayer(layer.id, layerNameDraft);
                      setRenamingLayerId(null);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        store.renameBitmapLayer(layer.id, layerNameDraft);
                        setRenamingLayerId(null);
                      } else if (e.key === "Escape") {
                        setRenamingLayerId(null);
                      }
                    }}
                  />
                ) : (
                  <span
                    className="layer-name-text"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      setRenamingLayerId(layer.id);
                      setLayerNameDraft(layer.name);
                    }}
                    title="Double-click to rename layer"
                  >
                    {layer.name}
                  </span>
                )}
              </div>
              <div className="bitmap-layer-order-btns">
                <button
                  type="button"
                  className="mini-btn"
                  disabled={stackIdx >= activePage.layers.length - 1}
                  title="Move layer up"
                  onClick={(e) => {
                    e.stopPropagation();
                    store.reorderBitmapLayer(layer.id, stackIdx + 1);
                  }}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  disabled={stackIdx <= 0}
                  title="Move layer down"
                  onClick={(e) => {
                    e.stopPropagation();
                    store.reorderBitmapLayer(layer.id, stackIdx - 1);
                  }}
                >
                  ↓
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Layer operations & Mask controls */}
      {activeLayer && (
        <div className="bitmap-layer-ops-bar" data-testid="bitmap-layer-ops">
          <button
            type="button"
            className="mini-btn"
            onClick={() => store.duplicateBitmapLayer(activeLayer.id)}
            title="Duplicate active layer"
          >
            Dup
          </button>
          <button
            type="button"
            className="mini-btn"
            disabled={activePage.layers.findIndex((l) => l.id === activeLayer.id) <= 0}
            onClick={() => void store.mergeBitmapLayerDown(activeLayer.id)}
            title="Merge active layer down into the layer below"
          >
            Merge ↓
          </button>
          <button
            type="button"
            className="mini-btn"
            disabled={activePage.layers.length <= 1}
            onClick={() => void store.flattenBitmapLayers()}
            title="Flatten all visible layers into one"
          >
            Flatten
          </button>
          {activeLayer.maskDataUrl === undefined ? (
            <button
              type="button"
              className="mini-btn"
              onClick={() => store.addBitmapLayerMask(activeLayer.id)}
              title="Add non-destructive grayscale layer mask"
            >
              + Mask
            </button>
          ) : (
            <>
              <button
                type="button"
                className={`mini-btn ${store.editingBitmapMaskLayerId === activeLayer.id ? "active" : ""}`}
                onClick={() =>
                  store.setEditingBitmapMaskLayerId(
                    store.editingBitmapMaskLayerId === activeLayer.id ? null : activeLayer.id
                  )
                }
                title="Toggle painting on the layer mask vs layer pixels"
              >
                {store.editingBitmapMaskLayerId === activeLayer.id ? "Mask ON" : "Edit M"}
              </button>
              <button
                type="button"
                className="mini-btn"
                onClick={() => store.toggleBitmapLayerMask(activeLayer.id)}
                title={activeLayer.maskEnabled === false ? "Enable layer mask" : "Disable layer mask"}
              >
                {activeLayer.maskEnabled === false ? "Show M" : "Hide M"}
              </button>
              <button
                type="button"
                className="mini-btn danger"
                onClick={() => store.deleteBitmapLayerMask(activeLayer.id)}
                title="Delete layer mask"
              >
                Del M
              </button>
            </>
          )}
        </div>
      )}

      {/* Raster layers footer */}
      <div className="layers-footer-bar">
        <button
          type="button"
          className="layers-footer-btn"
          onClick={() => store.addBitmapLayer()}
          title="Add a new transparent raster layer"
        >
          + Layer
        </button>
        <button
          type="button"
          className="layers-footer-btn danger"
          disabled={!activeLayer || activePage.layers.length <= 1}
          onClick={() => activeLayer && store.deleteBitmapLayer(activeLayer.id)}
          title="Delete active raster layer"
        >
          Delete
        </button>
        <button
          type="button"
          className="layers-footer-btn"
          onClick={() => store.setStudioMode("vector")}
          title="Return to Vector Studio"
        >
          Done
        </button>
      </div>
    </div>
  );
};

export const LayersPanel: React.FC<LayersPanelProps> = ({ store }) => {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [groupRenameDraft, setGroupRenameDraft] = useState("");
  const groupRenameCancelledRef = useRef(false);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);

  const dragRef = useRef<DragState | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const tree: LayerTreeNode[] = useMemo(() => buildLayerTree(store.doc.paths, store.doc.groupNames), [store.doc.paths, store.doc.groupNames]);

  const toggleGroupExpand = (groupId: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const handleRowPointerDown = (
    e: React.PointerEvent,
    sourceKey: string,
    movingIds: string[]
  ) => {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement;
    if (targetEl.closest("button") || targetEl.closest("input")) return;

    dragRef.current = {
      sourceKey,
      movingIds,
      startY: e.clientY,
      active: false
    };

    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.active && Math.abs(ev.clientY - d.startY) >= 5) {
        d.active = true;
        setDraggingKey(d.sourceKey);
      }
      if (!d.active) return;

      const listEl = listRef.current;
      if (!listEl) return;
      const rows = Array.from(listEl.querySelectorAll<HTMLElement>("[data-layer-row-key]"));
      let best: DropIndicator | null = null;
      for (const row of rows) {
        const key = row.dataset.layerRowKey ?? "";
        const targetPathId = row.dataset.layerTargetPathId ?? "";
        if (!key || !targetPathId || key === d.sourceKey) continue;
        const rect = row.getBoundingClientRect();
        if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
          const mid = rect.top + rect.height / 2;
          best = {
            targetKey: key,
            targetPathId,
            position: ev.clientY < mid ? "above" : "below"
          };
          break;
        }
      }
      setDropIndicator(best);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const d = dragRef.current;
      dragRef.current = null;
      setDraggingKey(null);
      setDropIndicator((current) => {
        if (d?.active && current) {
          store.movePathsToTarget(d.movingIds, current.targetPathId, current.position);
        }
        return null;
      });
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const renderPathRow = (p: VectorPath, depth: number) => {
    const selected = store.selectedPathIds.has(p.id);
    const rowKey = "p:" + p.id;
    const isDropAbove = dropIndicator?.targetKey === rowKey && dropIndicator.position === "above";
    const isDropBelow = dropIndicator?.targetKey === rowKey && dropIndicator.position === "below";

    return (
      <div
        key={p.id}
        data-testid="layer-path-row"
        data-layer-row-key={rowKey}
        data-layer-target-path-id={p.id}
        className={[
          "layer-tree-row",
          depth > 0 ? "layer-child-row" : "",
          selected ? "selected" : "",
          !p.visible ? "is-hidden" : "",
          p.locked ? "is-locked" : "",
          draggingKey === rowKey ? "is-dragging" : "",
          isDropAbove ? "layer-drop-above" : "",
          isDropBelow ? "layer-drop-below" : ""
        ]
          .filter(Boolean)
          .join(" ")}
        onPointerDown={(e) => handleRowPointerDown(e, rowKey, [p.id])}
        onClick={(e) => {
          if (renamingId === p.id) return;
          if (e.shiftKey) {
            const next = new Set(store.selectedPathIds);
            if (next.has(p.id)) next.delete(p.id);
            else next.add(p.id);
            store.setSelectedPathIds(next);
          } else {
            store.setSelectedPathIds(new Set([p.id]));
          }
        }}
      >
        <button
          type="button"
          className={`layer-col-btn layer-eye-col ${p.visible ? "quiet" : "off"}`}
          title={p.visible ? "Hide layer" : "Show layer"}
          aria-label={p.visible ? `Hide ${p.name}` : `Show ${p.name}`}
          onClick={(e) => {
            e.stopPropagation();
            store.togglePathVisibility(p.id);
          }}
        >
          <EyeIcon visible={p.visible} />
        </button>

        <button
          type="button"
          className={`layer-col-btn layer-lock-col ${p.locked ? "locked" : "quiet"}`}
          title={p.locked ? "Unlock layer" : "Lock layer"}
          aria-label={p.locked ? `Unlock ${p.name}` : `Lock ${p.name}`}
          onClick={(e) => {
            e.stopPropagation();
            store.togglePathLock(p.id);
          }}
        >
          <LockIcon locked={p.locked} />
        </button>

        <div className="layer-main-cell" style={depth > 0 ? { paddingLeft: 14 } : undefined}>
          <LayerThumbnail path={p} />
          {renamingId === p.id ? (
            <input
              type="text"
              className="layer-rename-input"
              value={renameDraft}
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => {
                store.renamePath(p.id, renameDraft);
                setRenamingId(null);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") {
                  store.renamePath(p.id, renameDraft);
                  setRenamingId(null);
                } else if (e.key === "Escape") {
                  setRenamingId(null);
                }
              }}
            />
          ) : (
            <span
              className="layer-tree-name"
              title={`${p.name} (double-click to rename)`}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setRenamingId(p.id);
                setRenameDraft(p.name);
              }}
            >
              {p.name}
            </span>
          )}
          {p.isClipMask && (
            <span className="layer-mini-tag" title="Clipping Mask">
              Mask
            </span>
          )}
        </div>
      </div>
    );
  };

  const renderGroupNode = (node: LayerGroupNode) => {
    const collapsed = collapsedGroups.has(node.groupId);
    const allSelected = node.pathIds.every((id) => store.selectedPathIds.has(id));
    const someSelected = !allSelected && node.pathIds.some((id) => store.selectedPathIds.has(id));
    const topMemberId = node.paths[0]?.id ?? "";
    const isDropAbove = dropIndicator?.targetKey === node.key && dropIndicator.position === "above";
    const isDropBelow = dropIndicator?.targetKey === node.key && dropIndicator.position === "below";

    return (
      <div key={node.key} className="layer-group-block" data-testid="layer-group-folder">
        <div
          data-layer-row-key={node.key}
          data-layer-target-path-id={topMemberId}
          className={[
            "layer-tree-row",
            "layer-group-row",
            allSelected ? "selected" : someSelected ? "partial-selected" : "",
            !node.someVisible ? "is-hidden" : "",
            node.allLocked ? "is-locked" : "",
            draggingKey === node.key ? "is-dragging" : "",
            isDropAbove ? "layer-drop-above" : "",
            isDropBelow ? "layer-drop-below" : ""
          ]
            .filter(Boolean)
            .join(" ")}
          onPointerDown={(e) => handleRowPointerDown(e, node.key, node.pathIds)}
          onClick={(e) => {
            if (renamingGroupId === node.groupId) return;
            if (e.shiftKey) {
              const next = new Set(store.selectedPathIds);
              if (allSelected) {
                for (const id of node.pathIds) next.delete(id);
              } else {
                for (const id of node.pathIds) next.add(id);
              }
              store.setSelectedPathIds(next);
            } else {
              store.setSelectedPathIds(new Set(node.pathIds));
            }
          }}
        >
          <button
            type="button"
            className={`layer-col-btn layer-eye-col ${node.someVisible ? "quiet" : "off"}`}
            title={node.someVisible ? "Hide group" : "Show group"}
            aria-label={node.someVisible ? `Hide ${node.name}` : `Show ${node.name}`}
            onClick={(e) => {
              e.stopPropagation();
              store.setPathsVisibility(node.pathIds, !node.someVisible);
            }}
          >
            <EyeIcon visible={node.someVisible} />
          </button>

          <button
            type="button"
            className={`layer-col-btn layer-lock-col ${node.allLocked ? "locked" : "quiet"}`}
            title={node.allLocked ? "Unlock group" : "Lock group"}
            aria-label={node.allLocked ? `Unlock ${node.name}` : `Lock ${node.name}`}
            onClick={(e) => {
              e.stopPropagation();
              store.setPathsLock(node.pathIds, !node.allLocked);
            }}
          >
            <LockIcon locked={node.allLocked} />
          </button>

          <div className="layer-main-cell">
            <button
              type="button"
              className="layer-chevron-btn"
              data-testid="layer-group-chevron"
              title={collapsed ? "Expand group" : "Collapse group"}
              aria-expanded={!collapsed}
              onClick={(e) => {
                e.stopPropagation();
                toggleGroupExpand(node.groupId);
              }}
            >
              {collapsed ? "▸" : "▾"}
            </button>
            <span className="layer-folder-icon" aria-hidden="true">
              <FolderIcon />
            </span>
            {renamingGroupId === node.groupId ? (
              <input
                type="text"
                className="layer-rename-input"
                data-testid="layer-group-rename-input"
                value={groupRenameDraft}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => setGroupRenameDraft(e.target.value)}
                onBlur={() => {
                  if (!groupRenameCancelledRef.current) {
                    store.renameGroup(node.groupId, groupRenameDraft);
                  }
                  groupRenameCancelledRef.current = false;
                  setRenamingGroupId(null);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    groupRenameCancelledRef.current = true;
                    e.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <span
                className="layer-tree-name"
                data-testid="layer-group-name"
                title={node.name + " (double-click to rename)"}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  groupRenameCancelledRef.current = false;
                  setRenamingGroupId(node.groupId);
                  setGroupRenameDraft(node.name);
                }}
              >
                {node.name}
              </span>
            )}
            <span className="layer-count-pill">{node.paths.length}</span>
          </div>
        </div>

        {!collapsed && (
          <div className="layer-group-children">
            {node.paths.map((child) => renderPathRow(child, 1))}
          </div>
        )}
      </div>
    );
  };

  if (store.studioMode === "bitmap") {
    return <BitmapNotebookLayersView store={store} />;
  }

  const hasSelection = store.selectedPathIds.size > 0;

  return (
    <div className="layers-panel" data-testid="layers-panel">
      <div className="layer-list-header" aria-hidden="true">
        <span className="layer-col-head">👁</span>
        <span className="layer-col-head">🔒</span>
        <span className="layer-name-head">Object · Drag to reorder</span>
      </div>

      <div className="layer-tree-list" ref={listRef}>
        {tree.length === 0 ? (
          <div className="hint-text layers-empty">No objects yet. Draw a shape or type text.</div>
        ) : (
          tree.map((node) =>
            node.kind === "group" ? renderGroupNode(node) : renderPathRow(node.path, 0)
          )
        )}
      </div>

      <div className="layers-footer-bar" data-testid="layers-footer-bar">
        <button
          type="button"
          className="layers-footer-btn"
          disabled={!store.canGroup}
          title="Group selection (Ctrl+G)"
          onClick={() => store.groupSelection()}
        >
          Group
        </button>
        <button
          type="button"
          className="layers-footer-btn"
          disabled={!store.canUngroup}
          title="Ungroup selection (Ctrl+Shift+G)"
          onClick={() => store.ungroupSelection()}
        >
          Ungroup
        </button>
        <button
          type="button"
          className="layers-footer-btn"
          disabled={!hasSelection}
          title="Duplicate selection (Ctrl+D)"
          onClick={() => store.duplicateSelection()}
        >
          Duplicate
        </button>
        <button
          type="button"
          className="layers-footer-btn danger"
          disabled={!hasSelection}
          title="Delete selection (Del)"
          onClick={() => store.deleteSelection()}
        >
          Delete
        </button>
      </div>
    </div>
  );
};
