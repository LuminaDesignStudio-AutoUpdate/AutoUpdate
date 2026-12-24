import { describe, expect, it } from "vitest";
import { evalCubic, getPathSegments } from "../src/core/math";
import { insertAnchorOnSegment, removeAnchorById, subdivideCubic } from "../src/core/pathEdit";
import { createEmptyDocument } from "../src/core/presets";
import { createDefaultStyle, createEllipsePath, createRectPath } from "../src/core/shapes";

describe("Smart Pen: de Casteljau subdivision & anchor removal", () => {
  it("subdivides any cubic Bezier with < 1e-6 geometric error across t in [0, 1]", () => {
    const p0 = { x: 10, y: 20 };
    const p1 = { x: 85, y: 190 };
    const p2 = { x: 240, y: -40 };
    const p3 = { x: 310, y: 130 };

    for (const splitT of [0.15, 0.37, 0.5, 0.82]) {
      const { left, right } = subdivideCubic(p0, p1, p2, p3, splitT);
      // Sample 20 points on the left half and 20 points on the right half
      for (let i = 0; i <= 20; i++) {
        const u = i / 20;
        const origL = evalCubic(p0, p1, p2, p3, u * splitT);
        const subL = evalCubic(left[0], left[1], left[2], left[3], u);
        expect(Math.hypot(origL.x - subL.x, origL.y - subL.y)).toBeLessThan(1e-6);

        const origR = evalCubic(p0, p1, p2, p3, splitT + u * (1 - splitT));
        const subR = evalCubic(right[0], right[1], right[2], right[3], u);
        expect(Math.hypot(origR.x - subR.x, origR.y - subR.y)).toBeLessThan(1e-6);
      }
    }
  });

  it("inserts an anchor onto a curved ellipse segment without distorting the curve", () => {
    const doc = createEmptyDocument();
    const ellipse = createEllipsePath(100, 100, 200, 140, createDefaultStyle());
    doc.paths.push(ellipse);

    const origSeg = getPathSegments(ellipse)[0];
    const res = insertAnchorOnSegment(doc, ellipse.id, 0, 0.4);
    expect(res).not.toBeNull();
    const updated = res!.doc.paths[0];
    expect(updated.anchors).toHaveLength(5);

    const segs = getPathSegments(updated);
    const s0 = segs[0];
    const s1 = segs[1];

    // Check left and right segments match original segment
    for (let i = 0; i <= 10; i++) {
      const u = i / 10;
      const expectedL = evalCubic(origSeg.p0, origSeg.p1, origSeg.p2, origSeg.p3, u * 0.4);
      const actualL = evalCubic(s0.p0, s0.p1, s0.p2, s0.p3, u);
      expect(Math.hypot(expectedL.x - actualL.x, expectedL.y - actualL.y)).toBeLessThan(1e-6);

      const expectedR = evalCubic(origSeg.p0, origSeg.p1, origSeg.p2, origSeg.p3, 0.4 + u * 0.6);
      const actualR = evalCubic(s1.p0, s1.p1, s1.p2, s1.p3, u);
      expect(Math.hypot(expectedR.x - actualR.x, expectedR.y - actualR.y)).toBeLessThan(1e-6);
    }
  });

  it("inserts a sharp corner anchor on a straight segment", () => {
    const doc = createEmptyDocument();
    const rect = createRectPath(0, 0, 100, 100, createDefaultStyle());
    doc.paths.push(rect);

    const res = insertAnchorOnSegment(doc, rect.id, 0, 0.5);
    expect(res).not.toBeNull();
    const inserted = res!.doc.paths[0].anchors[1];
    expect(inserted.x).toBeCloseTo(50, 6);
    expect(inserted.y).toBeCloseTo(0, 6);
    expect(inserted.inHandle).toBeNull();
    expect(inserted.outHandle).toBeNull();
  });

  it("removes an anchor cleanly and deletes the path if fewer than 2 anchors remain", () => {
    const doc = createEmptyDocument();
    const rect = createRectPath(0, 0, 100, 100, createDefaultStyle());
    doc.paths.push(rect);

    let cur = removeAnchorById(doc, rect.id, rect.anchors[0].id);
    expect(cur.paths[0].anchors).toHaveLength(3);
    cur = removeAnchorById(cur, rect.id, cur.paths[0].anchors[0].id);
    expect(cur.paths[0].anchors).toHaveLength(2);
    cur = removeAnchorById(cur, rect.id, cur.paths[0].anchors[0].id);
    expect(cur.paths).toHaveLength(0);
  });
});
