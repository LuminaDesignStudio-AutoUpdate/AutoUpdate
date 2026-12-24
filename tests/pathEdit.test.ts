import { describe, expect, it } from "vitest";
import { hitTestDirectSelect } from "../src/core/hitTest";
import {
  anchorsInMarquee,
  beginSegmentBend,
  bendSegment,
  deleteSelectedAnchors,
  dragAnchorHandle,
  makeAnchorCorner,
  pullSymmetricHandles,
  retractHandle,
  toggleAnchor,
  toggleAnchorsSmoothCorner,
  translateSelectedAnchors,
  unionAnchors,
  anchorKey
} from "../src/core/pathEdit";
import { evalCubic } from "../src/core/math";
import { createDefaultStyle, createEllipsePath, createRectPath } from "../src/core/shapes";
import type { AnchorPoint, DraftlineDocument, VectorPath } from "../src/types/document";

const style = createDefaultStyle();

function docOf(...paths: VectorPath[]): DraftlineDocument {
  return {
    version: 1,
    name: "t",
    artboard: {
      id: "a",
      name: "a",
      presetId: "logo-square",
      width: 1000,
      height: 1000,
      dpi: 72,
      unit: "in",
      background: "#ffffff"
    },
    paths
  };
}

function anchor(id: string, x: number, y: number, inH: [number, number] | null, outH: [number, number] | null, mode: AnchorPoint["mode"]): AnchorPoint {
  return {
    id,
    x,
    y,
    inHandle: inH ? { x: inH[0], y: inH[1] } : null,
    outHandle: outH ? { x: outH[0], y: outH[1] } : null,
    mode
  };
}

/** Open curve: A(0,0) -- smooth B(100,0) -- C(200,0). B has handles at (70,-40) and (130,40). */
function curvePath(): VectorPath {
  return {
    id: "curve",
    name: "curve",
    kind: "path",
    closed: false,
    style,
    visible: true,
    locked: false,
    anchors: [
      anchor("A", 0, 0, null, [30, -40], "corner"),
      anchor("B", 100, 0, [70, -40], [130, 40], "symmetric"),
      anchor("C", 200, 0, [170, 40], null, "corner")
    ]
  };
}

const get = (doc: DraftlineDocument, pid: string, aid: string) =>
  doc.paths.find((p) => p.id === pid)!.anchors.find((a) => a.id === aid)!;

describe("Direct Select handle hit-testing", () => {
  it("gives handle tips priority over anchors with a generous radius", () => {
    const p = curvePath();
    const sel = new Set([p.id]);
    const keys = new Set([anchorKey(p.id, "B")]);
    // 10 world units from the out handle tip (within 12px handle radius), far from anchors
    const hit = hitTestDirectSelect({ x: 140, y: 40 }, [p], sel, 9, {
      handleAnchorKeys: keys,
      handleTolerance: 12
    });
    expect(hit).toEqual({ kind: "handle", pathId: p.id, anchorId: "B", handle: "out" });
  });

  it("prefers a handle tip even when it is close to another anchor", () => {
    const p = curvePath();
    // Move C next to B's out handle
    p.anchors[2] = { ...p.anchors[2], x: 133, y: 43 };
    const hit = hitTestDirectSelect({ x: 131, y: 41 }, [p], new Set([p.id]), 9, {
      handleAnchorKeys: new Set([anchorKey(p.id, "B")]),
      handleTolerance: 12
    });
    expect(hit?.kind).toBe("handle");
  });

  it("does not hit handles that are not displayed", () => {
    const p = curvePath();
    const hit = hitTestDirectSelect({ x: 130, y: 40 }, [p], new Set([p.id]), 9, {
      handleAnchorKeys: new Set(),
      handleTolerance: 12
    });
    expect(hit?.kind).not.toBe("handle");
  });

  it("hits anchors when no handle is nearby", () => {
    const p = curvePath();
    const hit = hitTestDirectSelect({ x: 102, y: 3 }, [p], new Set([p.id]), 9, {
      handleAnchorKeys: new Set([anchorKey(p.id, "B")]),
      handleTolerance: 12
    });
    expect(hit).toEqual({ kind: "anchor", pathId: p.id, anchorId: "B" });
  });
});

describe("Direct Select handle dragging", () => {
  it("keeps symmetric anchors symmetric on a normal drag", () => {
    const doc = docOf(curvePath());
    const next = dragAnchorHandle(doc, "curve", "B", "out", { x: 100, y: 60 }, {
      alt: false,
      retractDist: 5
    });
    const b = get(next, "curve", "B");
    expect(b.outHandle).toEqual({ x: 100, y: 60 });
    expect(b.inHandle!.x).toBeCloseTo(100);
    expect(b.inHandle!.y).toBeCloseTo(-60);
    expect(b.mode).toBe("symmetric");
  });

  it("Alt-drag breaks symmetry and moves only the dragged handle", () => {
    const doc = docOf(curvePath());
    const next = dragAnchorHandle(doc, "curve", "B", "out", { x: 150, y: 10 }, {
      alt: true,
      retractDist: 5
    });
    const b = get(next, "curve", "B");
    expect(b.mode).toBe("corner");
    expect(b.outHandle).toEqual({ x: 150, y: 10 });
    expect(b.inHandle).toEqual({ x: 70, y: -40 });
  });

  it("corner anchors move only the dragged handle", () => {
    const p = curvePath();
    p.anchors[1] = { ...p.anchors[1], mode: "corner" };
    const next = dragAnchorHandle(docOf(p), "curve", "B", "in", { x: 60, y: -10 }, {
      alt: false,
      retractDist: 5
    });
    const b = get(next, "curve", "B");
    expect(b.inHandle).toEqual({ x: 60, y: -10 });
    expect(b.outHandle).toEqual({ x: 130, y: 40 });
  });

  it("retracts a handle dragged onto its anchor", () => {
    const doc = docOf(curvePath());
    const next = dragAnchorHandle(doc, "curve", "B", "out", { x: 103, y: 2 }, {
      alt: true,
      retractDist: 5
    });
    const b = get(next, "curve", "B");
    expect(b.outHandle).toBeNull();
    expect(b.inHandle).toEqual({ x: 70, y: -40 });
  });

  it("Delete on a selected handle retracts just that handle", () => {
    const doc = docOf(curvePath());
    const next = retractHandle(doc, { pathId: "curve", anchorId: "B", handle: "in" });
    const b = get(next, "curve", "B");
    expect(b.inHandle).toBeNull();
    expect(b.outHandle).toEqual({ x: 130, y: 40 });
    expect(b.x).toBe(100);
  });
});

describe("Anchor Point tool", () => {
  it("click converts a smooth anchor to a sharp corner", () => {
    const next = makeAnchorCorner(docOf(curvePath()), "curve", "B");
    const b = get(next, "curve", "B");
    expect(b.mode).toBe("corner");
    expect(b.inHandle).toBeNull();
    expect(b.outHandle).toBeNull();
  });

  it("drag on an anchor pulls out symmetric handles", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    const id = rect.anchors[1].id;
    const next = pullSymmetricHandles(docOf(rect), rect.id, id, { x: 130, y: 20 });
    const a = get(next, rect.id, id);
    expect(a.mode).toBe("symmetric");
    expect(a.outHandle).toEqual({ x: 130, y: 20 });
    expect(a.inHandle).toEqual({ x: 70, y: -20 });
  });

  it("drag on a single handle makes a cusp without Alt", () => {
    const next = dragAnchorHandle(docOf(curvePath()), "curve", "B", "in", { x: 80, y: -70 }, {
      alt: false,
      retractDist: 0,
      forceIndependent: true
    });
    const b = get(next, "curve", "B");
    expect(b.mode).toBe("corner");
    expect(b.inHandle).toEqual({ x: 80, y: -70 });
    expect(b.outHandle).toEqual({ x: 130, y: 40 });
  });

  it("drag on a straight segment bends it into a curve that follows the pointer", () => {
    const line: VectorPath = {
      id: "line",
      name: "line",
      kind: "path",
      closed: false,
      style,
      visible: true,
      locked: false,
      anchors: [anchor("L0", 0, 0, null, null, "corner"), anchor("L1", 300, 0, null, null, "corner")]
    };
    const doc = docOf(line);
    const begun = beginSegmentBend(doc, {
      pathId: "line",
      segIndex: 0,
      t: 0.5,
      point: { x: 150, y: 0 },
      distance: 0
    })!;
    expect(begun).not.toBeNull();
    const bent = bendSegment(begun.state, { x: 150, y: 60 });
    const a0 = bent.paths[0].anchors[0];
    const a1 = bent.paths[0].anchors[1];
    expect(a0.outHandle).not.toBeNull();
    expect(a1.inHandle).not.toBeNull();
    const mid = evalCubic(a0, a0.outHandle!, a1.inHandle!, a1, 0.5);
    expect(mid.x).toBeCloseTo(150);
    expect(mid.y).toBeCloseTo(60);
    // anchors themselves stay put
    expect(a0.y).toBe(0);
    expect(a1.y).toBe(0);
  });

  it("bends an existing curve at an off-center t", () => {
    const doc = docOf(curvePath());
    const begun = beginSegmentBend(doc, {
      pathId: "curve",
      segIndex: 0,
      t: 0.3,
      point: { x: 0, y: 0 },
      distance: 0
    })!;
    const before = begun.state.startPoint;
    const bent = bendSegment(begun.state, { x: before.x + 10, y: before.y + 25 });
    const a = bent.paths[0].anchors[0];
    const b = bent.paths[0].anchors[1];
    const pt = evalCubic(a, a.outHandle!, b.inHandle!, b, 0.3);
    expect(pt.x).toBeCloseTo(before.x + 10);
    expect(pt.y).toBeCloseTo(before.y + 25);
  });
});

describe("Direct Select marquee multi-anchor selection", () => {
  it("selects every anchor inside the marquee across visible unlocked paths", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    const hidden = { ...createRectPath(10, 10, 20, 20, style), id: "hidden", visible: false };
    const locked = { ...createRectPath(10, 10, 20, 20, style), id: "locked", locked: true };
    const hits = anchorsInMarquee({ x: -10, y: -10, width: 120, height: 30 }, [rect, hidden, locked]);
    expect(hits).toHaveLength(2);
    expect(hits.every((h) => h.pathId === rect.id)).toBe(true);
    // reversed drag direction works too
    expect(anchorsInMarquee({ x: 110, y: 20, width: -120, height: -30 }, [rect])).toHaveLength(2);
  });

  it("shift-click toggles and shift-marquee unions", () => {
    const a = { pathId: "p", anchorId: "1" };
    const b = { pathId: "p", anchorId: "2" };
    expect(toggleAnchor([a], b)).toEqual([a, b]);
    expect(toggleAnchor([a, b], a)).toEqual([b]);
    expect(unionAnchors([a], [a, b])).toEqual([a, b]);
  });

  it("moves all selected anchors and their handles together", () => {
    const p = curvePath();
    const refs = [
      { pathId: p.id, anchorId: "A" },
      { pathId: p.id, anchorId: "B" }
    ];
    const next = translateSelectedAnchors(docOf(p), refs, 10, 5);
    const A = get(next, p.id, "A");
    const B = get(next, p.id, "B");
    const C = get(next, p.id, "C");
    expect([A.x, A.y]).toEqual([10, 5]);
    expect(A.outHandle).toEqual({ x: 40, y: -35 });
    expect([B.x, B.y]).toEqual([110, 5]);
    expect(B.inHandle).toEqual({ x: 80, y: -35 });
    expect(B.outHandle).toEqual({ x: 140, y: 45 });
    expect([C.x, C.y]).toEqual([200, 0]);
  });

  it("deletes all selected anchors and removes paths left with fewer than 2 anchors", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    const tri: VectorPath = {
      ...createRectPath(200, 0, 50, 50, style),
      id: "tri",
      anchors: createRectPath(200, 0, 50, 50, style).anchors.slice(0, 3)
    };
    const refs = [
      { pathId: rect.id, anchorId: rect.anchors[0].id },
      { pathId: "tri", anchorId: tri.anchors[0].id },
      { pathId: "tri", anchorId: tri.anchors[1].id }
    ];
    const next = deleteSelectedAnchors(docOf(rect, tri), refs);
    expect(next.paths).toHaveLength(1);
    expect(next.paths[0].anchors).toHaveLength(3);
  });

  it("Smooth/Corner applies to all selected anchors", () => {
    const rect = createRectPath(0, 0, 100, 100, style);
    const refs = rect.anchors.map((a) => ({ pathId: rect.id, anchorId: a.id }));
    const smoothed = toggleAnchorsSmoothCorner(docOf(rect), refs);
    for (const a of smoothed.paths[0].anchors) {
      expect(a.mode).toBe("smooth");
      expect(a.inHandle).not.toBeNull();
      expect(a.outHandle).not.toBeNull();
    }
    const cornered = toggleAnchorsSmoothCorner(smoothed, refs);
    for (const a of cornered.paths[0].anchors) {
      expect(a.mode).toBe("corner");
      expect(a.inHandle).toBeNull();
    }
  });
});

describe("ellipse sanity", () => {
  it("ellipse anchors are smooth, so not corner-widget candidates", () => {
    const e = createEllipsePath(0, 0, 100, 100, style);
    expect(e.anchors.some((a) => a.outHandle)).toBe(true);
  });
});
