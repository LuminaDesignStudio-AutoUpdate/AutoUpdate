import { describe, expect, it } from "vitest";
import {
  createDefaultWorkspaceLayout,
  insertGroupInDock,
  insertTornTabInDock,
  sanitizeWorkspaceLayout,
  type PanelGroup
} from "../src/state/panelLayout";

const ids = (groups: PanelGroup[]) => groups.filter((g) => g.docked).map((g) => g.id);

describe("DS-25 right-dock drag-to-reorder", () => {
  it("moves a docked group above another docked group", () => {
    const def = createDefaultWorkspaceLayout();
    expect(ids(def.groups)).toEqual(["grp-properties", "grp-colors", "grp-pathfinder"]);
    const next = insertGroupInDock(def.groups, "grp-pathfinder", "grp-properties", "above");
    expect(ids(next)).toEqual(["grp-pathfinder", "grp-properties", "grp-colors"]);
  });

  it("moves a docked group below another docked group", () => {
    const def = createDefaultWorkspaceLayout();
    const next = insertGroupInDock(def.groups, "grp-properties", "grp-pathfinder", "below");
    expect(ids(next)).toEqual(["grp-colors", "grp-pathfinder", "grp-properties"]);
    // Tabs inside the moved group are preserved
    expect(next.find((g) => g.id === "grp-properties")?.tabs).toEqual(["properties", "typography", "layers"]);
  });

  it("docks a floating group at the chosen dock position", () => {
    const def = createDefaultWorkspaceLayout();
    const floating = def.groups.map((g) => (g.id === "grp-colors" ? { ...g, docked: false } : g));
    const next = insertGroupInDock(floating, "grp-colors", "grp-pathfinder", "above");
    expect(ids(next)).toEqual(["grp-properties", "grp-colors", "grp-pathfinder"]);
    expect(next.find((g) => g.id === "grp-colors")?.docked).toBe(true);
  });

  it("is a no-op for itself, unknown targets, or floating targets", () => {
    const def = createDefaultWorkspaceLayout();
    expect(insertGroupInDock(def.groups, "grp-colors", "grp-colors", "above")).toBe(def.groups);
    expect(insertGroupInDock(def.groups, "grp-colors", "missing", "above")).toBe(def.groups);
    const floatingTarget = def.groups.map((g) => (g.id === "grp-colors" ? { ...g, docked: false } : g));
    expect(insertGroupInDock(floatingTarget, "grp-properties", "grp-colors", "below")).toBe(floatingTarget);
  });

  it("tears a tab out into its own docked group at the drop position", () => {
    const def = createDefaultWorkspaceLayout();
    const next = insertTornTabInDock(def.groups, "grp-properties", "layers", "grp-pathfinder", "below", "grp-layers-new");
    expect(ids(next)).toEqual(["grp-properties", "grp-colors", "grp-pathfinder", "grp-layers-new"]);
    expect(next.find((g) => g.id === "grp-properties")?.tabs).toEqual(["properties", "typography"]);
    const torn = next.find((g) => g.id === "grp-layers-new");
    expect(torn?.tabs).toEqual(["layers"]);
    expect(torn?.docked).toBe(true);
  });

  it("keeps dock order through layout save/sanitize (localStorage round-trip)", () => {
    const def = createDefaultWorkspaceLayout();
    const next = insertGroupInDock(def.groups, "grp-colors", "grp-properties", "above");
    const restored = sanitizeWorkspaceLayout(JSON.parse(JSON.stringify({ groups: next })));
    expect(ids(restored.groups)).toEqual(["grp-colors", "grp-properties", "grp-pathfinder"]);
  });
});
