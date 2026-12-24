p='src/components/DockablePanel.tsx'
s=open(p).read()

# imports
s=s.replace('''  type PanelGroup,
  type PanelId
} from "../state/panelLayout";''','''  type DockInsertPosition,
  type PanelGroup,
  type PanelId
} from "../state/panelLayout";''',1)

s=s.replace('''  onTearOutTab: (sourceGroupId: string, tabId: PanelId, x: number, y: number, docked: boolean) => void;
''','''  onTearOutTab: (sourceGroupId: string, tabId: PanelId, x: number, y: number, docked: boolean) => void;
  onReorderDockedGroup: (sourceGroupId: string, targetGroupId: string, position: DockInsertPosition) => void;
  onInsertTornTabIntoDock: (
    sourceGroupId: string,
    tabId: PanelId,
    targetGroupId: string,
    position: DockInsertPosition
  ) => void;
''',1)
s=s.replace('''  onTearOutTab,
  onFocusGroup,''','''  onTearOutTab,
  onReorderDockedGroup,
  onInsertTornTabIntoDock,
  onFocusGroup,''',1)

anchor="export const DockablePanel: React.FC<DockablePanelProps> = ({"
helpers = r'''interface DockReorderHit {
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

'''
s=s.replace(anchor, helpers+anchor,1)

# ---------- header drag ----------
old='''    let placeholder: HTMLDivElement | null = null;
    let highlightedTarget: HTMLElement | null = null;

    const clearHighlight = () => {
      if (highlightedTarget) {
        highlightedTarget.classList.remove("panel-drop-target");
        highlightedTarget = null;
      }
    };
'''
assert s.count(old)==1, "hdr decl"
s=s.replace(old,'''    let placeholder: HTMLDivElement | null = null;
    let highlightedTarget: HTMLElement | null = null;
    let dropLine: HTMLDivElement | null = null;
    let reorderHit: DockReorderHit | null = null;

    const clearHighlight = () => {
      if (highlightedTarget) {
        highlightedTarget.classList.remove("panel-drop-target");
        highlightedTarget = null;
      }
      dropLine = showDockDropLine(null, dropLine);
      reorderHit = null;
    };
''',1)

old='''      // Temporarily disable pointer events on dragged panel to hit-test drop target headers beneath
      el.style.pointerEvents = "none";
      const hit = findDropTargetGroupId(ev.clientX, ev.clientY, group.id);
      el.style.pointerEvents = "";

      if (hit?.el !== highlightedTarget) {
        clearHighlight();
        if (hit) {
          highlightedTarget = hit.el;
          highlightedTarget.classList.add("panel-drop-target");
        }
      }
    };
'''
assert s.count(old)==1, "hdr move"
s=s.replace(old,'''      // Temporarily disable pointer events on dragged panel to hit-test drop targets beneath
      el.style.pointerEvents = "none";
      const reorder = findDockReorderTarget(ev.clientX, ev.clientY, group.id);
      const hit = reorder ? null : findDropTargetGroupId(ev.clientX, ev.clientY, group.id);
      el.style.pointerEvents = "";

      reorderHit = reorder;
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
''',1)

old='''      let targetId: string | null = null;
      if (moved) {
        el.style.pointerEvents = "none";
        targetId = findDropTargetGroupId(ev.clientX, ev.clientY, group.id)?.id ?? null;
        el.style.pointerEvents = "";
      }
'''
assert s.count(old)==1, "hdr up"
s=s.replace(old,'''      let targetId: string | null = null;
      let dropReorder: DockReorderHit | null = null;
      if (moved) {
        el.style.pointerEvents = "none";
        dropReorder = findDockReorderTarget(ev.clientX, ev.clientY, group.id);
        targetId = dropReorder ? null : findDropTargetGroupId(ev.clientX, ev.clientY, group.id)?.id ?? null;
        el.style.pointerEvents = "";
      }
      const inRightDock = isInsideRightDock(ev.clientX, ev.clientY);
''',1)

old='''      if (targetId) {
        onMergeIntoGroup(group.id, targetId);
        return;
      }

      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const dropX = Math.max(8, Math.min(window.innerWidth - 270, origLeft + dx));
      const dropY = Math.max(46, Math.min(window.innerHeight - 60, origTop + dy));

      if (group.docked) {
        if (Math.abs(dx) > 28) {
          onMoveGroup(group.id, dropX, dropY, false);
        }
      } else {'''
assert s.count(old)==1, "hdr drop"
s=s.replace(old,'''      if (dropReorder) {
        onReorderDockedGroup(group.id, dropReorder.targetGroupId, dropReorder.position);
        return;
      }

      if (targetId) {
        onMergeIntoGroup(group.id, targetId);
        return;
      }

      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const dropX = Math.max(8, Math.min(window.innerWidth - 270, origLeft + dx));
      const dropY = Math.max(46, Math.min(window.innerHeight - 60, origTop + dy));

      if (group.docked) {
        // Only undock when dragged horizontally out of the right rail; vertical drags inside
        // the dock (reordering) never float the panel.
        if (Math.abs(dx) > 28 && !inRightDock) {
          onMoveGroup(group.id, dropX, dropY, false);
        }
      } else {''',1)

# ---------- tab drag ----------
old='''    let ghost: HTMLDivElement | null = null;
    let highlightedTarget: HTMLElement | null = null;

    const clearHighlight = () => {
      if (highlightedTarget) {
        highlightedTarget.classList.remove("panel-drop-target");
        highlightedTarget = null;
      }
    };
'''
assert s.count(old)==1, "tab decl"
s=s.replace(old,'''    let ghost: HTMLDivElement | null = null;
    let highlightedTarget: HTMLElement | null = null;
    let dropLine: HTMLDivElement | null = null;

    const clearHighlight = () => {
      if (highlightedTarget) {
        highlightedTarget.classList.remove("panel-drop-target");
        highlightedTarget = null;
      }
      dropLine = showDockDropLine(null, dropLine);
    };
''',1)

old='''      const hit = findDropTargetGroupId(ev.clientX, ev.clientY, group.id);
      if (hit?.el !== highlightedTarget) {
        clearHighlight();
        if (hit) {
          highlightedTarget = hit.el;
          highlightedTarget.classList.add("panel-drop-target");
        }
      }
    };
'''
assert s.count(old)==1, "tab move"
s=s.replace(old,'''      // For tab drags the source group's own top/bottom edges are valid reorder slots
      // (the torn-out tab becomes its own docked group next to it).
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
''',1)

old='''      const hit = findDropTargetGroupId(ev.clientX, ev.clientY, group.id);
      if (hit) {
        onMergeIntoGroup(group.id, hit.id, tabId);
        return;
      }

      const dropX = Math.max(8, Math.min(window.innerWidth - 270, ev.clientX - 40));
      const dropY = Math.max(46, Math.min(window.innerHeight - 60, ev.clientY - 16));
      const nearRightRail = ev.clientX >= window.innerWidth - 260 && !group.docked;'''
assert s.count(old)==1, "tab up"
s=s.replace(old,'''      const reorder = findDockReorderTarget(ev.clientX, ev.clientY, "");
      if (reorder) {
        onInsertTornTabIntoDock(group.id, tabId, reorder.targetGroupId, reorder.position);
        return;
      }
      const hit = findDropTargetGroupId(ev.clientX, ev.clientY, group.id);
      if (hit) {
        onMergeIntoGroup(group.id, hit.id, tabId);
        return;
      }

      const dropX = Math.max(8, Math.min(window.innerWidth - 270, ev.clientX - 40));
      const dropY = Math.max(46, Math.min(window.innerHeight - 60, ev.clientY - 16));
      const nearRightRail = isInsideRightDock(ev.clientX, ev.clientY) || (ev.clientX >= window.innerWidth - 260 && !group.docked);''',1)

s=s.replace('title="Drag header to float, dock, or merge into tabs"','title="Drag header to float, dock, reorder in the dock, or merge into tabs"',1)
s=s.replace('      data-group-id={group.id}\n','      data-group-id={group.id}\n      data-docked-group-id={group.docked ? group.id : undefined}\n',1)
open(p,'w').write(s)

p='src/components/Inspector.tsx'
s=open(p).read()
old="        onTearOutTab={panelLayout.tearOutTab}\n"
assert s.count(old)==1
s=s.replace(old, old+"        onReorderDockedGroup={panelLayout.reorderDockedGroup}\n        onInsertTornTabIntoDock={panelLayout.insertTornTabIntoDock}\n")
open(p,'w').write(s)

p='src/styles/app.css'
s=open(p).read()
s += '''
/* Right-dock vertical drag-to-reorder drop indicator */
.panel-dock-drop-line {
  position: fixed;
  height: 3px;
  border-radius: 2px;
  background: var(--bio-cyan, #2ef2d6);
  box-shadow: 0 0 6px rgba(46, 242, 214, 0.8);
  pointer-events: none;
  z-index: 2000;
}
.panel-dock-drop-line::before {
  content: "";
  position: absolute;
  left: -3px;
  top: -3px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--bio-cyan, #2ef2d6);
}
'''
open(p,'w').write(s)
print("ok")
