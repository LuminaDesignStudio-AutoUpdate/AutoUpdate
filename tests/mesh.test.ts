import { describe, expect, it } from "vitest";
import { createDefaultStyle, createRectPath } from "../src/core/shapes";
import {
  addMeshCol,
  addMeshRow,
  createGradientMesh,
  hitTestMeshNode,
  insertMeshSplitAtPoint,
  moveMeshNode,
  setMeshNodeColors
} from "../src/core/mesh";
import { translatePath } from "../src/core/math";

describe("Gradient Mesh Core", () => {
  it("initializes 3x3 mesh, moves/recolors nodes, and subdivides rows & cols", () => {
    const rect = createRectPath(100, 100, 200, 160, {
      ...createDefaultStyle(),
      fill: "#a855f7"
    });
    const mesh = createGradientMesh(rect, 3, 3);
    expect(mesh.rows).toBe(3);
    expect(mesh.cols).toBe(3);
    expect(mesh.nodes.length).toBe(9);

    const centerNode = mesh.nodes[4];
    expect(centerNode.x).toBeCloseTo(200, 3);
    expect(centerNode.y).toBeCloseTo(180, 3);

    const withMesh = { ...rect, mesh };
    const hit = hitTestMeshNode({ x: 202, y: 181 }, withMesh, 10);
    expect(hit?.id).toBe(centerNode.id);

    const moved = moveMeshNode(mesh, centerNode.id, 225, 195);
    expect(moved.nodes[4].x).toBe(225);
    expect(moved.nodes[4].y).toBe(195);

    const colored = setMeshNodeColors(moved, new Set([centerNode.id]), "#2ef2d6");
    expect(colored.nodes[4].color).toBe("#2ef2d6");

    const withRow = addMeshRow(colored);
    expect(withRow.rows).toBe(4);
    expect(withRow.nodes.length).toBe(12);

    const withCol = addMeshCol(withRow);
    expect(withCol.cols).toBe(4);
    expect(withCol.nodes.length).toBe(16);

    const split = insertMeshSplitAtPoint(mesh, { x: 150, y: 140 });
    expect(split.rows).toBe(4);
    expect(split.cols).toBe(4);

    // Translating the path moves all mesh nodes with it
    const shifted = translatePath(withMesh, 50, -20);
    expect(shifted.mesh?.nodes[4].x).toBeCloseTo(250, 3);
    expect(shifted.mesh?.nodes[4].y).toBeCloseTo(160, 3);
  });
});
