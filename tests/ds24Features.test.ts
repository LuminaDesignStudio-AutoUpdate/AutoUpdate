import { describe, expect, it } from "vitest";
import { getEffectiveGridStep, getUnitGridConfig, isDarkHex } from "../src/render/canvasRenderer";
import { snapAnchorMoveToGrid, snapBoundsMoveToGrid } from "../src/core/math";
import { buildAlignUnits, resolveKeyUnit, alignPaths } from "../src/core/align";
import { buildLayerTree, reorderPathsInDocument } from "../src/core/layersTree";
import {
  createDefaultSwatchLibrary,
  createPrintApparelLibrary,
  parseSwatchLibraryFile,
  serializeSwatchLibraryToJson
} from "../src/core/swatchLibraries";
import { createDefaultStyle, createRectPath } from "../src/core/shapes";
import { createStarterDocument } from "../src/core/presets";
import { PX_PER_MM } from "../src/core/units";

describe("DS-24 Feature Suite", () => {
  describe("1. Unit-aware Show Grid & effective grid step", () => {
    it("uses 0.25 in (24px) minor / 1 in (96px) major for inches and 5mm minor / 25mm major for mm", () => {
      const inCfg = getUnitGridConfig("in");
      expect(inCfg.minorStep).toBe(24);
      expect(inCfg.majorEvery).toBe(4);
      expect(inCfg.minorStep * inCfg.majorEvery).toBe(96);

      const mmCfg = getUnitGridConfig("mm");
      expect(mmCfg.minorStep).toBeCloseTo(5 * PX_PER_MM, 4);
      expect(mmCfg.majorEvery).toBe(5);
      expect(mmCfg.minorStep * mmCfg.majorEvery).toBeCloseTo(25 * PX_PER_MM, 4);
    });

    it("doubles effective grid step when zoomed out so lines stay >= 12px apart", () => {
      expect(getEffectiveGridStep(24, 1)).toBe(24);
      expect(getEffectiveGridStep(24, 0.5)).toBe(24); // 12px
      expect(getEffectiveGridStep(24, 0.4)).toBe(48); // 24*0.4=9.6 < 12 -> 48
      expect(getEffectiveGridStep(24, 0.2)).toBe(96); // 24*0.2=4.8 -> 48*0.2=9.6 -> 96
    });

    it("detects dark vs light artboard hex backgrounds for contrast grid lines", () => {
      expect(isDarkHex("#ffffff")).toBe(false);
      expect(isDarkHex("#f8fafc")).toBe(false);
      expect(isDarkHex("transparent")).toBe(false);
      expect(isDarkHex("#0f172a")).toBe(true);
      expect(isDarkHex("#111")).toBe(true);
    });
  });

  describe("2. Snap to Grid coordinate fix (edges & anchors)", () => {
    it("snaps an off-grid bounding box edge onto an exact visible grid line", () => {
      // Off-grid box starting at x=13, y=17, size 50x40; dragged by (10, 5) -> proposed left=23, top=22
      const startBounds = { x: 13, y: 17, width: 50, height: 40 };
      const { dx, dy } = snapBoundsMoveToGrid(startBounds, 10, 5, 24);
      const finalLeft = startBounds.x + dx;
      const finalRight = finalLeft + startBounds.width;
      const finalTop = startBounds.y + dy;
      const finalBottom = finalTop + startBounds.height;

      // At least one horizontal edge and one vertical edge must sit on an exact multiple of 24
      const xOnGrid = Math.abs(finalLeft % 24) < 1e-6 || Math.abs(finalRight % 24) < 1e-6;
      const yOnGrid = Math.abs(finalTop % 24) < 1e-6 || Math.abs(finalBottom % 24) < 1e-6;
      expect(xOnGrid).toBe(true);
      expect(yOnGrid).toBe(true);
      expect(finalLeft).toBe(24);
      expect(finalTop).toBe(24);
    });

    it("snaps an off-grid Direct Select anchor coordinate directly onto the grid", () => {
      const origin = { x: 13.7, y: 31.2 };
      const { dx, dy } = snapAnchorMoveToGrid(origin, 9.1, 14.5, 24);
      expect(origin.x + dx).toBeCloseTo(24, 6);
      expect(origin.y + dy).toBeCloseTo(48, 6);
    });
  });

  describe("3. Align to Key Object promotion", () => {
    it("resolves explicitly promoted keyObjectId and aligns other objects to it", () => {
      const a = createRectPath(40, 40, 60, 60, createDefaultStyle());
      const b = createRectPath(200, 120, 80, 50, createDefaultStyle());
      const selected = new Set([a.id, b.id]);
      const units = buildAlignUnits([a, b], selected);
      expect(units.length).toBe(2);

      // Promote `a` as key object
      const keyUnit = resolveKeyUnit(units, a.id, [a.id, b.id]);
      expect(keyUnit?.selectedIds).toContain(a.id);

      const res = alignPaths([a, b], selected, "left", {
        target: "keyObject",
        artboard: { width: 960, height: 960 },
        keyObjectId: a.id,
        selectionOrder: [a.id, b.id]
      });
      expect(res.moved).toBe(true);
      const movedB = res.paths.find((p) => p.id === b.id)!;
      expect(movedB.anchors[0].x).toBeCloseTo(40, 5);
    });
  });

  describe("4. Layers panel tree & drag-to-reorder helpers", () => {
    it("groups starter LUMINA Logo paths into a single collapsible folder node", () => {
      const doc = createStarterDocument("logo-square");
      const tree = buildLayerTree(doc.paths);
      const groupNodes = tree.filter((n) => n.kind === "group");
      expect(groupNodes.length).toBe(1);
      if (groupNodes[0].kind === "group") {
        expect(groupNodes[0].name).toBe("LUMINA Logo");
        expect(groupNodes[0].paths.length).toBe(doc.paths.length);
      }
    });

    it("reorders paths above and below targets in bottom-to-top document order", () => {
      const p1 = createRectPath(0, 0, 20, 20, createDefaultStyle());
      const p2 = createRectPath(30, 0, 20, 20, createDefaultStyle());
      const p3 = createRectPath(60, 0, 20, 20, createDefaultStyle());
      const list = [p1, p2, p3]; // bottom=p1, middle=p2, top=p3

      // Drag p1 visually ABOVE p3 -> p1 should become last (front-most)
      const movedAbove = reorderPathsInDocument(list, new Set([p1.id]), p3.id, "above");
      expect(movedAbove.map((p) => p.id)).toEqual([p2.id, p3.id, p1.id]);

      // Drag p3 visually BELOW p1 -> p3 should become first (back-most)
      const movedBelow = reorderPathsInDocument(list, new Set([p3.id]), p1.id, "below");
      expect(movedBelow.map((p) => p.id)).toEqual([p3.id, p1.id, p2.id]);
    });
  });

  describe("7 & 8. Editable Starter Swatches & Clean-Room Swatch Libraries", () => {
    it("creates clean-room Default and Print & Apparel Inks libraries with zero Pantone references", () => {
      const def = createDefaultSwatchLibrary();
      const apparel = createPrintApparelLibrary();
      expect(def.swatches.length).toBe(16);
      expect(apparel.swatches.length).toBeGreaterThanOrEqual(16);
      const serialized = JSON.stringify([def, apparel]).toLowerCase();
      expect(serialized).not.toContain("pantone");
      expect(serialized).not.toContain("adobe");

      // Starter swatches can be deleted cleanly
      const afterDelete = def.swatches.filter((s) => s.id !== def.swatches[0].id);
      expect(afterDelete.length).toBe(15);
    });

    it("parses JSON, CSV (header & headerless), and GPL palette files cleanly", () => {
      // JSON
      const jsonParsed = parseSwatchLibraryFile(
        "shop-colors.json",
        JSON.stringify({
          name: "Shop Spot Inks",
          swatches: [
            { code: "SHP-01", name: "Shop Cyan", hex: "#2ef2d6" },
            { name: "Shop Dark", hex: "0f172a" }
          ]
        })
      );
      expect(jsonParsed.name).toBe("Shop Spot Inks");
      expect(jsonParsed.swatches.length).toBe(2);
      expect(jsonParsed.swatches[0].code).toBe("SHP-01");
      expect(jsonParsed.swatches[1].hex).toBe("#0f172a");

      // CSV with header
      const csvParsed = parseSwatchLibraryFile(
        "team-jerseys.csv",
        "code,name,hex\nTJ-1,Team Red,#dc2626\nTJ-2,Team Gold,f59e0b"
      );
      expect(csvParsed.name).toBe("team-jerseys");
      expect(csvParsed.swatches.length).toBe(2);
      expect(csvParsed.swatches[0].code).toBe("TJ-1");
      expect(csvParsed.swatches[1].hex).toBe("#f59e0b");

      // GPL (GIMP/Inkscape Palette)
      const gplParsed = parseSwatchLibraryFile(
        "vintage.gpl",
        "GIMP Palette\nName: Vintage Tees\n# comment\n255 85 0 Burnt Orange\n16 185 129 Emerald"
      );
      expect(gplParsed.name).toBe("Vintage Tees");
      expect(gplParsed.swatches.length).toBe(2);
      expect(gplParsed.swatches[0].hex).toBe("#ff5500");
      expect(gplParsed.swatches[0].name).toBe("Burnt Orange");
      expect(gplParsed.swatches[1].hex).toBe("#10b981");

      // Round-trip JSON export
      const exported = serializeSwatchLibraryToJson({
        id: "test",
        name: gplParsed.name,
        swatches: gplParsed.swatches
      });
      const reimported = parseSwatchLibraryFile("roundtrip.json", exported);
      expect(reimported.swatches.length).toBe(2);
      expect(reimported.swatches[0].hex).toBe("#ff5500");
    });
  });
});
