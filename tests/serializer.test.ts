import { describe, expect, it } from "vitest";
import {
  deserializeProjectJson,
  exportDocumentToSvg,
  pathToSvgD,
  serializeProjectJson
} from "../src/core/serializer";
import { createEmptyDocument } from "../src/core/presets";
import { createDefaultStyle, createEllipsePath, createRectPath } from "../src/core/shapes";

describe("SVG & Project JSON serialization", () => {
  it("exports valid SVG with viewBox, paths, styles, and omits hidden layers", () => {
    const doc = createEmptyDocument("logo-square");
    doc.name = "Wolf Emblem";

    const visibleRect = createRectPath(10, 20, 100, 50, {
      ...createDefaultStyle(),
      fill: "#dc2626",
      stroke: "#0f172a",
      strokeWidth: 4,
      strokeCap: "square",
      strokeJoin: "bevel",
      opacity: 0.75
    }, "Shield");

    const hiddenEllipse = {
      ...createEllipsePath(50, 50, 80, 80, createDefaultStyle(), "HiddenGuide"),
      visible: false
    };

    doc.paths = [visibleRect, hiddenEllipse];

    const svg = exportDocumentToSvg(doc);
    expect(svg).toContain('width="10in" height="10in" viewBox="0 0 960 960"');
    expect(svg).toContain("<title>Wolf Emblem</title>");
    expect(svg).toContain('data-name="Shield"');
    expect(svg).toContain('fill="#dc2626"');
    expect(svg).toContain('stroke="#0f172a"');
    expect(svg).toContain('stroke-width="4"');
    expect(svg).toContain('stroke-linecap="square"');
    expect(svg).toContain('stroke-linejoin="bevel"');
    expect(svg).toContain('opacity="0.75"');
    expect(svg).not.toContain("HiddenGuide");
  });

  it("serializes cubic Bezier curves with C commands and closes paths with Z", () => {
    const ellipse = createEllipsePath(0, 0, 100, 100, createDefaultStyle());
    const d = pathToSvgD(ellipse);
    expect(d.startsWith("M ")).toBe(true);
    expect(d).toContain(" C ");
    expect(d.endsWith(" Z")).toBe(true);
  });

  it("round-trips .draftline.json project files cleanly", () => {
    const doc = createEmptyDocument("tshirt-standard");
    doc.name = "Tee Graphic";
    doc.paths.push(createRectPath(100, 100, 400, 500, createDefaultStyle(), "Frame"));

    const raw = serializeProjectJson(doc);
    const loaded = deserializeProjectJson(raw);
    expect(loaded).toEqual(doc);

    expect(() => deserializeProjectJson('{"bad": true}')).toThrow();
  });
});
