import { describe, expect, it } from "vitest";
import {
  alignPaths,
  buildAlignUnits,
  distributePaths,
  resolveKeyUnit,
  type AlignOp,
  type AlignTarget
} from "../src/core/align";
import { createDefaultStyle } from "../src/core/shapes";
import { getPathBounds, translatePath } from "../src/core/math";
import { makeCompoundPath } from "../src/core/clipping";
import { convertTextToOutlines, createTextPath } from "../src/core/textOutlines";
import type { AnchorPoint, DraftlineDocument, Vec2, VectorPath } from "../src/types/document";

const ART = { width: 1000, height: 800 };
let counter = 0;
function pt(x: number, y: number, inH: Vec2 | null = null, outH: Vec2 | null = null): AnchorPoint {
  counter++;
  return { id: "a_" + counter, x, y, inHandle: inH, outHandle: outH, mode: "corner" };
}
function rect(id: string, x: number, y: number, w: number, h: number, extra: Partial<VectorPath> = {}): VectorPath {
  return {
    id,
    name: id,
    kind: "rect",
    anchors: [pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h)],
    closed: true,
    style: { ...createDefaultStyle(), fill: "#ff0000", stroke: null },
    visible: true,
    locked: false,
    ...extra
  };
}
type B = { minX: number; minY: number; maxX: number; maxY: number };
function b(p: VectorPath): B {
  const r = getPathBounds(p);
  return { minX: r.x, minY: r.y, maxX: r.x + r.width, maxY: r.y + r.height };
}
function union(ps: VectorPath[]): B {
  const bs = ps.map(b);
  return {
    minX: Math.min(...bs.map((x) => x.minX)),
    minY: Math.min(...bs.map((x) => x.minY)),
    maxX: Math.max(...bs.map((x) => x.maxX)),
    maxY: Math.max(...bs.map((x) => x.maxY))
  };
}
const byId = (ps: VectorPath[], id: string) => ps.find((p) => p.id === id)!;
const near = (a: number, e: number) => expect(a).toBeCloseTo(e, 6);

function scene() {
  // A: [100,50]-[180,110]  B: [300,200]-[340,300]  C: [600,120]-[720,150]
  return [rect("A", 100, 50, 80, 60), rect("B", 300, 200, 40, 100), rect("C", 600, 120, 120, 30)];
}
const sel3 = new Set(["A", "B", "C"]);

describe("Align engine", () => {
  const cases: { op: AlignOp; check: (u: B, t: B) => void }[] = [
    { op: "left", check: (u, t) => near(u.minX, t.minX) },
    { op: "centerH", check: (u, t) => near((u.minX + u.maxX) / 2, (t.minX + t.maxX) / 2) },
    { op: "right", check: (u, t) => near(u.maxX, t.maxX) },
    { op: "top", check: (u, t) => near(u.minY, t.minY) },
    { op: "centerV", check: (u, t) => near((u.minY + u.maxY) / 2, (t.minY + t.maxY) / 2) },
    { op: "bottom", check: (u, t) => near(u.maxY, t.maxY) }
  ];

  for (const { op, check } of cases) {
    it(op + ": aligns 3 shapes to the selection bounds", () => {
      const ps = scene();
      const target = union(ps);
      const res = alignPaths(ps, sel3, op, { target: "selection", artboard: ART });
      expect(res.moved).toBe(true);
      for (const p of res.paths) check(b(p), target);
    });

    it(op + ": aligns 3 shapes to the artboard", () => {
      const ps = scene();
      const target = { minX: 0, minY: 0, maxX: ART.width, maxY: ART.height };
      const res = alignPaths(ps, sel3, op, { target: "artboard", artboard: ART });
      for (const p of res.paths) check(b(p), target);
    });

    it(op + ": aligns to the key object, which stays fixed", () => {
      const ps = scene();
      const keyBefore = b(byId(ps, "B"));
      const res = alignPaths(ps, sel3, op, { target: "keyObject", artboard: ART, keyObjectId: "B" });
      expect(b(byId(res.paths, "B"))).toEqual(keyBefore);
      for (const id of ["A", "C"]) check(b(byId(res.paths, id)), keyBefore);
    });
  }

  it("key object defaults to the last selected unit (selection order)", () => {
    const ps = scene();
    const units = buildAlignUnits(ps, sel3);
    expect(resolveKeyUnit(units, null, ["C", "A", "B"])!.selectedIds).toEqual(["B"]);
    expect(resolveKeyUnit(units, null, ["B", "C"])!.selectedIds).toEqual(["C"]);
    expect(resolveKeyUnit(units, "A", ["B", "C"])!.selectedIds).toEqual(["A"]);
    const res = alignPaths(ps, sel3, "top", { target: "keyObject", artboard: ART, selectionOrder: ["C", "A", "B"] });
    near(b(byId(res.paths, "B")).minY, 200);
    near(b(byId(res.paths, "A")).minY, 200);
    near(b(byId(res.paths, "C")).minY, 200);
  });

  it("single object in selection mode aligns to the artboard", () => {
    const ps = scene();
    let res = alignPaths(ps, new Set(["A"]), "centerH", { target: "selection", artboard: ART });
    let a = b(byId(res.paths, "A"));
    near((a.minX + a.maxX) / 2, 500);
    res = alignPaths(res.paths, new Set(["A"]), "centerV", { target: "selection", artboard: ART });
    a = b(byId(res.paths, "A"));
    near((a.minY + a.maxY) / 2, 400);
    // untouched others
    expect(b(byId(res.paths, "B"))).toEqual(b(ps[1]));
  });

  it("no-op alignment reports moved=false and returns the same array", () => {
    const ps = scene();
    const aligned = alignPaths(ps, sel3, "top", { target: "selection", artboard: ART }).paths;
    const again = alignPaths(aligned, sel3, "top", { target: "selection", artboard: ART });
    expect(again.moved).toBe(false);
    expect(again.paths).toBe(aligned);
  });

  it("group-aware: grouped shapes move together and keep relative offsets", () => {
    const ps = [
      rect("G1", 100, 100, 50, 50, { groupIds: ["grp1"] }),
      rect("G2", 200, 160, 50, 50, { groupIds: ["grp1"] }),
      rect("X", 500, 400, 30, 30)
    ];
    const units = buildAlignUnits(ps, new Set(["G1", "G2", "X"]));
    expect(units.length).toBe(2);
    const res = alignPaths(ps, new Set(["G1", "G2", "X"]), "left", { target: "selection", artboard: ART });
    const g1 = b(byId(res.paths, "G1"));
    const g2 = b(byId(res.paths, "G2"));
    near(g1.minX, 100);
    near(g2.minX, 200); // moved by the same dx (0) as G1, relative offset preserved
    near(b(byId(res.paths, "X")).minX, 100);
    const res2 = alignPaths(ps, new Set(["G1", "G2", "X"]), "top", { target: "selection", artboard: ART });
    near(b(byId(res2.paths, "G1")).minY, 100);
    near(b(byId(res2.paths, "G2")).minY - b(byId(res2.paths, "G1")).minY, 60);
    near(b(byId(res2.paths, "X")).minY, 100);
  });

  it("group-aware: a partially selected group still moves as a whole unit", () => {
    const ps = [
      rect("G1", 100, 100, 50, 50, { groupIds: ["grp1"] }),
      rect("G2", 200, 160, 50, 50, { groupIds: ["grp1"] })
    ];
    const units = buildAlignUnits(ps, new Set(["G1"]));
    expect(units.length).toBe(1);
    expect(units[0].pathIds).toEqual(["G1", "G2"]);
    const res = alignPaths(ps, new Set(["G1"]), "right", { target: "selection", artboard: ART });
    near(b(byId(res.paths, "G2")).maxX, ART.width);
    near(b(byId(res.paths, "G1")).minX, ART.width - 150);
  });

  it("clipping mask groups count as one unit", () => {
    const ps = [
      rect("M", 10, 10, 50, 50, { clipGroupId: "clip1", isClipMask: true }),
      rect("K", 30, 30, 80, 20, { clipGroupId: "clip1" }),
      rect("X", 400, 400, 10, 10)
    ];
    expect(buildAlignUnits(ps, new Set(["M", "K", "X"])).length).toBe(2);
  });

  it("locked selected objects are ignored", () => {
    const ps = [rect("A", 100, 50, 80, 60), rect("L", 300, 200, 40, 100, { locked: true })];
    const units = buildAlignUnits(ps, new Set(["A", "L"]));
    expect(units.length).toBe(1);
  });

  it("compound path: moves main anchors, all subpaths and their handles", () => {
    const t = createTextPath(100, 100, createDefaultStyle(), { content: "DRAFTLINE" });
    const letters = convertTextToOutlines(t);
    const doc: DraftlineDocument = { version: 1, name: "x", artboard: ART as never, paths: letters };
    const compound = makeCompoundPath(doc, new Set(letters.map((l) => l.id))).doc.paths[0];
    expect(compound.subpaths && compound.subpaths.length).toBeGreaterThan(0);
    // give a subpath explicit handles to verify handle translation
    const withHandles: VectorPath = {
      ...compound,
      subpaths: compound.subpaths!.map((sp, i) =>
        i === 0 ? sp.map((a, j) => (j === 0 ? { ...a, outHandle: { x: a.x + 5, y: a.y + 5 } } : a)) : sp
      )
    };
    const before = b(withHandles);
    const res = alignPaths([withHandles], new Set([withHandles.id]), "left", { target: "artboard", artboard: ART });
    const after = res.paths[0];
    const dx = -before.minX;
    near(b(after).minX, 0);
    near(b(after).minY, before.minY);
    after.anchors.forEach((a, i) => near(a.x - withHandles.anchors[i].x, dx));
    after.subpaths!.forEach((sp, si) =>
      sp.forEach((a, i) => {
        const o = withHandles.subpaths![si][i];
        near(a.x - o.x, dx);
        near(a.y - o.y, 0);
        if (o.outHandle) {
          near(a.outHandle!.x - o.outHandle.x, dx);
          near(a.outHandle!.y - o.outHandle.y, 0);
        }
      })
    );
    expect(after.subpaths![0][0].outHandle).toBeTruthy();
  });

  it("moves mesh nodes and live text position with the object", () => {
    const meshRect = rect("M", 100, 100, 50, 50, {
      mesh: { rows: 2, cols: 2, nodes: [
        { id: "n1", x: 100, y: 100, color: "#fff" },
        { id: "n2", x: 150, y: 100, color: "#fff" },
        { id: "n3", x: 100, y: 150, color: "#fff" },
        { id: "n4", x: 150, y: 150, color: "#fff" }
      ] }
    });
    const res = alignPaths([meshRect], new Set(["M"]), "top", { target: "artboard", artboard: ART });
    expect(res.paths[0].mesh!.nodes[0].y).toBeCloseTo(0, 6);
    const txt = createTextPath(300, 300, createDefaultStyle(), { content: "Hi" });
    const r2 = alignPaths([txt], new Set([txt.id]), "left", { target: "artboard", artboard: ART });
    const moved = r2.paths[0];
    near(b(moved).minX, 0);
    near(moved.text!.x - txt.text!.x, -b(txt).minX);
  });
});

describe("Distribute engine", () => {
  // Unequal sizes, unsorted order.
  function dscene() {
    return [
      rect("B", 260, 250, 70, 20),
      rect("A", 50, 40, 30, 90),
      rect("D", 700, 600, 50, 40),
      rect("C", 420, 330, 10, 60)
    ];
  }
  const sel = new Set(["A", "B", "C", "D"]);

  it("centerH spaces centers evenly, outermost fixed", () => {
    const ps = dscene();
    const res = distributePaths(ps, sel, "centerH");
    expect(res.moved).toBe(true);
    const cx = (id: string) => { const x = b(byId(res.paths, id)); return (x.minX + x.maxX) / 2; };
    const a = cx("A"), d = cx("D");
    near(a, (50 + 80) / 2);
    near(d, (700 + 750) / 2);
    near(cx("B") - a, (d - a) / 3);
    near(cx("C") - cx("B"), (d - a) / 3);
    for (const p of ps) near(b(byId(res.paths, p.id)).minY, b(p).minY);
  });

  it("centerV spaces centers evenly, outermost fixed", () => {
    const ps = dscene();
    const res = distributePaths(ps, sel, "centerV");
    const cy = (id: string) => { const x = b(byId(res.paths, id)); return (x.minY + x.maxY) / 2; };
    const a = cy("A"), d = cy("D");
    near(cy("B") - a, (d - a) / 3);
    near(cy("C") - cy("B"), (d - a) / 3);
  });

  it("spaceH makes equal gaps between edges, outermost fixed", () => {
    const ps = dscene();
    const res = distributePaths(ps, sel, "spaceH");
    const g = (id: string) => b(byId(res.paths, id));
    near(g("A").minX, 50);
    near(g("D").maxX, 750);
    const gap1 = g("B").minX - g("A").maxX;
    const gap2 = g("C").minX - g("B").maxX;
    const gap3 = g("D").minX - g("C").maxX;
    near(gap1, gap2);
    near(gap2, gap3);
    const widths = 30 + 70 + 10 + 50;
    near(gap1, (700 - widths) / 3);
  });

  it("spaceV makes equal gaps between edges, outermost fixed", () => {
    const ps = dscene();
    const res = distributePaths(ps, sel, "spaceV");
    const g = (id: string) => b(byId(res.paths, id));
    near(g("A").minY, 40);
    near(g("D").maxY, 640);
    const gap1 = g("B").minY - g("A").maxY;
    const gap2 = g("C").minY - g("B").maxY;
    const gap3 = g("D").minY - g("C").maxY;
    near(gap1, gap2);
    near(gap2, gap3);
  });

  it("requires 3+ units", () => {
    const ps = dscene();
    const res = distributePaths(ps, new Set(["A", "B"]), "spaceH");
    expect(res.moved).toBe(false);
    expect(res.paths).toBe(ps);
  });

  it("distributes groups as single units", () => {
    const ps = [
      rect("G1", 0, 0, 20, 20, { groupIds: ["g"] }),
      rect("G2", 40, 0, 20, 20, { groupIds: ["g"] }),
      rect("X", 100, 50, 10, 10),
      rect("Y", 300, 80, 10, 10)
    ];
    const units = buildAlignUnits(ps, new Set(["G1", "G2", "X", "Y"]));
    expect(units.length).toBe(3);
    const res = distributePaths(ps, new Set(["G1", "G2", "X", "Y"]), "spaceH");
    near(b(byId(res.paths, "G2")).minX - b(byId(res.paths, "G1")).minX, 40);
    const gap1 = b(byId(res.paths, "X")).minX - b(byId(res.paths, "G2")).maxX;
    const gap2 = b(byId(res.paths, "Y")).minX - b(byId(res.paths, "X")).maxX;
    near(gap1, gap2);
  });

  it("translatePath sanity: compound subpaths move", () => {
    const p = rect("P", 0, 0, 10, 10, { subpaths: [[pt(2, 2), pt(4, 2), pt(4, 4)]] });
    const m = translatePath(p, 5, 7);
    expect(m.subpaths![0][0]).toMatchObject({ x: 7, y: 9 });
  });
});

// keep AlignTarget import used
const _t: AlignTarget = "selection";
void _t;
