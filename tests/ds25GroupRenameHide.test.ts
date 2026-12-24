import { describe, expect, it } from "vitest";
import {
  buildLayerTree,
  hideSelectedPaths,
  renameGroupInDocument,
  showAllHiddenPaths,
  type LayerGroupNode
} from "../src/core/layersTree";
import { createHistory, pushHistory, redoHistory, undoHistory } from "../src/core/history";
import { deserializeProjectJson, serializeProjectJson } from "../src/core/serializer";
import { exportDocumentToPdf, importPdfBytes } from "../src/core/pdf";
import { createStarterDocument } from "../src/core/presets";
import type { DraftlineDocument } from "../src/types/document";

function starterGroup(): { doc: DraftlineDocument; node: LayerGroupNode } {
  const doc = createStarterDocument();
  const node = buildLayerTree(doc.paths).find((n): n is LayerGroupNode => n.kind === "group");
  if (!node) throw new Error("starter document has no group folder");
  return { doc, node };
}

function groupName(doc: DraftlineDocument, gid: string): string | undefined {
  const n = buildLayerTree(doc.paths, doc.groupNames).find(
    (x): x is LayerGroupNode => x.kind === "group" && x.groupId === gid
  );
  return n?.name;
}

describe("DS-25 group folder rename", () => {
  it("starter group shows the inferred name LUMINA Logo", () => {
    const { doc, node } = starterGroup();
    expect(groupName(doc, node.groupId)).toBe("LUMINA Logo");
  });

  it("renameGroup stores a trimmed custom name used by buildLayerTree", () => {
    const { doc, node } = starterGroup();
    const renamed = renameGroupInDocument(doc, node.groupId, "  Brand Mark  ");
    expect(renamed.groupNames?.[node.groupId]).toBe("Brand Mark");
    expect(groupName(renamed, node.groupId)).toBe("Brand Mark");
    // Original document is untouched (immutable update)
    expect(doc.groupNames).toBeUndefined();
  });

  it("blank name removes the custom name and falls back to the inferred name", () => {
    const { doc, node } = starterGroup();
    const renamed = renameGroupInDocument(doc, node.groupId, "Brand Mark");
    const reset = renameGroupInDocument(renamed, node.groupId, "   ");
    expect(reset.groupNames?.[node.groupId]).toBeUndefined();
    expect(groupName(reset, node.groupId)).toBe("LUMINA Logo");
    // Blank on a group without a custom name is a no-op
    expect(renameGroupInDocument(doc, node.groupId, "")).toBe(doc);
  });

  it("undo/redo through history snapshots restores and reapplies the custom name", () => {
    const { doc, node } = starterGroup();
    let h = createHistory(doc);
    h = pushHistory(h, renameGroupInDocument(h.present, node.groupId, "Brand Mark"));
    expect(groupName(h.present, node.groupId)).toBe("Brand Mark");
    h = undoHistory(h);
    expect(groupName(h.present, node.groupId)).toBe("LUMINA Logo");
    h = redoHistory(h);
    expect(groupName(h.present, node.groupId)).toBe("Brand Mark");
  });

  it("custom group name survives JSON serialize/deserialize round-trip", () => {
    const { doc, node } = starterGroup();
    const renamed = renameGroupInDocument(doc, node.groupId, "Brand Mark");
    const loaded = deserializeProjectJson(serializeProjectJson(renamed));
    expect(loaded.groupNames?.[node.groupId]).toBe("Brand Mark");
    expect(groupName(loaded, node.groupId)).toBe("Brand Mark");
  });

  it("custom group name survives the embedded LUMINA PDF round-trip", async () => {
    const { doc, node } = starterGroup();
    const renamed = renameGroupInDocument(doc, node.groupId, "Brand Mark");
    const pdfBytes = exportDocumentToPdf(renamed, { embedProject: true });
    const res = await importPdfBytes(pdfBytes, "brand.pdf");
    const loaded = (res as { doc?: DraftlineDocument }).doc ?? (res as unknown as DraftlineDocument);
    expect(loaded.groupNames?.[node.groupId]).toBe("Brand Mark");
  });
});

describe("DS-25 hide selection / show all", () => {
  it("hideSelectedPaths hides and reports only the selected visible paths", () => {
    const doc = createStarterDocument();
    const ids = new Set([doc.paths[0].id, doc.paths[1].id]);
    const res = hideSelectedPaths(doc, ids);
    expect(res).not.toBeNull();
    expect(res!.hiddenIds.size).toBe(2);
    expect(res!.doc.paths.filter((p) => !p.visible).map((p) => p.id).sort()).toEqual([...ids].sort());
    // Nothing selected -> null (no history entry)
    expect(hideSelectedPaths(doc, new Set())).toBeNull();
    // Already hidden selection -> null
    expect(hideSelectedPaths(res!.doc, ids)).toBeNull();
  });

  it("showAllHiddenPaths unhides everything and returns null when nothing is hidden", () => {
    const doc = createStarterDocument();
    expect(showAllHiddenPaths(doc)).toBeNull();
    const hidden = hideSelectedPaths(doc, new Set(doc.paths.map((p) => p.id)))!;
    expect(hidden.doc.paths.every((p) => !p.visible)).toBe(true);
    const shown = showAllHiddenPaths(hidden.doc)!;
    expect(shown.count).toBe(doc.paths.length);
    expect(shown.doc.paths.every((p) => p.visible)).toBe(true);
  });

  it("undo/redo through history snapshots for hide and show all", () => {
    const doc = createStarterDocument();
    const ids = new Set([doc.paths[0].id]);
    let h = createHistory(doc);
    h = pushHistory(h, hideSelectedPaths(h.present, ids)!.doc);
    expect(h.present.paths[0].visible).toBe(false);
    h = undoHistory(h);
    expect(h.present.paths[0].visible).toBe(true);
    h = redoHistory(h);
    expect(h.present.paths[0].visible).toBe(false);
    h = pushHistory(h, showAllHiddenPaths(h.present)!.doc);
    expect(h.present.paths[0].visible).toBe(true);
    h = undoHistory(h);
    expect(h.present.paths[0].visible).toBe(false);
    h = redoHistory(h);
    expect(h.present.paths[0].visible).toBe(true);
  });
});
