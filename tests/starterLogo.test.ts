import { describe, expect, it } from "vitest";
import { ARTBOARD_PRESETS, createStarterDocument, createStarterDocumentForArtboard } from "../src/core/presets";
import { createLuminaLogoStarterPaths, unionPathBounds } from "../src/core/luminaLogoPaths";
import { LUMINA_LOGO_PATHS } from "../src/core/luminaLogoData";
import { ungroupSelectedPaths } from "../src/core/grouping";
import { buildLayerTree } from "../src/core/layersTree";
import { PX_PER_INCH } from "../src/core/units";
import type { DraftlineDocument } from "../src/types/document";

function checkLogoDoc(doc: DraftlineDocument) {
  const { width, height } = doc.artboard;
  expect(doc.name).toBe("Untitled Artwork");
  expect(doc.paths).toHaveLength(19);
  expect(doc.paths.some((p) => p.name === "Emblem Ring" || p.name === "Center Mark")).toBe(false);
  expect(doc.paths.some((p) => p.name === "Compound Path" || p.name === "Minus Front")).toBe(false);
  expect(doc.paths.some((p) => p.kind === "ellipse" || p.kind === "rect")).toBe(false);

  // Clean human-readable layer names
  const names = doc.paths.map((p) => p.name);
  expect(names).toContain("LUMINA Wordmark");
  for (let i = 1; i <= 6; i++) {
    expect(names).toContain(`LUMINA Swoosh ${i}`);
  }

  // One shared group across all 19 paths.
  const groups = new Set(doc.paths.map((p) => (p.groupIds ?? []).join("/")));
  expect(groups.size).toBe(1);
  expect(doc.paths.every((p) => (p.groupIds ?? []).length === 1)).toBe(true);

  // DESIGN STUDIO subtitle: 12 cyan outlined glyph paths.
  const subtitle = doc.paths.filter((p) => p.name.startsWith("DESIGN STUDIO "));
  expect(subtitle.map((p) => p.name.replace("DESIGN STUDIO ", "")).join("")).toBe("DESIGNSTUDIO");
  expect(subtitle.every((p) => p.style.fill === "#38bdf8" && !p.fillGradient)).toBe(true);
  const grp = buildLayerTree(doc.paths).find((n) => n.kind === "group");
  expect(grp && grp.kind === "group" ? grp.name : null).toBe("LUMINA Logo");

  // 6 green swooshes + gradient wordmark with compound subpaths.
  expect(doc.paths.filter((p) => p.style.fill === "#45d654")).toHaveLength(6);
  const word = doc.paths.find((p) => p.fillGradient);
  expect(word).toBeDefined();
  expect(word!.name).toBe("LUMINA Wordmark");
  expect(word!.subpaths?.length).toBeGreaterThanOrEqual(8);
  expect(word!.fillGradient!.stops.map((s) => s.color)).toEqual(["#38bdf8", "#a855f7"]);

  // Centered, inside the artboard, proportionally sized (≤65% width, ≤55% height).
  const b = unionPathBounds(doc.paths);
  expect(b.x + b.width / 2).toBeCloseTo(width / 2, 6);
  expect(b.y + b.height / 2).toBeCloseTo(height / 2, 6);
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(width + 1e-6);
  expect(b.y + b.height).toBeLessThanOrEqual(height + 1e-6);
  expect(b.width).toBeLessThanOrEqual(width * 0.65 + 1e-6);
  expect(b.height).toBeLessThanOrEqual(height * 0.55 + 1e-6);
  expect(Math.max(b.width / (width * 0.65), b.height / (height * 0.55))).toBeCloseTo(1, 6);

  return b;
}

describe("blank artwork starter = LUMINA logo", () => {
  it("stores exactly 19 logo paths in the generated data", () => {
    expect(LUMINA_LOGO_PATHS).toHaveLength(19);
  });

  it("initial launch document (logo-square) has the centered grouped logo", () => {
    checkLogoDoc(createStarterDocument("logo-square"));
  });

  it.each(ARTBOARD_PRESETS.map((p) => p.id))("New document on preset %s has the logo", (id) => {
    checkLogoDoc(createStarterDocument(id));
  });

  it("works on small 4 × 4 in and large 24 × 36 in custom artboards with identical proportions", () => {
    const mk = (wIn: number, hIn: number) =>
      createStarterDocumentForArtboard({
        id: "artboard-1",
        name: "Custom",
        presetId: "custom",
        width: wIn * PX_PER_INCH,
        height: hIn * PX_PER_INCH,
        dpi: 300,
        unit: "in",
        background: "#ffffff"
      });
    const small = checkLogoDoc(mk(4, 4));
    const large = checkLogoDoc(mk(24, 36));
    const tall = checkLogoDoc(mk(6, 30));
    expect(small.width / small.height).toBeCloseTo(large.width / large.height, 6);
    expect(small.width / small.height).toBeCloseTo(tall.width / tall.height, 6);
    expect(large.width / small.width).toBeCloseTo(6, 4);
  });

  it("preserves the logo geometry (relative anchor positions) and gradient coords when scaled", () => {
    const small = createLuminaLogoStarterPaths(384, 384);
    const large = createLuminaLogoStarterPaths(2304, 3456);
    const bs = unionPathBounds(small);
    const bl = unionPathBounds(large);
    for (let i = 0; i < 19; i++) {
      expect(small[i].anchors.length).toBe(large[i].anchors.length);
      for (let j = 0; j < small[i].anchors.length; j++) {
        const a = small[i].anchors[j];
        const c = large[i].anchors[j];
        expect((a.x - bs.x) / bs.width).toBeCloseTo((c.x - bl.x) / bl.width, 6);
        expect((a.y - bs.y) / bs.height).toBeCloseTo((c.y - bl.y) / bl.height, 6);
      }
      expect(small[i].fillGradient ?? null).toEqual(
        large[i].fillGradient ? { ...large[i].fillGradient, stops: small[i].fillGradient!.stops } : null
      );
    }
  });

  it("gives fresh unique ids per document and can be ungrouped", () => {
    const a = createStarterDocument();
    const b = createStarterDocument();
    const ids = new Set([...a.paths, ...b.paths].map((p) => p.id));
    expect(ids.size).toBe(38);
    expect(a.paths[0].groupIds![0]).not.toBe(b.paths[0].groupIds![0]);
    const res = ungroupSelectedPaths(a, new Set(a.paths.map((p) => p.id)));
    expect(res.ungrouped).toBe(true);
    expect(res.doc.paths.every((p) => !p.groupIds || p.groupIds.length === 0)).toBe(true);
  });
});
