import { useCallback, useEffect, useMemo, useState } from "react";

export type PanelId =
  | "properties"
  | "colors"
  | "gradient"
  | "swatches"
  | "pathfinder"
  | "align"
  | "typography"
  | "layers"
  | "history";

export const PANEL_ORDER: PanelId[] = [
  "properties",
  "pathfinder",
  "align",
  "colors",
  "gradient",
  "swatches",
  "typography",
  "layers",
  "history"
];

export const PANEL_TITLES: Record<PanelId, string> = {
  properties: "Properties",
  pathfinder: "Pathfinder",
  align: "Align",
  colors: "Colors",
  gradient: "Gradient",
  swatches: "Swatches",
  typography: "Typography",
  layers: "Layers",
  history: "History"
};

export const PANEL_MIN_SIZES: Record<PanelId, { width: number; height: number }> = {
  properties: { width: 268, height: 210 },
  pathfinder: { width: 268, height: 170 },
  align: { width: 268, height: 190 },
  colors: { width: 268, height: 230 },
  gradient: { width: 268, height: 220 },
  swatches: { width: 268, height: 170 },
  typography: { width: 268, height: 210 },
  layers: { width: 268, height: 190 },
  history: { width: 268, height: 170 }
};

export const MIN_PANEL_WIDTH = 268;
export const EMBEDDED_SCRIPT_ID = "draftline-embedded-workspaces";

export interface PanelGroup {
  id: string;
  tabs: PanelId[];
  activeTab: PanelId;
  docked: boolean;
  collapsed: boolean;
  x: number;
  y: number;
  width: number;
  height: number | null;
  zIndex: number;
}

export interface WorkspaceLayout {
  groups: PanelGroup[];
}

export interface WorkspacePreset {
  id: string;
  name: string;
  layout: WorkspaceLayout;
  updatedAt: number;
}

export interface EmbeddedWorkspacePayload {
  version: 1;
  activePresetId: string | null;
  layout: WorkspaceLayout;
  presets: WorkspacePreset[];
}

export interface PanelSummary {
  id: PanelId;
  title: string;
  open: boolean;
  docked: boolean;
  collapsed: boolean;
  groupId: string | null;
  tabbed: boolean;
}

export type PanelSummaryMap = Record<PanelId, PanelSummary>;

const STORAGE_KEY = "draftline.workspace.v3";
const LEGACY_STORAGE_KEY = "draftline.panelLayout.v1";

const DEFAULT_COORDS: Record<PanelId, { x: number; y: number; collapsed: boolean; z: number }> = {
  properties: { x: 90, y: 64, collapsed: false, z: 20 },
  pathfinder: { x: 374, y: 64, collapsed: false, z: 21 },
  align: { x: 374, y: 240, collapsed: false, z: 27 },
  colors: { x: 90, y: 340, collapsed: false, z: 22 },
  gradient: { x: 658, y: 200, collapsed: true, z: 26 },
  swatches: { x: 374, y: 340, collapsed: false, z: 23 },
  typography: { x: 658, y: 64, collapsed: true, z: 24 },
  layers: { x: 658, y: 340, collapsed: false, z: 25 },
  history: { x: 658, y: 520, collapsed: false, z: 28 }
};

function isPanelId(v: unknown): v is PanelId {
  return typeof v === "string" && (PANEL_ORDER as string[]).includes(v);
}

function makeGroupId(seed: string): string {
  return `grp-${seed}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultWorkspaceLayout(): WorkspaceLayout {
  // 3 clean tabbed groups so every panel fits comfortably at 1280x800 with nothing cut off:
  // 1) Properties | Typography | Layers
  // 2) Colors | Swatches | Gradient
  // 3) Pathfinder | Align
  const groups: PanelGroup[] = [
    {
      id: "grp-properties",
      tabs: ["properties", "typography", "layers"],
      activeTab: "properties",
      docked: true,
      collapsed: false,
      x: DEFAULT_COORDS.properties.x,
      y: DEFAULT_COORDS.properties.y,
      width: PANEL_MIN_SIZES.properties.width,
      height: null,
      zIndex: 20
    },
    {
      id: "grp-colors",
      tabs: ["colors", "swatches", "gradient"],
      activeTab: "colors",
      docked: true,
      collapsed: false,
      x: DEFAULT_COORDS.colors.x,
      y: DEFAULT_COORDS.colors.y,
      width: PANEL_MIN_SIZES.colors.width,
      height: null,
      zIndex: 21
    },
    {
      id: "grp-pathfinder",
      tabs: ["pathfinder", "align", "history"],
      activeTab: "pathfinder",
      docked: true,
      collapsed: false,
      x: DEFAULT_COORDS.pathfinder.x,
      y: DEFAULT_COORDS.pathfinder.y,
      width: PANEL_MIN_SIZES.pathfinder.width,
      height: null,
      zIndex: 22
    }
  ];
  return { groups };
}

export function getGroupMinSize(group: PanelGroup): { width: number; height: number } {
  let width = MIN_PANEL_WIDTH;
  let height = 160;
  for (const tab of group.tabs) {
    const m = PANEL_MIN_SIZES[tab];
    if (m.width > width) width = m.width;
    if (m.height > height) height = m.height;
  }
  return { width, height };
}

export function sanitizeWorkspaceLayout(raw: unknown): WorkspaceLayout {
  if (!raw || typeof raw !== "object") return createDefaultWorkspaceLayout();
  const obj = raw as { groups?: unknown };
  if (!Array.isArray(obj.groups)) return createDefaultWorkspaceLayout();

  const seenTabs = new Set<PanelId>();
  const groups: PanelGroup[] = [];

  for (const g of obj.groups) {
    if (!g || typeof g !== "object") continue;
    const rec = g as Partial<PanelGroup>;
    if (!Array.isArray(rec.tabs)) continue;
    const tabs: PanelId[] = [];
    for (const t of rec.tabs) {
      if (isPanelId(t) && !seenTabs.has(t)) {
        seenTabs.add(t);
        tabs.push(t);
      }
    }
    if (tabs.length === 0) continue;
    const activeTab = isPanelId(rec.activeTab) && tabs.includes(rec.activeTab) ? rec.activeTab : tabs[0];
    const minW = Math.max(MIN_PANEL_WIDTH, ...tabs.map((t) => PANEL_MIN_SIZES[t].width));
    const minH = Math.max(160, ...tabs.map((t) => PANEL_MIN_SIZES[t].height));
    const width =
      typeof rec.width === "number" && Number.isFinite(rec.width) ? Math.max(minW, Math.round(rec.width)) : minW;
    const height =
      typeof rec.height === "number" && Number.isFinite(rec.height)
        ? Math.max(minH, Math.round(rec.height))
        : null;
    groups.push({
      id: typeof rec.id === "string" && rec.id.trim() ? rec.id : makeGroupId(tabs[0]),
      tabs,
      activeTab,
      docked: typeof rec.docked === "boolean" ? rec.docked : true,
      collapsed: typeof rec.collapsed === "boolean" ? rec.collapsed : false,
      x: typeof rec.x === "number" && Number.isFinite(rec.x) ? Math.max(8, Math.round(rec.x)) : DEFAULT_COORDS[tabs[0]].x,
      y: typeof rec.y === "number" && Number.isFinite(rec.y) ? Math.max(46, Math.round(rec.y)) : DEFAULT_COORDS[tabs[0]].y,
      width,
      height,
      zIndex: typeof rec.zIndex === "number" && Number.isFinite(rec.zIndex) ? rec.zIndex : 20 + groups.length
    });
  }

  return { groups };
}

function sanitizePresets(raw: unknown): WorkspacePreset[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkspacePreset[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Partial<WorkspacePreset>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;
    const id = typeof rec.id === "string" && rec.id.trim() && !seenIds.has(rec.id)
      ? rec.id
      : `preset-${out.length + 1}-${Date.now().toString(36)}`;
    seenIds.add(id);
    out.push({
      id,
      name: name.slice(0, 48),
      layout: sanitizeWorkspaceLayout(rec.layout),
      updatedAt: typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt) ? rec.updatedAt : Date.now()
    });
  }
  return out;
}

export function parseEmbeddedWorkspaces(doc?: Document): EmbeddedWorkspacePayload | null {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : undefined);
  if (!targetDoc) return null;
  const el = targetDoc.getElementById(EMBEDDED_SCRIPT_ID);
  if (!el || !el.textContent) return null;
  try {
    const parsed = JSON.parse(el.textContent) as Partial<EmbeddedWorkspacePayload>;
    return {
      version: 1,
      activePresetId: typeof parsed.activePresetId === "string" ? parsed.activePresetId : null,
      layout: sanitizeWorkspaceLayout(parsed.layout),
      presets: sanitizePresets(parsed.presets)
    };
  } catch {
    return null;
  }
}

export function buildEmbeddedWorkspaceHtml(payload: EmbeddedWorkspacePayload, doc?: Document): string {
  const targetDoc = doc ?? document;
  const clone = targetDoc.documentElement.cloneNode(true) as HTMLElement;

  // Clear rendered #root so React mounts fresh cleanly when the saved HTML is opened
  const rootEl = clone.querySelector("#root");
  if (rootEl) {
    rootEl.innerHTML = "";
  }

  // Remove any previous embedded workspace script tag
  const existing = clone.querySelector(`#${EMBEDDED_SCRIPT_ID}`);
  if (existing) existing.remove();

  const script = targetDoc.createElement("script");
  script.id = EMBEDDED_SCRIPT_ID;
  script.type = "application/json";
  script.textContent = JSON.stringify(payload).replace(/<\/script/gi, "<\\/script");

  const head = clone.querySelector("head");
  if (head) head.appendChild(script);
  else clone.insertBefore(script, clone.firstChild);

  return "<!DOCTYPE html>\n" + clone.outerHTML;
}

interface StoredWorkspaceState {
  layout: WorkspaceLayout;
  presets: WorkspacePreset[];
  activePresetId: string | null;
}

function loadInitialWorkspaceState(): StoredWorkspaceState {
  const embedded = parseEmbeddedWorkspaces();
  if (typeof window === "undefined") {
    return {
      layout: embedded?.layout ?? createDefaultWorkspaceLayout(),
      presets: embedded?.presets ?? [],
      activePresetId: embedded?.activePresetId ?? null
    };
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<EmbeddedWorkspacePayload>;
      const storedPresets = sanitizePresets(parsed.presets);
      // Merge any embedded presets not already present in localStorage
      const mergedPresets = [...storedPresets];
      if (embedded) {
        for (const ep of embedded.presets) {
          if (!mergedPresets.some((p) => p.id === ep.id || p.name.toLowerCase() === ep.name.toLowerCase())) {
            mergedPresets.push(ep);
          }
        }
      }
      return {
        layout: sanitizeWorkspaceLayout(parsed.layout),
        presets: mergedPresets,
        activePresetId: typeof parsed.activePresetId === "string" ? parsed.activePresetId : null
      };
    }

    // Fresh browser with embedded workspace inside HTML
    if (embedded) {
      return {
        layout: embedded.layout,
        presets: embedded.presets,
        activePresetId: embedded.activePresetId
      };
    }

    // Migrate legacy v1 flat panel layout if present
    const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<Record<PanelId, { open?: boolean; docked?: boolean; collapsed?: boolean; x?: number; y?: number; zIndex?: number }>>;
      const groups: PanelGroup[] = [];
      for (const id of PANEL_ORDER) {
        const p = legacy[id];
        if (p && p.open === false) continue;
        groups.push({
          id: `grp-${id}`,
          tabs: [id],
          activeTab: id,
          docked: typeof p?.docked === "boolean" ? p.docked : true,
          collapsed: typeof p?.collapsed === "boolean" ? p.collapsed : DEFAULT_COORDS[id].collapsed,
          x: typeof p?.x === "number" ? Math.max(8, p.x) : DEFAULT_COORDS[id].x,
          y: typeof p?.y === "number" ? Math.max(46, p.y) : DEFAULT_COORDS[id].y,
          width: PANEL_MIN_SIZES[id].width,
          height: null,
          zIndex: typeof p?.zIndex === "number" ? p.zIndex : DEFAULT_COORDS[id].z
        });
      }
      return { layout: { groups }, presets: [], activePresetId: null };
    }
  } catch {
    // Fallback to embedded or default
  }

  return {
    layout: embedded?.layout ?? createDefaultWorkspaceLayout(),
    presets: embedded?.presets ?? [],
    activePresetId: embedded?.activePresetId ?? null
  };
}

export type DockInsertPosition = "above" | "below";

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

function nextMaxZ(groups: PanelGroup[]): number {
  let maxZ = 20;
  for (const g of groups) {
    if (g.zIndex > maxZ) maxZ = g.zIndex;
  }
  return maxZ + 1;
}

export function usePanelLayout() {
  const [state, setState] = useState<StoredWorkspaceState>(loadInitialWorkspaceState);

  useEffect(() => {
    try {
      const payload: EmbeddedWorkspacePayload = {
        version: 1,
        activePresetId: state.activePresetId,
        layout: state.layout,
        presets: state.presets
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  const panels = useMemo<PanelSummaryMap>(() => {
    const map = {} as PanelSummaryMap;
    for (const id of PANEL_ORDER) {
      const group = state.layout.groups.find((g) => g.tabs.includes(id));
      map[id] = {
        id,
        title: PANEL_TITLES[id],
        open: Boolean(group),
        docked: group ? group.docked : true,
        collapsed: group ? group.collapsed : false,
        groupId: group ? group.id : null,
        tabbed: Boolean(group && group.tabs.length > 1)
      };
    }
    return map;
  }, [state.layout.groups]);

  const bringGroupToFront = useCallback((groupId: string) => {
    setState((prev) => {
      const target = prev.layout.groups.find((g) => g.id === groupId);
      if (!target) return prev;
      const topZ = nextMaxZ(prev.layout.groups) - 1;
      if (target.zIndex >= topZ) return prev;
      return {
        ...prev,
        layout: {
          groups: prev.layout.groups.map((g) => (g.id === groupId ? { ...g, zIndex: topZ + 1 } : g))
        }
      };
    });
  }, []);

  const openPanel = useCallback((id: PanelId) => {
    setState((prev) => {
      const existing = prev.layout.groups.find((g) => g.tabs.includes(id));
      const z = nextMaxZ(prev.layout.groups);
      if (existing) {
        if (existing.activeTab === id && !existing.collapsed) return prev;
        return {
          ...prev,
          layout: {
            groups: prev.layout.groups.map((g) =>
              g.id === existing.id ? { ...g, activeTab: id, collapsed: false, zIndex: g.docked ? g.zIndex : z } : g
            )
          }
        };
      }
      const newGroup: PanelGroup = {
        id: `grp-${id}`,
        tabs: [id],
        activeTab: id,
        docked: true,
        collapsed: false,
        x: DEFAULT_COORDS[id].x,
        y: DEFAULT_COORDS[id].y,
        width: PANEL_MIN_SIZES[id].width,
        height: null,
        zIndex: z
      };
      return {
        ...prev,
        layout: { groups: [...prev.layout.groups, newGroup] }
      };
    });
  }, []);

  const closePanel = useCallback((id: PanelId) => {
    setState((prev) => {
      const nextGroups: PanelGroup[] = [];
      for (const g of prev.layout.groups) {
        if (!g.tabs.includes(id)) {
          nextGroups.push(g);
          continue;
        }
        const remaining = g.tabs.filter((t) => t !== id);
        if (remaining.length > 0) {
          nextGroups.push({
            ...g,
            tabs: remaining,
            activeTab: g.activeTab === id ? remaining[0] : g.activeTab
          });
        }
      }
      return { ...prev, layout: { groups: nextGroups } };
    });
  }, []);

  const closeGroup = useCallback((groupId: string) => {
    setState((prev) => ({
      ...prev,
      layout: { groups: prev.layout.groups.filter((g) => g.id !== groupId) }
    }));
  }, []);

  const toggleOpen = useCallback((id: PanelId) => {
    setState((prev) => {
      const existing = prev.layout.groups.find((g) => g.tabs.includes(id));
      if (existing) {
        const nextGroups: PanelGroup[] = [];
        for (const g of prev.layout.groups) {
          if (g.id !== existing.id) {
            nextGroups.push(g);
          } else {
            const rem = g.tabs.filter((t) => t !== id);
            if (rem.length > 0) {
              nextGroups.push({ ...g, tabs: rem, activeTab: g.activeTab === id ? rem[0] : g.activeTab });
            }
          }
        }
        return { ...prev, layout: { groups: nextGroups } };
      }
      const z = nextMaxZ(prev.layout.groups);
      return {
        ...prev,
        layout: {
          groups: [
            ...prev.layout.groups,
            {
              id: `grp-${id}`,
              tabs: [id],
              activeTab: id,
              docked: true,
              collapsed: false,
              x: DEFAULT_COORDS[id].x,
              y: DEFAULT_COORDS[id].y,
              width: PANEL_MIN_SIZES[id].width,
              height: null,
              zIndex: z
            }
          ]
        }
      };
    });
  }, []);

  const setActiveTab = useCallback((groupId: string, tabId: PanelId) => {
    setState((prev) => ({
      ...prev,
      layout: {
        groups: prev.layout.groups.map((g) =>
          g.id === groupId && g.tabs.includes(tabId) ? { ...g, activeTab: tabId, collapsed: false } : g
        )
      }
    }));
  }, []);

  const toggleCollapsed = useCallback((groupId: string) => {
    setState((prev) => ({
      ...prev,
      layout: {
        groups: prev.layout.groups.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g))
      }
    }));
  }, []);

  const toggleDocked = useCallback((groupId: string) => {
    setState((prev) => {
      const z = nextMaxZ(prev.layout.groups);
      return {
        ...prev,
        layout: {
          groups: prev.layout.groups.map((g) =>
            g.id === groupId ? { ...g, docked: !g.docked, zIndex: g.docked ? z : g.zIndex } : g
          )
        }
      };
    });
  }, []);

  const moveGroup = useCallback((groupId: string, x: number, y: number, docked: boolean) => {
    setState((prev) => {
      const z = nextMaxZ(prev.layout.groups);
      return {
        ...prev,
        layout: {
          groups: prev.layout.groups.map((g) =>
            g.id === groupId
              ? {
                  ...g,
                  x: Math.max(8, Math.round(x)),
                  y: Math.max(46, Math.round(y)),
                  docked,
                  zIndex: docked ? g.zIndex : z
                }
              : g
          )
        }
      };
    });
  }, []);

  const resizeGroup = useCallback((groupId: string, width: number, height: number | null) => {
    setState((prev) => ({
      ...prev,
      layout: {
        groups: prev.layout.groups.map((g) => {
          if (g.id !== groupId) return g;
          const min = getGroupMinSize(g);
          return {
            ...g,
            width: Math.max(min.width, Math.round(width)),
            height: height === null ? null : Math.max(min.height, Math.round(height))
          };
        })
      }
    }));
  }, []);

  const reorderDockedGroup = useCallback(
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

  const mergeIntoGroup = useCallback((sourceGroupId: string, targetGroupId: string, singleTab?: PanelId) => {
    if (sourceGroupId === targetGroupId) return;
    setState((prev) => {
      const src = prev.layout.groups.find((g) => g.id === sourceGroupId);
      const dst = prev.layout.groups.find((g) => g.id === targetGroupId);
      if (!src || !dst) return prev;

      const movingTabs: PanelId[] = singleTab && src.tabs.includes(singleTab) ? [singleTab] : [...src.tabs];
      const remainingSrcTabs = src.tabs.filter((t) => !movingTabs.includes(t));
      const mergedTabs = [...dst.tabs, ...movingTabs.filter((t) => !dst.tabs.includes(t))];
      const nextActive = singleTab ?? src.activeTab;
      const z = nextMaxZ(prev.layout.groups);

      const nextGroups: PanelGroup[] = [];
      for (const g of prev.layout.groups) {
        if (g.id === sourceGroupId) {
          if (remainingSrcTabs.length > 0) {
            nextGroups.push({
              ...g,
              tabs: remainingSrcTabs,
              activeTab: remainingSrcTabs.includes(g.activeTab) ? g.activeTab : remainingSrcTabs[0]
            });
          }
        } else if (g.id === targetGroupId) {
          const minW = Math.max(MIN_PANEL_WIDTH, ...mergedTabs.map((t) => PANEL_MIN_SIZES[t].width));
          nextGroups.push({
            ...g,
            tabs: mergedTabs,
            activeTab: mergedTabs.includes(nextActive) ? nextActive : mergedTabs[0],
            collapsed: false,
            width: Math.max(minW, g.width),
            zIndex: g.docked ? g.zIndex : z
          });
        } else {
          nextGroups.push(g);
        }
      }

      return { ...prev, layout: { groups: nextGroups } };
    });
  }, []);

  const tearOutTab = useCallback((sourceGroupId: string, tabId: PanelId, x: number, y: number, docked: boolean) => {
    setState((prev) => {
      const src = prev.layout.groups.find((g) => g.id === sourceGroupId);
      if (!src || !src.tabs.includes(tabId) || src.tabs.length <= 1) return prev;

      const remaining = src.tabs.filter((t) => t !== tabId);
      const z = nextMaxZ(prev.layout.groups);
      const tornGroup: PanelGroup = {
        id: makeGroupId(tabId),
        tabs: [tabId],
        activeTab: tabId,
        docked,
        collapsed: false,
        x: Math.max(8, Math.round(x)),
        y: Math.max(46, Math.round(y)),
        width: PANEL_MIN_SIZES[tabId].width,
        height: null,
        zIndex: z
      };

      const nextGroups = prev.layout.groups.map((g) =>
        g.id === sourceGroupId
          ? {
              ...g,
              tabs: remaining,
              activeTab: remaining.includes(g.activeTab) ? g.activeTab : remaining[0]
            }
          : g
      );
      nextGroups.push(tornGroup);
      return { ...prev, layout: { groups: nextGroups } };
    });
  }, []);

  const resetLayout = useCallback(() => {
    setState((prev) => ({
      ...prev,
      activePresetId: null,
      layout: createDefaultWorkspaceLayout()
    }));
  }, []);

  const savePreset = useCallback((rawName: string): WorkspacePreset | null => {
    const name = rawName.trim().slice(0, 48);
    if (!name) return null;
    let saved: WorkspacePreset | null = null;
    setState((prev) => {
      const existing = prev.presets.find((p) => p.name.toLowerCase() === name.toLowerCase());
      const layoutClone = sanitizeWorkspaceLayout(JSON.parse(JSON.stringify(prev.layout)));
      if (existing) {
        const updated: WorkspacePreset = { ...existing, name, layout: layoutClone, updatedAt: Date.now() };
        saved = updated;
        return {
          ...prev,
          activePresetId: updated.id,
          presets: prev.presets.map((p) => (p.id === existing.id ? updated : p))
        };
      }
      const created: WorkspacePreset = {
        id: `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        layout: layoutClone,
        updatedAt: Date.now()
      };
      saved = created;
      return {
        ...prev,
        activePresetId: created.id,
        presets: [...prev.presets, created]
      };
    });
    return saved;
  }, []);

  const loadPreset = useCallback((presetId: string) => {
    setState((prev) => {
      const found = prev.presets.find((p) => p.id === presetId);
      if (!found) return prev;
      return {
        ...prev,
        activePresetId: found.id,
        layout: sanitizeWorkspaceLayout(JSON.parse(JSON.stringify(found.layout)))
      };
    });
  }, []);

  const deletePreset = useCallback((presetId: string) => {
    setState((prev) => ({
      ...prev,
      activePresetId: prev.activePresetId === presetId ? null : prev.activePresetId,
      presets: prev.presets.filter((p) => p.id !== presetId)
    }));
  }, []);

  const getEmbeddedPayload = useCallback((): EmbeddedWorkspacePayload => ({
    version: 1,
    activePresetId: state.activePresetId,
    layout: state.layout,
    presets: state.presets
  }), [state]);

  const exportPresetsJson = useCallback((): string => {
    return JSON.stringify(getEmbeddedPayload(), null, 2);
  }, [getEmbeddedPayload]);

  const importPresetsJson = useCallback((rawJson: string): { imported: number; error?: string } => {
    try {
      const parsed = JSON.parse(rawJson) as Partial<EmbeddedWorkspacePayload>;
      const incoming = sanitizePresets(parsed.presets);
      const hasLayout = Boolean(parsed.layout && Array.isArray((parsed.layout as WorkspaceLayout).groups));
      if (incoming.length === 0 && !hasLayout) {
        return { imported: 0, error: "No valid presets or workspace layout found in JSON." };
      }
      setState((prev) => {
        const nextPresets = [...prev.presets];
        for (const inc of incoming) {
          const idx = nextPresets.findIndex((p) => p.name.toLowerCase() === inc.name.toLowerCase());
          if (idx >= 0) nextPresets[idx] = inc;
          else nextPresets.push(inc);
        }
        return {
          layout: hasLayout ? sanitizeWorkspaceLayout(parsed.layout) : prev.layout,
          presets: nextPresets,
          activePresetId: typeof parsed.activePresetId === "string" ? parsed.activePresetId : prev.activePresetId
        };
      });
      return { imported: incoming.length };
    } catch {
      return { imported: 0, error: "Invalid JSON file." };
    }
  }, []);

  return {
    groups: state.layout.groups,
    panels,
    presets: state.presets,
    activePresetId: state.activePresetId,
    bringGroupToFront,
    toggleOpen,
    openPanel,
    closePanel,
    closeGroup,
    setActiveTab,
    toggleCollapsed,
    toggleDocked,
    moveGroup,
    resizeGroup,
    mergeIntoGroup,
    reorderDockedGroup,
    insertTornTabIntoDock,
    tearOutTab,
    resetLayout,
    savePreset,
    loadPreset,
    deletePreset,
    exportPresetsJson,
    importPresetsJson,
    getEmbeddedPayload
  };
}

export type PanelLayoutController = ReturnType<typeof usePanelLayout>;
