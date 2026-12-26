import React, { useRef } from "react";
import {
  getGroupMinSize,
  PANEL_TITLES,
  type DockInsertPosition,
  type PanelGroup,
  type PanelId
} from "../state/panelLayout";
import { resolvePanelDropPosition, shouldHandlePanelPointer } from "../core/panelDrag";

interface DockablePanelProps {
  group: PanelGroup;
  badge?: React.ReactNode;
  className?: string;
  onClosePanel: (id: PanelId) => void;
  onCloseGroup: (groupId: string) => void;
  onSelectTab: (groupId: string, tabId: PanelId) => void;
  onToggleCollapse: (groupId: string) => void;
  onToggleDock: (groupId: string) => void;
  onMoveGroup: (groupId: string, x: number, y: number, docked: boolean) => void;
  onResizeGroup: (groupId: string, width: number, height: number | null) => void;
  onMergeIntoGroup: (sourceGroupId: string, targetGroupId: string, singleTab?: PanelId) => void;
  onTearOutTab: (sourceGroupId: string, tabId: PanelId, x: number, y: number, docked: boolean) => void;
  onReorderDockedGroup: (sourceGroupId: string, targetGroupId: string, position: DockInsertPosition) => void;
  onInsertTornTabIntoDock: (
    sourceGroupId: string,
    tabId: PanelId,
    targetGroupId: string,
    position: DockInsertPosition
  ) => void;
  onFocusGroup: (groupId: string) => void;
  children: React.ReactNode;
}

function findDropTargetGroupId(clientX: number, clientY: number, excludeGroupId: string): { id: string; el: HTMLElement } | null {
  const els = document.elementsFromPoint(clientX, clientY);
  for (const node of els) {
    const target = (node as HTMLElement).closest?.("[data-group-drop-id]") as HTMLElement | null;
    if (!target) continue;
    const tid = target.getAttribute("data-group-drop-id");
    if (tid && tid !== excludeGroupId) {
      return { id: tid, el: target };
    }
  }
  return null;
}

interface DockReorderHit {
  targetGroupId: string;
  position: DockInsertPosition;
  /** Viewport Y of the drop indicator line. */
  lineY: number;
  left: number;
  width: number;
}

const DOCK_EDGE_ZONE = 0.28;

/** True when the pointer is horizontally inside the right dock rail. */
function isInsideRightDock(clientX: number, clientY: number): boolean {
  const rail = document.querySelector<HTMLElement>("aside.inspector");
  if (!rail) return false;
  const r = rail.getBoundingClientRect();
  return clientX >= r.left && clientX <= r.right && clientY >= r.top - 4 && clientY <= r.bottom + 4;
}

/**
 * Resolve a vertical reorder slot in the right dock for the pointer position.
 * Top 28% of a docked group (or above the top-most) => above; bottom 28% (or below the
 * bottom-most) => below; middle 44% => null so the existing merge-into-tabs behavior applies.
 */
function findDockReorderTarget(
  clientX: number,
  clientY: number,
  excludeGroupId: string
): DockReorderHit | null {
  const rail = document.querySelector<HTMLElement>("aside.inspector");
  if (!rail || !isInsideRightDock(clientX, clientY)) return null;
  const groups = Array.from(rail.querySelectorAll<HTMLElement>(".dockable-panel.docked")).filter(
    (g) =>
      g.getAttribute("data-group-id") !== excludeGroupId &&
      !g.classList.contains("panel-dragging") &&
      g.getBoundingClientRect().height > 0
  );
  if (groups.length === 0) return null;
  const railRect = rail.getBoundingClientRect();
  const first = groups[0].getBoundingClientRect();
  const last = groups[groups.length - 1].getBoundingClientRect();
  const mk = (el: HTMLElement, position: DockInsertPosition): DockReorderHit => {
    const r = el.getBoundingClientRect();
    return {
      targetGroupId: el.getAttribute("data-group-id") ?? "",
      position,
      lineY: position === "above" ? r.top : r.bottom,
      left: railRect.left + 4,
      width: railRect.width - 8
    };
  };
  if (clientY < first.top) return mk(groups[0], "above");
  if (clientY > last.bottom) return mk(groups[groups.length - 1], "below");
  for (const g of groups) {
    const r = g.getBoundingClientRect();
    if (clientY < r.top || clientY > r.bottom) continue;
    const header = g.querySelector<HTMLElement>(".panel-header");
    const hr = header?.getBoundingClientRect();
    if (hr && hr.height > 0 && clientY >= hr.top && clientY <= hr.bottom) {
      // Over the header (the merge drop zone): split the header itself into top / middle / bottom
      // so the middle of the header still merges into tabs even when the group is tall.
      const hRatio = (clientY - hr.top) / hr.height;
      if (hRatio < DOCK_EDGE_ZONE) return mk(g, "above");
      if (hRatio > 1 - DOCK_EDGE_ZONE) return mk(g, "below");
      return null;
    }
    const ratio = (clientY - r.top) / Math.max(1, r.height);
    if (ratio < DOCK_EDGE_ZONE) return mk(g, "above");
    if (ratio > 1 - DOCK_EDGE_ZONE) return mk(g, "below");
    return null;
  }
  // Gap between docked groups: pick the nearest edge.
  let best: DockReorderHit | null = null;
  let bestDist = Infinity;
  for (const g of groups) {
    const r = g.getBoundingClientRect();
    for (const [pos, y] of [["above", r.top], ["below", r.bottom]] as [DockInsertPosition, number][]) {
      const d = Math.abs(clientY - y);
      if (d < bestDist) {
        bestDist = d;
        best = mk(g, pos);
      }
    }
  }
  return best;
}

function showDockDropLine(hit: DockReorderHit | null, current: HTMLDivElement | null): HTMLDivElement | null {
  if (!hit) {
    current?.remove();
    return null;
  }
  const line = current ?? document.createElement("div");
  if (!current) document.body.appendChild(line);
  line.className = hit.position === "above" ? "panel-dock-drop-line panel-dock-drop-above" : "panel-dock-drop-line panel-dock-drop-below";
  line.style.left = hit.left + "px";
  line.style.top = hit.lineY - 1.5 + "px";
  line.style.width = hit.width + "px";
  return line;
}

export const DockablePanel: React.FC<DockablePanelProps> = ({
  group,
  badge,
  className = "",
  onClosePanel,
  onCloseGroup,
  onSelectTab,
  onToggleCollapse,
  onToggleDock,
  onMoveGroup,
  onResizeGroup,
  onMergeIntoGroup,
  onTearOutTab,
  onReorderDockedGroup,
  onInsertTornTabIntoDock,
  onFocusGroup,
  children
}) => {
  const sectionRef = useRef<HTMLElement | null>(null);
  const isMultiTab = group.tabs.length > 1;
  const activeTitle = PANEL_TITLES[group.activeTab];

  // Drag the entire panel/group header (always-visible fixed preview even when docked!)
  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    if ((e.target as HTMLElement).closest("[data-tab-chip]")) return;
    if (e.button !== 0) return;
    e.preventDefault();
    onFocusGroup(group.id);

    const el = sectionRef.current;
    if (!el) return;
    const captureTarget = e.currentTarget;
    const activePointerId = e.pointerId;
    try { captureTarget.setPointerCapture(activePointerId); } catch {}

    const rect = el.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    let lastClientX = e.clientX;
    let lastClientY = e.clientY;
    const origLeft = rect.left;
    const origTop = rect.top;
    const origWidth = rect.width;
    const origHeight = rect.height;
    let moved = false;
    let placeholder: HTMLDivElement | null = null;
    let highlightedTarget: HTMLElement | null = null;
    let dropLine: HTMLDivElement | null = null;

    const clearHighlight = () => {
      if (highlightedTarget) {
        highlightedTarget.classList.remove("panel-drop-target");
        highlightedTarget = null;
      }
      dropLine = showDockDropLine(null, dropLine);
    };

    const cleanupVisuals = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      try { captureTarget.releasePointerCapture(activePointerId); } catch {}
      clearHighlight();
      if (placeholder) {
        placeholder.remove();
        placeholder = null;
      }
      el.style.transform = "";
      el.style.margin = "";
      el.style.pointerEvents = "";
      el.classList.remove("panel-dragging");
      if (group.docked) {
        el.style.position = "";
        el.style.left = "";
        el.style.top = "";
        el.style.width = "";
        el.style.zIndex = "";
      } else {
        el.style.zIndex = String(group.zIndex);
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 5) return;

      if (!moved) {
        moved = true;
        if (group.docked && el.parentElement) {
          placeholder = document.createElement("div");
          placeholder.className = "panel-drag-placeholder";
          placeholder.style.height = `${origHeight}px`;
          placeholder.style.flexShrink = "0";
          el.parentElement.insertBefore(placeholder, el);
        }
        el.style.position = "fixed";
        el.style.left = `${origLeft}px`;
        el.style.top = `${origTop}px`;
        el.style.width = `${origWidth}px`;
        el.style.margin = "0";
        el.style.zIndex = "1000";
        el.classList.add("panel-dragging");
      }

      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;

      el.style.pointerEvents = "none";
      const reorder = findDockReorderTarget(ev.clientX, ev.clientY, group.id);
      const hit = reorder ? null : findDropTargetGroupId(ev.clientX, ev.clientY, group.id);
      el.style.pointerEvents = "";

      dropLine = showDockDropLine(reorder, dropLine);
      if (hit?.el !== highlightedTarget) {
        if (highlightedTarget) highlightedTarget.classList.remove("panel-drop-target");
        highlightedTarget = null;
        if (hit) {
          highlightedTarget = hit.el;
          highlightedTarget.classList.add("panel-drop-target");
        }
      }
    };

    const onPointerCancel = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;
      cleanupVisuals();
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;

      const resolved = resolvePanelDropPosition({
        eventClientX: ev.clientX,
        eventClientY: ev.clientY,
        lastClientX,
        lastClientY,
        offsetX: startX - origLeft,
        offsetY: startY - origTop,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        panelWidth: origWidth || 270
      });

      let targetId: string | null = null;
      let dropReorder: DockReorderHit | null = null;
      if (moved) {
        el.style.pointerEvents = "none";
        dropReorder = findDockReorderTarget(resolved.clientX, resolved.clientY, group.id);
        targetId = dropReorder ? null : findDropTargetGroupId(resolved.clientX, resolved.clientY, group.id)?.id ?? null;
        el.style.pointerEvents = "";
      }
      const inRightDock = isInsideRightDock(resolved.clientX, resolved.clientY);

      cleanupVisuals();
      if (!moved) return;

      if (dropReorder) {
        onReorderDockedGroup(group.id, dropReorder.targetGroupId, dropReorder.position);
        return;
      }

      if (targetId) {
        onMergeIntoGroup(group.id, targetId);
        return;
      }

      const dx = resolved.clientX - startX;
      if (group.docked) {
        if (Math.abs(dx) > 28 && !inRightDock) {
          onMoveGroup(group.id, resolved.x, resolved.y, false);
        }
      } else {
        const nearRightRail = resolved.clientX >= window.innerWidth - 260;
        onMoveGroup(group.id, resolved.x, resolved.y, nearRightRail);
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  // Drag an individual tab chip in a multi-tab group to tear out or merge into another window
  const handleTabPointerDown = (e: React.PointerEvent<HTMLDivElement>, tabId: PanelId) => {
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onFocusGroup(group.id);
    onSelectTab(group.id, tabId);

    const captureTarget = e.currentTarget;
    const activePointerId = e.pointerId;
    try { captureTarget.setPointerCapture(activePointerId); } catch {}

    const startX = e.clientX;
    const startY = e.clientY;
    let lastClientX = e.clientX;
    let lastClientY = e.clientY;
    let torn = false;
    let ghost: HTMLDivElement | null = null;
    let highlightedTarget: HTMLElement | null = null;
    let dropLine: HTMLDivElement | null = null;

    const clearHighlight = () => {
      if (highlightedTarget) {
        highlightedTarget.classList.remove("panel-drop-target");
        highlightedTarget = null;
      }
      dropLine = showDockDropLine(null, dropLine);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      try { captureTarget.releasePointerCapture(activePointerId); } catch {}
      clearHighlight();
      if (ghost) {
        ghost.remove();
        ghost = null;
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;
      lastClientX = ev.clientX;
      lastClientY = ev.clientY;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!torn && Math.hypot(dx, dy) < 12) return;

      if (!torn) {
        torn = true;
        ghost = document.createElement("div");
        ghost.className = "panel-tab-drag-ghost";
        ghost.textContent = PANEL_TITLES[tabId];
        document.body.appendChild(ghost);
      }
      if (ghost) {
        ghost.style.left = `${ev.clientX + 10}px`;
        ghost.style.top = `${ev.clientY - 14}px`;
      }

      const reorder = findDockReorderTarget(ev.clientX, ev.clientY, "");
      const hit = reorder ? null : findDropTargetGroupId(ev.clientX, ev.clientY, group.id);
      dropLine = showDockDropLine(reorder, dropLine);
      if (hit?.el !== highlightedTarget) {
        if (highlightedTarget) highlightedTarget.classList.remove("panel-drop-target");
        highlightedTarget = null;
        if (hit) {
          highlightedTarget = hit.el;
          highlightedTarget.classList.add("panel-drop-target");
        }
      }
    };

    const onPointerCancel = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;
      cleanup();
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;
      cleanup();
      if (!torn) return;

      const resolved = resolvePanelDropPosition({
        eventClientX: ev.clientX,
        eventClientY: ev.clientY,
        lastClientX,
        lastClientY,
        offsetX: 40,
        offsetY: 16,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        panelWidth: 270
      });

      const reorder = findDockReorderTarget(resolved.clientX, resolved.clientY, "");
      if (reorder) {
        onInsertTornTabIntoDock(group.id, tabId, reorder.targetGroupId, reorder.position);
        return;
      }
      const hit = findDropTargetGroupId(resolved.clientX, resolved.clientY, group.id);
      if (hit) {
        onMergeIntoGroup(group.id, hit.id, tabId);
        return;
      }

      const nearRightRail =
        isInsideRightDock(resolved.clientX, resolved.clientY) ||
        (resolved.clientX >= window.innerWidth - 260 && !group.docked);
      onTearOutTab(group.id, tabId, resolved.x, resolved.y, nearRightRail);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  // Drag-to-resize handles for floating windows (enforcing default size as minimum floor)
  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    dir: "e" | "s" | "se"
  ) => {
    if (e.button !== 0 || group.docked) return;
    e.preventDefault();
    e.stopPropagation();
    onFocusGroup(group.id);

    const el = sectionRef.current;
    if (!el) return;
    const captureTarget = e.currentTarget;
    const activePointerId = e.pointerId;
    try { captureTarget.setPointerCapture(activePointerId); } catch {}

    const rect = el.getBoundingClientRect();
    const minSize = getGroupMinSize(group);
    const startX = e.clientX;
    const startY = e.clientY;
    const startW = Math.max(minSize.width, rect.width);
    const startH = Math.max(minSize.height, rect.height);
    let nextW = startW;
    let nextH: number | null = group.height;

    const cleanupResize = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      try { captureTarget.releasePointerCapture(activePointerId); } catch {}
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;
      if (dir === "e" || dir === "se") {
        const maxW = Math.max(minSize.width, window.innerWidth - rect.left - 12);
        nextW = Math.max(minSize.width, Math.min(maxW, Math.round(startW + (ev.clientX - startX))));
        el.style.width = `${nextW}px`;
      }
      if (dir === "s" || dir === "se") {
        const maxH = Math.max(minSize.height, window.innerHeight - rect.top - 12);
        nextH = Math.max(minSize.height, Math.min(maxH, Math.round(startH + (ev.clientY - startY))));
        el.style.height = `${nextH}px`;
      }
    };

    const onPointerCancel = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;
      cleanupResize();
      el.style.width = `${startW}px`;
      el.style.height = group.height ? `${group.height}px` : "";
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (!shouldHandlePanelPointer(activePointerId, ev.pointerId)) return;
      cleanupResize();
      onResizeGroup(group.id, nextW, nextH);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
  };

  const floatingStyle: React.CSSProperties | undefined = group.docked
    ? undefined
    : {
        position: "fixed",
        left: group.x,
        top: group.y,
        zIndex: group.zIndex,
        width: group.width,
        height: group.collapsed ? undefined : group.height ?? undefined
      };

  return (
    <section
      ref={sectionRef}
      data-group-id={group.id}
      data-docked-group-id={group.docked ? group.id : undefined}
      data-panel-id={group.activeTab}
      className={`panel dockable-panel ${group.docked ? "docked" : "floating"} ${group.collapsed ? "collapsed" : ""} ${isMultiTab ? "multi-tab" : ""} ${className}`}
      style={floatingStyle}
      onMouseDown={() => !group.docked && onFocusGroup(group.id)}
    >
      <div
        className={`panel-header panel-drag-handle ${isMultiTab ? "tabbed-header" : ""}`}
        data-group-drop-id={group.id}
        onPointerDown={handleHeaderPointerDown}
        title="Drag header to float, dock, reorder in the dock, or merge into tabs"
      >
        {isMultiTab ? (
          <div className="panel-tab-strip" role="tablist" aria-label="Grouped panels">
            <button
              type="button"
              className="panel-ctrl-btn"
              title={group.collapsed ? "Expand panel group" : "Collapse panel group"}
              aria-label={group.collapsed ? "Expand panel group" : "Collapse panel group"}
              onClick={() => onToggleCollapse(group.id)}
            >
              {group.collapsed ? "▸" : "▾"}
            </button>
            {group.tabs.map((tabId) => {
              const active = tabId === group.activeTab;
              return (
                <div
                  key={tabId}
                  data-tab-chip={tabId}
                  role="tab"
                  aria-selected={active}
                  className={`panel-tab-chip ${active ? "active" : ""}`}
                  onPointerDown={(e) => handleTabPointerDown(e, tabId)}
                  title={`Click to view ${PANEL_TITLES[tabId]}; drag out to tear off`}
                >
                  <span className="panel-tab-label">{PANEL_TITLES[tabId]}</span>
                  <button
                    type="button"
                    className="panel-tab-close"
                    aria-label={`Close ${PANEL_TITLES[tabId]} tab`}
                    title={`Close ${PANEL_TITLES[tabId]}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onClosePanel(tabId);
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="panel-title-wrap">
            <button
              type="button"
              className="panel-ctrl-btn"
              title={group.collapsed ? "Expand panel" : "Collapse panel"}
              aria-label={group.collapsed ? `Expand ${activeTitle}` : `Collapse ${activeTitle}`}
              onClick={() => onToggleCollapse(group.id)}
            >
              {group.collapsed ? "▸" : "▾"}
            </button>
            <span>{activeTitle}</span>
          </div>
        )}

        <div className="panel-header-actions">
          {!isMultiTab && badge !== undefined && <span className="panel-badge">{badge}</span>}
          <button
            type="button"
            className="panel-ctrl-btn"
            title={group.docked ? "Undock (float panel)" : "Dock panel to sidebar"}
            aria-label={group.docked ? `Float ${activeTitle}` : `Dock ${activeTitle}`}
            onClick={() => onToggleDock(group.id)}
          >
            {group.docked ? "❐" : "⇥"}
          </button>
          <button
            type="button"
            className="panel-ctrl-btn close-btn"
            title={isMultiTab ? "Close all tabs in group" : `Close ${activeTitle}`}
            aria-label={isMultiTab ? "Close tab group" : `Close ${activeTitle}`}
            onClick={() => (isMultiTab ? onCloseGroup(group.id) : onClosePanel(group.activeTab))}
          >
            ×
          </button>
        </div>
      </div>

      {!group.collapsed && <div className="panel-content-scroll">{children}</div>}

      {!group.docked && !group.collapsed && (
        <>
          <div
            className="panel-resize-handle resize-e"
            data-resize-dir="e"
            onPointerDown={(e) => handleResizePointerDown(e, "e")}
            title="Drag to resize width"
          />
          <div
            className="panel-resize-handle resize-s"
            data-resize-dir="s"
            onPointerDown={(e) => handleResizePointerDown(e, "s")}
            title="Drag to resize height"
          />
          <div
            className="panel-resize-handle resize-se"
            data-resize-dir="se"
            onPointerDown={(e) => handleResizePointerDown(e, "se")}
            title="Drag to resize window"
          />
        </>
      )}
    </section>
  );
};
