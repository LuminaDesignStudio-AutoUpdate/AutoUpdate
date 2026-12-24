p='src/state/panelLayout.ts'
s=open(p).read()
anchor="function nextMaxZ(groups: PanelGroup[]): number {"
assert anchor in s
fn = r'''export type DockInsertPosition = "above" | "below";

/**
 * Insert a group (docked or floating) into the right dock above/below a target docked group.
 * Returns a new groups array; the inserted group becomes docked. No-op if target isn't docked.
 */
export function insertGroupInDock(
  groups: PanelGroup[],
  sourceGroupId: string,
  targetGroupId: string,
  position: DockInsertPosition
): PanelGroup[] {
  const src = groups.find((g) => g.id === sourceGroupId);
  const dst = groups.find((g) => g.id === targetGroupId);
  if (!src || !dst || !dst.docked) return groups;
  if (src.id === dst.id) return groups;
  const moved: PanelGroup = src.docked ? src : { ...src, docked: true };
  const rest = groups.filter((g) => g.id !== sourceGroupId);
  let idx = rest.findIndex((g) => g.id === targetGroupId);
  if (idx === -1) return groups;
  if (position === "below") idx += 1;
  const next = [...rest.slice(0, idx), moved, ...rest.slice(idx)];
  if (next.length === groups.length && next.every((g, i) => g === groups[i])) return groups;
  return next;
}

/**
 * Tear a single tab out of its group and insert it as its own docked group above/below
 * a target docked group in the right dock.
 */
export function insertTornTabInDock(
  groups: PanelGroup[],
  sourceGroupId: string,
  tabId: PanelId,
  targetGroupId: string,
  position: DockInsertPosition,
  newGroupId = makeGroupId(tabId)
): PanelGroup[] {
  const src = groups.find((g) => g.id === sourceGroupId);
  const dst = groups.find((g) => g.id === targetGroupId);
  if (!src || !dst || !dst.docked || !src.tabs.includes(tabId)) return groups;
  const torn: PanelGroup = {
    id: newGroupId,
    tabs: [tabId],
    activeTab: tabId,
    docked: true,
    collapsed: false,
    x: src.x,
    y: src.y,
    width: Math.max(MIN_PANEL_WIDTH, PANEL_MIN_SIZES[tabId].width),
    height: null,
    zIndex: nextMaxZ(groups)
  };
  let base: PanelGroup[];
  if (src.tabs.length <= 1) {
    // Single-tab source: move the whole group instead of leaving an empty group.
    base = groups.filter((g) => g.id !== sourceGroupId);
    torn.id = src.id;
    torn.zIndex = src.zIndex;
  } else {
    const remaining = src.tabs.filter((t) => t !== tabId);
    base = groups.map((g) =>
      g.id === sourceGroupId
        ? { ...g, tabs: remaining, activeTab: remaining.includes(g.activeTab) ? g.activeTab : remaining[0] }
        : g
    );
  }
  let idx = base.findIndex((g) => g.id === targetGroupId);
  if (idx === -1) return groups;
  if (position === "below") idx += 1;
  return [...base.slice(0, idx), torn, ...base.slice(idx)];
}

'''
s=s.replace(anchor, fn+anchor,1)

anchor2="  const mergeIntoGroup = useCallback("
assert anchor2 in s
hooks='''  const reorderDockedGroup = useCallback(
    (sourceGroupId: string, targetGroupId: string, position: DockInsertPosition) => {
      setState((prev) => {
        const next = insertGroupInDock(prev.layout.groups, sourceGroupId, targetGroupId, position);
        return next === prev.layout.groups ? prev : { ...prev, layout: { groups: next } };
      });
    },
    []
  );

  const insertTornTabIntoDock = useCallback(
    (sourceGroupId: string, tabId: PanelId, targetGroupId: string, position: DockInsertPosition) => {
      setState((prev) => {
        const next = insertTornTabInDock(prev.layout.groups, sourceGroupId, tabId, targetGroupId, position);
        return next === prev.layout.groups ? prev : { ...prev, layout: { groups: next } };
      });
    },
    []
  );

'''
s=s.replace(anchor2, hooks+anchor2,1)
# export in returned object
import re
c=s.count("    mergeIntoGroup,\n")
print("merge exports",c)
s=s.replace("    mergeIntoGroup,\n","    mergeIntoGroup,\n    reorderDockedGroup,\n    insertTornTabIntoDock,\n")
open(p,'w').write(s)
print("ok")
