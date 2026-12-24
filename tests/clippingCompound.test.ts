import { describe, expect, it } from "vitest";
import {
  canMakeClippingMask,
  canMakeCompoundPath,
  canReleaseClippingMask,
  canReleaseCompoundPath,
  makeClippingMask,
  makeCompoundPath,
  releaseClippingMask,
  releaseCompoundPath
} from "../src/core/clipping";
import { createRectPath } from "../src/core/shapes";
function makeTestDoc(paths: import("../src/types/document").VectorPath[] = []): import("../src/types/document").DraftlineDocument {
  return {
    version: 1,
    name: "Test Doc",
    artboard: {
      id: "ab-1",
      name: "Artboard",
      presetId: "custom",
      width: 800,
      height: 600,
      dpi: 96,
      unit: "in",
      background: "#ffffff"
    },
    paths
  };
}
import { exportDocumentToSvg } from "../src/core/serializer";

describe("Clipping Masks & Compound Paths", () => {
  it("creates and releases a non-destructive Clipping Mask and exports SVG <clipPath>", () => {
    const doc = makeTestDoc();
    const bg = createRectPath(50, 50, 200, 200, {
      fill: "#ff0055",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    });
    const mask = createRectPath(100, 100, 80, 80, {
      fill: "#00ffaa",
      stroke: "#000000",
      strokeWidth: 2,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    });
    doc.paths = [bg, mask];
    const sel = new Set([bg.id, mask.id]);

    expect(canMakeClippingMask(doc.paths, sel)).toBe(true);
    const made = makeClippingMask(doc, sel);
    expect(made.clipGroupId).toBeTruthy();
    expect(made.memberIds.size).toBe(2);

    const outMask = made.doc.paths.find((p) => p.id === mask.id)!;
    const outChild = made.doc.paths.find((p) => p.id === bg.id)!;
    expect(outMask.isClipMask).toBe(true);
    expect(outMask.clipGroupId).toBe(made.clipGroupId);
    expect(outMask.style.fill).toBeNull();
    expect(outMask.style.stroke).toBeNull();
    expect(outChild.isClipMask).toBe(false);
    expect(outChild.clipGroupId).toBe(made.clipGroupId);
    expect(outChild.groupIds).toContain(made.clipGroupId);
    expect(outMask.groupIds).toContain(made.clipGroupId);

    // SVG export emits <clipPath> and <g clip-path="url(#...)">
    const svg = exportDocumentToSvg(made.doc);
    expect(svg).toContain(`<clipPath id="clipmask-${made.clipGroupId}">`);
    expect(svg).toContain(`clip-path="url(#clipmask-${made.clipGroupId})"`);

    // Release restores separate paths & gives colorless mask a visible stroke
    expect(canReleaseClippingMask(made.doc.paths, made.memberIds)).toBe(true);
    const rel = releaseClippingMask(made.doc, made.memberIds);
    expect(rel.released).toBe(true);
    const relMask = rel.doc.paths.find((p) => p.id === mask.id)!;
    const relChild = rel.doc.paths.find((p) => p.id === bg.id)!;
    expect(relMask.clipGroupId).toBeUndefined();
    expect(relMask.isClipMask).toBeUndefined();
    expect(relMask.style.stroke).toBeTruthy();
    expect(relChild.clipGroupId).toBeUndefined();
  });

  it("merges 2+ paths into a Compound Path (Ctrl+8), uses it as a Clipping Mask, and releases (Ctrl+Alt+8)", () => {
    const doc = makeTestDoc();
    const outer = createRectPath(40, 40, 200, 200, {
      fill: "#2ef2d6",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    });
    const inner = createRectPath(90, 90, 60, 60, {
      fill: "#a855f7",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    });
    doc.paths = [outer, inner];
    const sel = new Set([outer.id, inner.id]);

    expect(canMakeCompoundPath(doc.paths, sel)).toBe(true);
    const cmp = makeCompoundPath(doc, sel);
    expect(cmp.compoundId).toBeTruthy();
    expect(cmp.doc.paths.length).toBe(1);

    const compound = cmp.doc.paths[0];
    expect(compound.subpaths?.length).toBe(1);
    // Largest-area contour should be main anchors (outer), inner should be subpath
    expect(compound.anchors[0].x).toBeCloseTo(40, 3);
    expect(compound.subpaths![0][0].x).toBeCloseTo(90, 3);

    // Can use Compound Path directly as a Clipping Mask with evenodd clip-rule
    const artwork = createRectPath(0, 0, 300, 300, {
      fill: "#f59e0b",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    });
    const docForClip = { ...cmp.doc, paths: [artwork, compound] };
    const clipped = makeClippingMask(docForClip, new Set([artwork.id, compound.id]));
    const svg = exportDocumentToSvg(clipped.doc);
    expect(svg).toContain('clip-rule="evenodd"');
    expect(svg).toContain("<clipPath ");

    // Release Compound Path back into 2 separate paths
    expect(canReleaseCompoundPath(cmp.doc.paths, new Set([compound.id]))).toBe(true);
    const released = releaseCompoundPath(cmp.doc, new Set([compound.id]));
    expect(released.released).toBe(true);
    expect(released.doc.paths.length).toBe(2);
    expect(released.doc.paths.every((p) => !p.subpaths)).toBe(true);
  });
});
