import { describe, expect, it } from "vitest";
import {
  applyWorldGradientToPaths,
  createDefaultGradient,
  getCombinedBounds,
  getSelectionGradientBar,
  gradientPointsToWorld,
  worldPointsToGradient
} from "../src/core/gradient";
import { constrainDelta45, constrainHandle45, dragAnchorHandle } from "../src/core/pathEdit";
import { fitSmoothBezierAnchors, stabilizeStrokePoints } from "../src/core/curveFit";
import { exportDocumentToDXF } from "../src/core/dxfExport";
import { computePngExportSpec, PNG_MAX_DIMENSION, PNG_MAX_PIXELS } from "../src/core/pngExport";
import { exportDocumentToSvg } from "../src/core/serializer";
import { createEmptyDocument } from "../src/core/presets";
import { createDefaultStyle, createEllipsePath, createLinePath, createRectPath } from "../src/core/shapes";
import { PX_PER_INCH } from "../src/core/units";
import type { Vec2 } from "../src/types/document";

describe("Group & Multi-Selection Gradient Spanning", () => {
  it("maps one shared world gradient across grouped shapes (including coords outside 0..1)", () => {
    const r1 = createRectPath(100, 100, 80, 100, createDefaultStyle(), "Left");
    const r2 = createRectPath(220, 100, 80, 100, createDefaultStyle(), "Middle");
    const r3 = createRectPath(340, 100, 80, 100, createDefaultStyle(), "Right");
    r1.groupIds = ["grp-1"];
    r2.groupIds = ["grp-1"];
    r3.groupIds = ["grp-1"];

    const baseGrad = createDefaultGradient("#2ef2d6", "linear");
    const targetIds = new Set([r1.id, r2.id, r3.id]);
    const worldStart: Vec2 = { x: 100, y: 150 };
    const worldEnd: Vec2 = { x: 420, y: 150 };

    const updated = applyWorldGradientToPaths([r1, r2, r3], targetIds, baseGrad, worldStart, worldEnd);

    // Left rect's x2 must be > 1 (spanning right into r2 & r3); right rect's x1 must be < 0
    expect(updated[0].fillGradient!.x1).toBeCloseTo(0, 4);
    expect(updated[0].fillGradient!.x2).toBeGreaterThan(3);
    expect(updated[2].fillGradient!.x1).toBeLessThan(-2);
    expect(updated[2].fillGradient!.x2).toBeCloseTo(1, 4);

    // Reconstructing world points from every member yields the exact same continuous line
    for (const p of updated) {
      const b = getCombinedBounds([p])!;
      const pts = gradientPointsToWorld(p.fillGradient!, b);
      expect(pts.start.x).toBeCloseTo(worldStart.x, 2);
      expect(pts.start.y).toBeCloseTo(worldStart.y, 2);
      expect(pts.end.x).toBeCloseTo(worldEnd.x, 2);
      expect(pts.end.y).toBeCloseTo(worldEnd.y, 2);
    }

    // Unified on-canvas gradient bar detects sharedAcrossGroup
    const bar = getSelectionGradientBar(updated, targetIds);
    expect(bar).not.toBeNull();
    expect(bar!.sharedAcrossGroup).toBe(true);
    expect(bar!.targetIds.size).toBe(3);
    expect(bar!.start.x).toBeCloseTo(100, 2);
    expect(bar!.end.x).toBeCloseTo(420, 2);

    // SVG export emits userSpaceOnUse with matching world coordinates for all 3 paths
    const doc = createEmptyDocument("logo-square");
    doc.paths = updated;
    const svg = exportDocumentToSvg(doc);
    expect(svg).toContain('gradientUnits="userSpaceOnUse"');
    expect(svg).toContain('x1="100" y1="150" x2="420" y2="150"');
  });

  it("allows worldPointsToGradient far outside [0, 1] without clamping to [-1, 2]", () => {
    const smallBounds = { x: 500, y: 100, width: 20, height: 20 };
    const coords = worldPointsToGradient({ x: 0, y: 110 }, { x: 1000, y: 110 }, smallBounds);
    expect(coords.x1).toBeCloseTo(-25, 3);
    expect(coords.x2).toBeCloseTo(25, 3);
  });
});

describe("Direct Select Uniform Shift Axis-Lock", () => {
  it("constrains anchor translation deltas to 0°, 45°, or 90°", () => {
    // Near horizontal -> pure horizontal
    expect(constrainDelta45(100, 12)).toEqual({ x: 100, y: 0 });
    expect(constrainDelta45(-80, -10)).toEqual({ x: -80, y: 0 });
    // Near vertical -> pure vertical
    expect(constrainDelta45(15, 90)).toEqual({ x: 0, y: 90 });
    expect(constrainDelta45(-8, -75)).toEqual({ x: 0, y: -75 });
    // Diagonal -> exact 45°
    expect(constrainDelta45(60, 48)).toEqual({ x: 60, y: 60 });
    expect(constrainDelta45(-40, 55)).toEqual({ x: -55, y: 55 });
  });

  it("constrains Bezier handle drag to exact 45° multiples when Shift is held", () => {
    const anchor = { x: 100, y: 100 };
    const snappedH = constrainHandle45(anchor, { x: 180, y: 110 });
    expect(snappedH.y).toBeCloseTo(100, 4);
    expect(snappedH.x).toBeGreaterThan(180); // preserves distance hypot(80,10)

    const snappedDiag = constrainHandle45(anchor, { x: 150, y: 140 });
    expect(Math.abs(snappedDiag.x - anchor.x)).toBeCloseTo(Math.abs(snappedDiag.y - anchor.y), 4);

    // End-to-end via dragAnchorHandle with shift: true
    const doc = createEmptyDocument("logo-square");
    const ell = createEllipsePath(100, 100, 120, 120, createDefaultStyle());
    doc.paths = [ell];
    const a0 = ell.anchors[0];
    const after = dragAnchorHandle(doc, ell.id, a0.id, "out", { x: a0.x + 60, y: a0.y + 8 }, {
      alt: false,
      shift: true,
      retractDist: 0
    });
    const outH = after.paths[0].anchors[0].outHandle!;
    expect(outH.y).toBeCloseTo(a0.y, 4);
  });
});

describe("Smoother Pencil Tool (N) with Corner-Preserving Stabilization", () => {
  it("filters mouse micro-jitter and yields far fewer smooth anchors than raw points", () => {
    const raw: Vec2[] = [];
    for (let i = 0; i <= 80; i++) {
      const t = i / 80;
      const x = 50 + t * 400;
      const jitter = (i % 2 === 0 ? 1 : -1) * 3.5;
      const y = 200 + Math.sin(t * Math.PI * 2) * 60 + jitter;
      raw.push({ x, y });
    }
    const stabilized = stabilizeStrokePoints(raw, 7, false);
    // Measure total vertical direction reversals (high-freq jitter)
    const countReversals = (pts: Vec2[]) => {
      let rev = 0;
      for (let i = 1; i < pts.length - 1; i++) {
        const d1 = pts[i].y - pts[i - 1].y;
        const d2 = pts[i + 1].y - pts[i].y;
        if (d1 * d2 < 0) rev++;
      }
      return rev;
    };
    expect(countReversals(stabilized)).toBeLessThan(countReversals(raw) / 2);

    const fitted = fitSmoothBezierAnchors(raw, 7, 0);
    expect(fitted.anchors.length).toBeGreaterThanOrEqual(3);
    expect(fitted.anchors.length).toBeLessThan(18);
  });

  it("preserves an intentional sharp 90° corner while smoothing straight legs", () => {
    const raw: Vec2[] = [];
    for (let i = 0; i <= 30; i++) raw.push({ x: 50 + i * 5, y: 100 });
    for (let i = 1; i <= 30; i++) raw.push({ x: 200, y: 100 + i * 5 });
    const fitted = fitSmoothBezierAnchors(raw, 7, 0);
    const cornerAnchor = fitted.anchors.find(
      (a) => Math.hypot(a.x - 200, a.y - 100) < 6
    );
    expect(cornerAnchor).toBeDefined();
    expect(cornerAnchor!.mode).toBe("corner");
  });
});

describe("DXF R12 Export & 300 DPI Transparent PNG Spec", () => {
  it("exports valid R12 ASCII DXF with physical coordinates and Y flipped upward", () => {
    const doc = createEmptyDocument("logo-square"); // 10 x 10 in (960 x 960 px)
    const rect = createRectPath(PX_PER_INCH, PX_PER_INCH, 2 * PX_PER_INCH, 3 * PX_PER_INCH, createDefaultStyle(), "Cut Box");
    const line = createLinePath({ x: 0, y: 0 }, { x: 5 * PX_PER_INCH, y: 0 }, createDefaultStyle(), "Top Rule");
    doc.paths = [rect, line];

    const dxf = exportDocumentToDXF(doc);
    expect(dxf).toContain("SECTION\n2\nHEADER");
    expect(dxf).toContain("$ACADVER\n1\nAC1009");
    expect(dxf).toContain("$INSUNITS\n70\n1"); // inches
    expect(dxf).toContain("SECTION\n2\nTABLES");
    expect(dxf).toContain("Cut_Box");
    expect(dxf).toContain("SECTION\n2\nENTITIES");
    expect(dxf).toContain("0\nPOLYLINE");
    expect(dxf).toContain("0\nVERTEX");
    expect(dxf).toContain("0\nSEQEND");
    expect(dxf).toContain("0\nLINE");
    expect(dxf).toContain("0\nEOF");
    // Top-left of artboard (y=0 px) -> y=10 in in DXF
    expect(dxf).toContain("20\n10\n");
  });

  it("computes exact 300 DPI PNG dimensions and safely caps giant artboards", () => {
    const normal = createEmptyDocument("logo-square").artboard; // 10 x 10 in
    const specNormal = computePngExportSpec(normal, 300);
    expect(specNormal.widthPx).toBe(3000);
    expect(specNormal.heightPx).toBe(3000);
    expect(specNormal.effectiveDpi).toBe(300);
    expect(specNormal.capped).toBe(false);

    const giant = { ...normal, width: 200 * PX_PER_INCH, height: 100 * PX_PER_INCH };
    const specGiant = computePngExportSpec(giant, 300);
    expect(specGiant.capped).toBe(true);
    expect(specGiant.widthPx).toBeLessThanOrEqual(PNG_MAX_DIMENSION);
    expect(specGiant.widthPx * specGiant.heightPx).toBeLessThanOrEqual(PNG_MAX_PIXELS + 10000);
  });
});
