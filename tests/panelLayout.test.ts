import { describe, expect, it } from "vitest";
import {
  createDefaultWorkspaceLayout,
  getGroupMinSize,
  MIN_PANEL_WIDTH,
  PANEL_MIN_SIZES,
  PANEL_ORDER,
  sanitizeWorkspaceLayout
} from "../src/state/panelLayout";

describe("Workspace Panel Layout, Tabbed Groups & Minimum Sizes", () => {
  it("creates 3 clean default tabbed groups covering all 8 panels", () => {
    const def = createDefaultWorkspaceLayout();
    expect(def.groups.length).toBe(3);
    expect(def.groups[0].tabs).toEqual(["properties", "typography", "layers"]);
    expect(def.groups[0].activeTab).toBe("properties");
    expect(def.groups[1].tabs).toEqual(["colors", "swatches", "gradient"]);
    expect(def.groups[1].activeTab).toBe("colors");
    expect(def.groups[2].tabs).toEqual(["pathfinder", "align", "history"]);
    expect(def.groups[2].activeTab).toBe("pathfinder");
    for (const id of PANEL_ORDER) {
      const g = def.groups.find((gr) => gr.tabs.includes(id));
      expect(g).toBeDefined();
      expect(g?.docked).toBe(true);
      expect(g?.width).toBeGreaterThanOrEqual(MIN_PANEL_WIDTH);
    }
  });

  it("sanitizes tabbed groups, deduplicates tabs, and enforces default minimum width/height", () => {
    const sanitized = sanitizeWorkspaceLayout({
      groups: [
        {
          id: "g1",
          tabs: ["properties", "pathfinder", "properties"],
          activeTab: "pathfinder",
          docked: false,
          collapsed: false,
          x: 120,
          y: 80,
          width: 100, // below minimum -> clamped up
          height: 50, // below minimum -> clamped up
          zIndex: 30
        },
        {
          id: "g2",
          tabs: ["pathfinder", "layers"], // duplicate pathfinder removed
          activeTab: "pathfinder", // invalid after dedup -> falls back to layers
          docked: true,
          collapsed: false,
          x: 400,
          y: 80,
          width: 340,
          height: null,
          zIndex: 31
        }
      ]
    });

    expect(sanitized.groups.length).toBe(2);
    expect(sanitized.groups[0].tabs).toEqual(["properties", "pathfinder"]);
    expect(sanitized.groups[0].activeTab).toBe("pathfinder");
    expect(sanitized.groups[0].width).toBe(MIN_PANEL_WIDTH);
    expect(sanitized.groups[0].height).toBe(Math.max(PANEL_MIN_SIZES.properties.height, PANEL_MIN_SIZES.pathfinder.height));

    expect(sanitized.groups[1].tabs).toEqual(["layers"]);
    expect(sanitized.groups[1].activeTab).toBe("layers");
    expect(sanitized.groups[1].width).toBe(340);
    expect(sanitized.groups[1].height).toBeNull();
  });

  it("computes group minimum size as the max across its tabs", () => {
    const min = getGroupMinSize({
      id: "g",
      tabs: ["swatches", "colors"],
      activeTab: "colors",
      docked: false,
      collapsed: false,
      x: 50,
      y: 60,
      width: 300,
      height: null,
      zIndex: 25
    });
    expect(min.width).toBe(MIN_PANEL_WIDTH);
    expect(min.height).toBe(PANEL_MIN_SIZES.colors.height);
  });
});
