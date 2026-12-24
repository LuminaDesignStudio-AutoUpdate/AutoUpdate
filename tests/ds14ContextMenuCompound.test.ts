import { describe, expect, it } from "vitest";
import { convertTextToOutlines, createTextPath } from "../src/core/textOutlines";
import { makeCompoundPath } from "../src/core/clipping";
import { createDefaultStyle, clonePathWithOffset } from "../src/core/shapes";
import { flipPathAround, getPathBounds, getSelectionBounds } from "../src/core/math";
import { gradientPointsToWorld } from "../src/core/gradient";
import { hitTestPath, hitTestMarquee } from "../src/core/hitTest";
import { pathIntersectsRect } from "../src/core/geometry";
import type { AnchorPoint, DraftlineDocument, FillGradient, Vec2, VectorPath } from "../src/types/document";

function outlinedDraftline(): VectorPath[] {
  const t = createTextPath(100, 100, createDefaultStyle(), { content: "DRAFTLINE" });
  return convertTextToOutlines(t);
}

function compoundDraftline(): { compound: VectorPath; letters: VectorPath[] } {
  const letters = outlinedDraftline();
  const doc: DraftlineDocument = { version: 1, name: "x", artboard: {} as never, paths: letters };
  const res = makeCompoundPath(doc, new Set(letters.map((l) => l.id)));
  return { compound: res.doc.paths[0], letters };
}

let counter = 0;
function pt(x: number, y: number, inH: Vec2 | null = null, outH: Vec2 | null = null): AnchorPoint {
  counter++;
  return { id: `a_${counter}`, x, y, inHandle: inH, outHandle: outH, mode: "corner" };
}

function rectPath(x: number, y: number, w: number, h: number, fill: string | null = "#ff0000"): VectorPath {
  return {
    id: `r_${x}_${y}`,
    name: "rect",
    kind: "path",
    anchors: [pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h)],
    closed: true,
    style: { ...createDefaultStyle(), fill, stroke: null },
    visible: true,
    locked: false
  };
}

const linear: FillGradient = {
  type: "linear",
  stops: [
    { id: "s1", offset: 0, color: "#0000ff", opacity: 1 },
    { id: "s2", offset: 1, color: "#ff00ff", opacity: 1 }
  ],
  x1: 0,
  y1: 0.5,
  x2: 1,
  y2: 0.5
};

describe("Compound path bounds (Note #3)", () => {
  it("getPathBounds spans the full DRAFTLINE compound path (D to E)", () => {
    const { compound, letters } = compoundDraftline();
    expect(compound.subpaths && compound.subpaths.length).toBeGreaterThan(5);
    const union = getSelectionBounds(letters)!;
    const b = getPathBounds(compound);
    expect(b.x).toBeCloseTo(union.x, 6);
    expect(b.y).toBeCloseTo(union.y, 6);
    expect(b.width).toBeCloseTo(union.width, 6);
    expect(b.height).toBeCloseTo(union.height, 6);
    const eRight = getPathBounds(letters[letters.length - 1]);
    expect(b.x + b.width).toBeCloseTo(eRight.x + eRight.width, 6);
  });

  it("gradientPointsToWorld spans D's left edge to E's right edge", () => {
    const { compound, letters } = compoundDraftline();
    const pts = gradientPointsToWorld(linear, getPathBounds(compound));
    const dLeft = getPathBounds(letters[0]).x;
    const eB = getPathBounds(letters[letters.length - 1]);
    expect(pts.start.x).toBeCloseTo(dLeft, 6);
    expect(pts.end.x).toBeCloseTo(eB.x + eB.width, 6);
  });

  it("hit-testing selects the compound path on every letter, not just the first contour", () => {
    const { compound, letters } = compoundDraftline();
    for (const letter of letters) {
      const lb = getPathBounds(letter);
      let probes = 0;
      let hits = 0;
      for (let y = lb.y + 1; y < lb.y + lb.height; y += 1.5) {
        for (let x = lb.x + 0.5; x < lb.x + lb.width; x += 1.5) {
          if (hitTestPath({ x, y }, letter, 0.5)) {
            probes++;
            if (hitTestPath({ x, y }, compound, 0.5)) hits++;
          }
        }
      }
      expect(probes, letter.name).toBeGreaterThan(0);
      expect(hits, letter.name).toBe(probes);
    }
  });

  it("marquee over the last letter selects the compound path", () => {
    const { compound, letters } = compoundDraftline();
    const eb = getPathBounds(letters[letters.length - 1]);
    const ids = hitTestMarquee({ x: eb.x + 2, y: eb.y + eb.height / 2, width: 4, height: 4 }, [compound]);
    expect(ids).toContain(compound.id);
  });

  it("cloning (duplicate) offsets compound subpaths too", () => {
    const { compound } = compoundDraftline();
    const clone = clonePathWithOffset(compound, 20, 20);
    const a = getPathBounds(compound);
    const b = getPathBounds(clone);
    expect(b.x).toBeCloseTo(a.x + 20, 6);
    expect(b.y).toBeCloseTo(a.y + 20, 6);
    expect(b.width).toBeCloseTo(a.width, 6);
    expect(clone.subpaths![0][0].id).not.toBe(compound.subpaths![0][0].id);
  });
});

describe("flipPathAround (Mirror)", () => {
  function asym(): VectorPath {
    const p = rectPath(10, 20, 100, 40);
    p.anchors = [pt(10, 20, null, { x: 30, y: 5 }), pt(110, 20), pt(80, 60, { x: 95, y: 62 }, null), pt(10, 60)];
    p.subpaths = [[pt(20, 30), pt(40, 30), pt(40, 45), pt(20, 45, null, { x: 25, y: 50 })]];
    p.fillGradient = { ...linear, x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.8 };
    p.mesh = {
      rows: 1,
      cols: 2,
      nodes: [
        { id: "m1", x: 15, y: 25, color: "#fff" },
        { id: "m2", x: 90, y: 50, color: "#000" }
      ]
    };
    return p;
  }

  const snapshot = (p: VectorPath) =>
    JSON.stringify({
      a: p.anchors.map((a) => [a.x, a.y, a.inHandle, a.outHandle]),
      s: p.subpaths?.map((sp) => sp.map((a) => [a.x, a.y, a.inHandle, a.outHandle])),
      g: p.fillGradient,
      m: p.mesh?.nodes.map((n) => [n.x, n.y])
    });

  it("horizontal flip mirrors anchors, handles, subpaths, gradient and mesh around the center", () => {
    const p = asym();
    const b = getPathBounds(p);
    const cx = b.x + b.width / 2;
    const f = flipPathAround(p, { x: cx, y: b.y + b.height / 2 }, "horizontal");
    p.anchors.forEach((a, i) => {
      expect(f.anchors[i].x).toBeCloseTo(2 * cx - a.x, 9);
      expect(f.anchors[i].y).toBeCloseTo(a.y, 9);
      if (a.outHandle) expect(f.anchors[i].outHandle!.x).toBeCloseTo(2 * cx - a.outHandle.x, 9);
      if (a.inHandle) expect(f.anchors[i].inHandle!.x).toBeCloseTo(2 * cx - a.inHandle.x, 9);
    });
    p.subpaths![0].forEach((a, i) => {
      expect(f.subpaths![0][i].x).toBeCloseTo(2 * cx - a.x, 9);
      if (a.outHandle) expect(f.subpaths![0][i].outHandle!.x).toBeCloseTo(2 * cx - a.outHandle.x, 9);
    });
    expect(f.fillGradient!.x1).toBeCloseTo(0.9, 9);
    expect(f.fillGradient!.x2).toBeCloseTo(0.1, 9);
    expect(f.fillGradient!.y1).toBeCloseTo(0.2, 9);
    expect(f.mesh!.nodes[0].x).toBeCloseTo(2 * cx - 15, 9);
    const fb = getPathBounds(f);
    expect(fb.x).toBeCloseTo(b.x, 6);
    expect(fb.width).toBeCloseTo(b.width, 6);
  });

  it("vertical flip mirrors y coordinates and gradient y", () => {
    const p = asym();
    const b = getPathBounds(p);
    const cy = b.y + b.height / 2;
    const f = flipPathAround(p, { x: b.x + b.width / 2, y: cy }, "vertical");
    p.anchors.forEach((a, i) => {
      expect(f.anchors[i].y).toBeCloseTo(2 * cy - a.y, 9);
      expect(f.anchors[i].x).toBeCloseTo(a.x, 9);
      if (a.outHandle) expect(f.anchors[i].outHandle!.y).toBeCloseTo(2 * cy - a.outHandle.y, 9);
    });
    p.subpaths![0].forEach((a, i) => expect(f.subpaths![0][i].y).toBeCloseTo(2 * cy - a.y, 9));
    expect(f.fillGradient!.y1).toBeCloseTo(0.8, 9);
    expect(f.fillGradient!.y2).toBeCloseTo(0.2, 9);
    expect(f.mesh!.nodes[1].y).toBeCloseTo(2 * cy - 50, 9);
  });

  it("double flip returns the original geometry (horizontal and vertical)", () => {
    const p = asym();
    const c = { x: 200, y: 300 };
    for (const axis of ["horizontal", "vertical"] as const) {
      const twice = flipPathAround(flipPathAround(p, c, axis), c, axis);
      expect(snapshot(twice)).toBe(snapshot(p));
    }
  });

  it("flipping a multi-object selection around the combined center swaps their positions", () => {
    const a = rectPath(0, 0, 20, 20);
    const b = rectPath(80, 0, 40, 20);
    const bounds = getSelectionBounds([a, b])!;
    const c = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const fa = getPathBounds(flipPathAround(a, c, "horizontal"));
    const fb = getPathBounds(flipPathAround(b, c, "horizontal"));
    expect(fa.x).toBeCloseTo(100, 9);
    expect(fb.x).toBeCloseTo(0, 9);
    const { compound } = compoundDraftline();
    const cb = getPathBounds(compound);
    const cc = { x: cb.x + cb.width / 2, y: cb.y + cb.height / 2 };
    const fc = getPathBounds(flipPathAround(compound, cc, "horizontal"));
    expect(fc.x).toBeCloseTo(cb.x, 6);
    expect(fc.width).toBeCloseTo(cb.width, 6);
  });
});

describe("pathIntersectsRect (geometry marquee, Note #4)", () => {
  const arch: VectorPath = {
    id: "arch",
    name: "arch",
    kind: "path",
    anchors: [pt(0, 200, null, { x: 0, y: 60 }), pt(200, 200, { x: 200, y: 60 }, null)],
    closed: false,
    style: { ...createDefaultStyle(), fill: null, stroke: "#000000", strokeWidth: 2 },
    visible: true,
    locked: false
  };

  it("does not select a curved swoosh from empty space under the arc", () => {
    const b = getPathBounds(arch);
    const marquee = { x: 80, y: 150, width: 40, height: 30 };
    expect(marquee.y).toBeGreaterThan(b.y);
    expect(marquee.y + marquee.height).toBeLessThan(b.y + b.height);
    expect(pathIntersectsRect(arch, marquee)).toBe(false);
    expect(hitTestMarquee(marquee, [arch])).toEqual([]);
  });

  it("selects the swoosh when the marquee crosses the arc", () => {
    expect(pathIntersectsRect(arch, { x: 90, y: 80, width: 20, height: 40 })).toBe(true);
    expect(hitTestMarquee({ x: 90, y: 80, width: 20, height: 40 }, [arch])).toEqual(["arch"]);
  });

  it("does not select a diagonal line from a marquee in the empty bbox corner", () => {
    const line: VectorPath = { ...arch, id: "diag", anchors: [pt(0, 0), pt(100, 100)] };
    expect(pathIntersectsRect(line, { x: 60, y: 10, width: 20, height: 20 })).toBe(false);
    expect(pathIntersectsRect(line, { x: 40, y: 40, width: 20, height: 20 })).toBe(true);
  });

  it("selects a solid filled rectangle from a small marquee inside the fill, unless unfilled or outline view", () => {
    const filled = rectPath(0, 0, 100, 100, "#ff0000");
    const small = { x: 40, y: 40, width: 10, height: 10 };
    expect(pathIntersectsRect(filled, small)).toBe(true);
    expect(pathIntersectsRect(filled, small, { outlineView: true })).toBe(false);
    const unfilled = rectPath(0, 0, 100, 100, null);
    expect(pathIntersectsRect(unfilled, small)).toBe(false);
    expect(pathIntersectsRect(unfilled, { x: 95, y: 40, width: 10, height: 10 })).toBe(true);
  });

  it("compound path: marquee touching a secondary subpath selects; marquee inside a hole does not", () => {
    const outer = rectPath(0, 0, 100, 100, "#00ff00");
    outer.subpaths = [[pt(30, 30), pt(70, 30), pt(70, 70), pt(30, 70)]];
    expect(pathIntersectsRect(outer, { x: 66, y: 45, width: 8, height: 8 })).toBe(true);
    expect(pathIntersectsRect(outer, { x: 42, y: 42, width: 12, height: 12 })).toBe(false);

    const { compound, letters } = compoundDraftline();
    const eb = getPathBounds(letters[letters.length - 1]);
    let touched = false;
    for (let y = eb.y; y < eb.y + eb.height && !touched; y += 1) {
      for (let x = eb.x; x < eb.x + eb.width && !touched; x += 1) {
        if (pathIntersectsRect(compound, { x, y, width: 1.5, height: 1.5 })) touched = true;
      }
    }
    expect(touched).toBe(true);
    const d = letters[0];
    const hole = d.subpaths![0];
    const hx = hole.reduce((s, a) => s + a.x, 0) / hole.length;
    const hy = hole.reduce((s, a) => s + a.y, 0) / hole.length;
    expect(pathIntersectsRect(compound, { x: hx - 1, y: hy - 1, width: 2, height: 2 })).toBe(false);
  });
});
