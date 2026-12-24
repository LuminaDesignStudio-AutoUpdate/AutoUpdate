import { describe, expect, it } from "vitest";
import {
  canGroupSelection,
  canUngroupSelection,
  expandSelectionToGroups,
  getGroupDepth,
  getTopGroupId,
  groupSelectedPaths,
  ungroupSelectedPaths
} from "../src/core/grouping";
import { createEmptyDocument } from "../src/core/presets";
import { createDefaultStyle, createRectPath } from "../src/core/shapes";

describe("Grouping & nested groups", () => {
  it("groups 2+ paths and expands Select-tool clicks to the full top-level group", () => {
    const doc = createEmptyDocument();
    const a = createRectPath(0, 0, 50, 50, createDefaultStyle(), "A");
    const b = createRectPath(60, 0, 50, 50, createDefaultStyle(), "B");
    const c = createRectPath(120, 0, 50, 50, createDefaultStyle(), "C");
    doc.paths.push(a, b, c);

    expect(canGroupSelection(doc.paths, new Set([a.id]))).toBe(false);
    expect(canGroupSelection(doc.paths, new Set([a.id, b.id]))).toBe(true);

    const g1 = groupSelectedPaths(doc, new Set([a.id, b.id]));
    expect(g1.groupId).toBeTruthy();
    expect(getTopGroupId(g1.doc.paths[0])).toBe(g1.groupId);
    expect(getTopGroupId(g1.doc.paths[1])).toBe(g1.groupId);
    expect(getTopGroupId(g1.doc.paths[2])).toBeNull();

    // Clicking A in Select mode expands to {A, B}
    const expanded = expandSelectionToGroups(g1.doc.paths, [a.id]);
    expect(expanded.has(a.id)).toBe(true);
    expect(expanded.has(b.id)).toBe(true);
    expect(expanded.has(c.id)).toBe(false);

    // Already one single group -> cannot re-group the exact same set
    expect(canGroupSelection(g1.doc.paths, expanded)).toBe(false);
    expect(canUngroupSelection(g1.doc.paths, expanded)).toBe(true);
  });

  it("supports nested grouping and ungroups outermost layer first", () => {
    const doc = createEmptyDocument();
    const a = createRectPath(0, 0, 40, 40, createDefaultStyle(), "A");
    const b = createRectPath(50, 0, 40, 40, createDefaultStyle(), "B");
    const c = createRectPath(100, 0, 40, 40, createDefaultStyle(), "C");
    doc.paths.push(a, b, c);

    const inner = groupSelectedPaths(doc, new Set([a.id, b.id]));
    const outer = groupSelectedPaths(inner.doc, new Set([a.id, c.id]));

    expect(outer.groupId).toBeTruthy();
    expect(getGroupDepth(outer.doc.paths[0])).toBe(2);
    expect(getGroupDepth(outer.doc.paths[1])).toBe(2);
    expect(getGroupDepth(outer.doc.paths[2])).toBe(1);

    // Ungroup outermost -> A & B remain in inner group, C is ungrouped
    const u1 = ungroupSelectedPaths(outer.doc, new Set([a.id]));
    expect(u1.ungrouped).toBe(true);
    expect(getTopGroupId(u1.doc.paths[0])).toBe(inner.groupId);
    expect(getTopGroupId(u1.doc.paths[1])).toBe(inner.groupId);
    expect(getTopGroupId(u1.doc.paths[2])).toBeNull();

    // Ungroup inner -> all ungrouped
    const u2 = ungroupSelectedPaths(u1.doc, new Set([a.id]));
    expect(u2.ungrouped).toBe(true);
    expect(u2.doc.paths.every((p) => getGroupDepth(p) === 0)).toBe(true);
  });
});
