import { describe, expect, it } from "vitest";
import { createDefaultStyle, createEllipsePath } from "../src/core/shapes";
import {
  buildPathArcTable,
  clearLazyFonts,
  convertTextToOutlines,
  createDefaultTextData,
  createTextOnPath,
  createTextPath,
  getAllFontFamilies,
  isFontLoaded,
  registerLazyFont,
  samplePointAtDistance,
  updateTextPathData
} from "../src/core/textOutlines";
import { getPathBounds, translatePath } from "../src/core/math";
import { createEmptyDocument } from "../src/core/presets";
import { exportDocumentToSvg } from "../src/core/serializer";

describe("Type Tool & Offline Convert to Outlines", () => {
  it("uses 'Lorem ipsum' as the default placeholder text", () => {
    const def = createDefaultTextData(100, 120);
    expect(def.content).toBe("Lorem ipsum");
    const created = createTextPath(100, 120, createDefaultStyle());
    expect(created.text?.content).toBe("Lorem ipsum");
  });

  it("creates a TextPath with valid bounds and updates typography cleanly", () => {
    const t = createTextPath(100, 120, createDefaultStyle(), {
      content: "LOGO",
      fontSize: 48,
      fontFamily: "sans",
      fontWeight: 700
    });
    expect(t.kind).toBe("text");
    expect(t.text?.content).toBe("LOGO");
    const b1 = getPathBounds(t);
    expect(b1.width).toBeGreaterThan(80);
    expect(b1.height).toBeGreaterThan(40);

    const wider = updateTextPathData(t, { tracking: 250, kerning: 50 });
    const b2 = getPathBounds(wider);
    expect(b2.width).toBeGreaterThan(b1.width);
  });

  it("converts text to real editable cubic Bezier outlines 100% offline", () => {
    const t = createTextPath(50, 80, createDefaultStyle(), {
      content: "LOGO",
      fontSize: 60,
      fontFamily: "sans",
      fontWeight: 700
    });
    const outlines = convertTextToOutlines(t);
    expect(outlines.length).toBe(4); // L, O, G, O
    const groupId = outlines[0].groupIds?.[0];
    expect(groupId).toBeTruthy();
    for (const g of outlines) {
      expect(g.kind).toBe("path");
      expect(g.closed).toBe(true);
      expect(g.anchors.length).toBeGreaterThanOrEqual(4);
      expect(g.groupIds?.[0]).toBe(groupId);
      const b = getPathBounds(g);
      expect(b.width).toBeGreaterThan(5);
      expect(b.height).toBeGreaterThan(10);
    }
    expect(outlines[1].subpaths?.length ?? 0).toBeGreaterThanOrEqual(1);
    expect(outlines[3].subpaths?.length ?? 0).toBeGreaterThanOrEqual(1);

    const docBefore = { ...createEmptyDocument("logo-square"), paths: [t] };
    expect(exportDocumentToSvg(docBefore)).toContain("<text ");
    const docAfter = { ...createEmptyDocument("logo-square"), paths: outlines };
    const svgAfter = exportDocumentToSvg(docAfter);
    expect(svgAfter).toContain('fill-rule="evenodd"');
  });

  it("samples arc length and tangent angles accurately along open & closed paths", () => {
    // Horizontal line from (0, 0) to (200, 0)
    const lineAnchors = [
      { id: "a1", x: 0, y: 0, inHandle: null, outHandle: null, mode: "corner" as const },
      { id: "a2", x: 200, y: 0, inHandle: null, outHandle: null, mode: "corner" as const }
    ];
    const table = buildPathArcTable(lineAnchors, false, 20);
    expect(table.totalLength).toBeCloseTo(200, 1);

    const mid = samplePointAtDistance(table, 100, false, false);
    expect(mid).not.toBeNull();
    expect(mid!.point.x).toBeCloseTo(100, 1);
    expect(mid!.point.y).toBeCloseTo(0, 1);
    expect(mid!.angle).toBeCloseTo(0, 3);

    // Flipped orientation reverses tangent by PI
    const midFlipped = samplePointAtDistance(table, 50, false, true);
    expect(midFlipped).not.toBeNull();
    expect(midFlipped!.point.x).toBeCloseTo(150, 1);
    expect(Math.abs(Math.abs(midFlipped!.angle) - Math.PI)).toBeLessThan(0.01);

    // Circle arc length ~ 2 * PI * r
    const circle = createEllipsePath(200, 200, 200, 200, createDefaultStyle());
    const circleTable = buildPathArcTable(circle.anchors, true, 36);
    expect(circleTable.totalLength).toBeGreaterThan(2 * Math.PI * 100 * 0.98);
    expect(circleTable.totalLength).toBeLessThan(2 * Math.PI * 100 * 1.02);
  });

  it("supports Type on Path creation, Start Offset, Flip, translate, SVG export, and Convert to Outlines", () => {
    const circle = createEllipsePath(250, 250, 120, 120, createDefaultStyle());
    const top = createTextOnPath(circle, createDefaultStyle(), {
      fontSize: 36,
      fontFamily: "sans",
      fontWeight: 700
    });
    expect(top.kind).toBe("text");
    expect(top.text?.content).toBe("Lorem ipsum");
    expect(top.text?.textOnPath?.closed).toBe(true);
    expect(top.text?.textOnPath?.pathOffset).toBe(0);
    expect(top.text?.textOnPath?.flipPath).toBe(false);

    // Convert to outlines along the curve at offset 0 vs offset 25%
    const outlines0 = convertTextToOutlines(top);
    expect(outlines0.length).toBe(10); // "Lorem ipsum" has 10 non-space glyphs

    const shifted = updateTextPathData(top, {
      textOnPath: { ...top.text!.textOnPath!, pathOffset: 25 }
    });
    const outlines25 = convertTextToOutlines(shifted);
    expect(outlines25.length).toBe(10);
    const b0 = getPathBounds(outlines0[0]);
    const b25 = getPathBounds(outlines25[0]);
    expect(Math.hypot(b25.x - b0.x, b25.y - b0.y)).toBeGreaterThan(40);

    // Flip orientation produces distinct glyph placement on opposite/inside path direction
    const flipped = updateTextPathData(top, {
      textOnPath: { ...top.text!.textOnPath!, flipPath: true }
    });
    const outlinesFlip = convertTextToOutlines(flipped);
    expect(outlinesFlip.length).toBe(10);
    const bFlip = getPathBounds(outlinesFlip[0]);
    expect(Math.hypot(bFlip.x - b0.x, bFlip.y - b0.y)).toBeGreaterThan(10);

    // Translating a Type-on-Path object moves its guide anchors too
    const moved = translatePath(top, 50, -30);
    expect(moved.text?.textOnPath?.anchors[0].x).toBeCloseTo(
      top.text!.textOnPath!.anchors[0].x + 50,
      3
    );
    expect(moved.text?.textOnPath?.anchors[0].y).toBeCloseTo(
      top.text!.textOnPath!.anchors[0].y - 30,
      3
    );

    // SVG export emits <textPath> referencing <defs><path id="textpath-..."/>
    const doc = { ...createEmptyDocument("logo-square"), paths: [shifted] };
    const svg = exportDocumentToSvg(doc);
    expect(svg).toContain("<defs>");
    expect(svg).toContain("<textPath ");
    expect(svg).toContain('startOffset="25%"');
  });

  it("registers lazy folder fonts with zero eager parsing until selected", () => {
    clearLazyFonts();
    let loaderCalled = false;
    const opt = registerLazyFont({
      id: "folder-bank-gothic-test",
      label: "Bank Gothic Test",
      loader: async () => {
        loaderCalled = true;
        return new ArrayBuffer(0);
      }
    });
    expect(opt.lazy).toBe(true);
    expect(loaderCalled).toBe(false);
    expect(isFontLoaded("folder-bank-gothic-test")).toBe(false);
    expect(getAllFontFamilies().some((f) => f.id === "folder-bank-gothic-test")).toBe(true);
    clearLazyFonts();
  });
});
