import { describe, expect, it } from "vitest";
import { applyTransformAgain } from "../src/core/transformAgain";
import { createEmptyDocument } from "../src/core/presets";
import { createDefaultStyle, createRectPath } from "../src/core/shapes";
import { getPathBounds } from "../src/core/math";
import { groupSelectedPaths } from "../src/core/grouping";

describe("Ctrl+D Transform Again & Alt-drag duplicate step-and-repeat", () => {
  it("duplicates and shifts on step-and-repeat after an Alt-drag duplicate", () => {
    const doc = createEmptyDocument();
    const r = createRectPath(100, 100, 50, 50, createDefaultStyle());
    doc.paths.push(r);

    const step1 = applyTransformAgain(doc, new Set([r.id]), {
      kind: "move",
      dx: 60,
      dy: 0,
      duplicate: true
    });
    expect(step1).not.toBeNull();
    expect(step1!.doc.paths).toHaveLength(2);
    const clone1 = step1!.doc.paths[1];
    expect(getPathBounds(clone1)!.x).toBeCloseTo(160, 5);

    const step2 = applyTransformAgain(step1!.doc, step1!.selectedPathIds, {
      kind: "move",
      dx: 60,
      dy: 0,
      duplicate: true
    });
    expect(step2!.doc.paths).toHaveLength(3);
    expect(getPathBounds(step2!.doc.paths[2])!.x).toBeCloseTo(220, 5);
  });

  it("repeats a regular move, scale, or rotation without duplicating", () => {
    const doc = createEmptyDocument();
    const r = createRectPath(100, 100, 100, 50, createDefaultStyle());
    doc.paths.push(r);

    const moved = applyTransformAgain(doc, new Set([r.id]), {
      kind: "move",
      dx: 25,
      dy: -10,
      duplicate: false
    })!;
    expect(moved.doc.paths).toHaveLength(1);
    expect(getPathBounds(moved.doc.paths[0])!.x).toBeCloseTo(125, 5);
    expect(getPathBounds(moved.doc.paths[0])!.y).toBeCloseTo(90, 5);

    const scaled = applyTransformAgain(moved.doc, moved.selectedPathIds, {
      kind: "scale",
      sx: 2,
      sy: 0.5,
      duplicate: false
    })!;
    expect(getPathBounds(scaled.doc.paths[0])!.width).toBeCloseTo(200, 5);
    expect(getPathBounds(scaled.doc.paths[0])!.height).toBeCloseTo(25, 5);

    const rotated = applyTransformAgain(scaled.doc, scaled.selectedPathIds, {
      kind: "rotate",
      angle: Math.PI / 2,
      duplicate: false
    })!;
    expect(getPathBounds(rotated.doc.paths[0])!.width).toBeCloseTo(25, 4);
    expect(getPathBounds(rotated.doc.paths[0])!.height).toBeCloseTo(200, 4);
  });

  it("falls back to a 0.25 in (24 px) offset duplicate when no lastTransform exists and remaps group IDs", () => {
    const doc = createEmptyDocument();
    const a = createRectPath(10, 10, 40, 40, createDefaultStyle());
    const b = createRectPath(60, 10, 40, 40, createDefaultStyle());
    doc.paths.push(a, b);
    const grouped = groupSelectedPaths(doc, new Set([a.id, b.id]));

    const dup = applyTransformAgain(grouped.doc, grouped.memberIds, null)!;
    expect(dup.doc.paths).toHaveLength(4);
    const origGid = dup.doc.paths[0].groupIds![0];
    const cloneGid = dup.doc.paths[2].groupIds![0];
    expect(cloneGid).toBeTruthy();
    expect(cloneGid).not.toBe(origGid);
    expect(dup.doc.paths[3].groupIds![0]).toBe(cloneGid);
    expect(getPathBounds(dup.doc.paths[2])!.x).toBeCloseTo(34, 5);
  });
});
