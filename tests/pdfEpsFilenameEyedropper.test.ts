import { describe, expect, it } from "vitest";
import {
  documentNameFromFileName,
  exportFileName,
  saveFileName,
  stripKnownExtension
} from "../src/core/filename";
import { exportDocumentToPdf, importPdfBytes } from "../src/core/pdf";
import { exportDocumentToEps, importEpsBytes } from "../src/core/eps";
import {
  AI_PROPRIETARY_ERROR,
  detectStreamKind,
  openDocumentFromBytes
} from "../src/bridge/files";
import {
  applyAppearanceToDocument,
  cloneFillGradient,
  copyPathAppearance
} from "../src/core/eyedropper";
import { createEmptyDocument, createStarterDocument } from "../src/core/presets";
import { createEllipsePath, createRectPath } from "../src/core/shapes";
import { createTextPath } from "../src/core/textOutlines";
import { serializeProjectJson } from "../src/core/serializer";
import { createHistory, pushHistory, undoHistory } from "../src/core/history";
import type { FillGradient, VectorPath } from "../src/types/document";

const enc = new TextEncoder();

async function compressDeflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate");
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  void writer.write(copy).then(() => writer.close());
  const reader = cs.readable.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      parts.push(value);
      total += value.length;
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

describe("Filename retention & extensions", () => {
  it("strips compound and vector extensions cleanly", () => {
    expect(stripKnownExtension("shirt-logo.lumina.json")).toBe("shirt-logo");
    expect(stripKnownExtension("legacy.draftline.json")).toBe("legacy");
    expect(stripKnownExtension("badge.JSON")).toBe("badge");
    expect(stripKnownExtension("print-ready.PDF")).toBe("print-ready");
    expect(stripKnownExtension("cutfile.eps")).toBe("cutfile");
    expect(stripKnownExtension("client.ai")).toBe("client");
    expect(stripKnownExtension("web.svg")).toBe("web");
    expect(documentNameFromFileName("C:\\Users\\Kory\\Designs\\my-shirt-logo.lumina.json")).toBe(
      "my-shirt-logo"
    );
    expect(saveFileName("Brand Mark", "pdf")).toBe("Brand Mark.pdf");
    expect(saveFileName("Brand Mark", "lumina.json")).toBe("Brand Mark.lumina.json");
    expect(exportFileName("Brand Mark", "eps")).toBe("Brand Mark.eps");
  });

  it("retains opened filename even when legacy JSON contains Untitled Artwork", async () => {
    const legacy = { ...createStarterDocument("logo-square"), name: "Untitled Artwork" };
    const jsonBytes = enc.encode(serializeProjectJson(legacy));

    for (const fname of [
      "my-shirt-logo.lumina.json",
      "old-emblem.draftline.json",
      "renamed-design.json"
    ]) {
      const opened = await openDocumentFromBytes(jsonBytes, fname);
      expect(opened.name).toBe(stripKnownExtension(fname));
    }
  });
});

describe("Clean-room Vector PDF writer & reader", () => {
  it("round-trips a full LUMINA document losslessly when embedProject is true", async () => {
    const doc = createEmptyDocument("tshirt-standard");
    doc.name = "T-Shirt Crest";
    doc.artboard.unit = "mm";

    const grad: FillGradient = {
      type: "linear",
      x1: 0,
      y1: 0,
      x2: 1,
      y2: 1,
      stops: [
        { id: "s1", offset: 0, color: "#2ef2d6", opacity: 1 },
        { id: "s2", offset: 0.5, color: "#a855f7", opacity: 1 },
        { id: "s3", offset: 1, color: "#ec4899", opacity: 1 }
      ]
    };
    const rect = createRectPath(100, 100, 300, 200, {
      fill: "#2ef2d6",
      stroke: "#0f172a",
      strokeWidth: 4,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 0.85
    });
    rect.fillGradient = grad;

    const outer = createRectPath(450, 100, 200, 200, {
      fill: "#dc2626",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "butt",
      strokeJoin: "miter",
      opacity: 1
    });
    const inner = createRectPath(500, 150, 100, 100, outer.style);
    const compound: VectorPath = {
      ...outer,
      name: "Hollow Box",
      subpaths: [inner.anchors]
    };

    const text = createTextPath(120, 400, {
      fill: "#0f172a",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "butt",
      strokeJoin: "miter",
      opacity: 1
    }, { content: "LUMINA" });

    doc.paths = [rect, compound, text];

    const pdfBytes = exportDocumentToPdf(doc, { embedProject: true });
    const header = new TextDecoder().decode(pdfBytes.subarray(0, 8));
    expect(header).toBe("%PDF-1.4");

    const res = await importPdfBytes(pdfBytes, "renamed-on-disk.pdf");
    expect(res.isLuminaRoundTrip).toBe(true);
    expect(res.doc.name).toBe("renamed-on-disk");
    expect(res.doc.artboard.unit).toBe("mm");
    expect(res.doc.paths.length).toBe(3);
    expect(res.doc.paths[0].fillGradient?.stops.length).toBe(3);
    expect(res.doc.paths[1].subpaths?.length).toBe(1);
    expect(res.doc.paths[2].kind).toBe("text");
    expect(res.doc.paths[2].text?.content).toBe("LUMINA");
  });

  it("parses external pure-vector PDFs (embedProject: false) including compound paths", async () => {
    const doc = createEmptyDocument("logo-square");
    const outer = createRectPath(96, 96, 192, 192, {
      fill: "#2563eb",
      stroke: "#0f172a",
      strokeWidth: 4,
      strokeCap: "round",
      strokeJoin: "bevel",
      opacity: 1
    });
    const inner = createRectPath(144, 144, 96, 96, outer.style);
    const compound: VectorPath = { ...outer, subpaths: [inner.anchors] };
    const circle = createEllipsePath(400, 100, 160, 160, {
      fill: "#16a34a",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "butt",
      strokeJoin: "miter",
      opacity: 1
    });
    doc.paths = [compound, circle];

    const pdfBytes = exportDocumentToPdf(doc, { embedProject: false });
    const res = await importPdfBytes(pdfBytes, "external-logo.pdf");
    expect(res.isLuminaRoundTrip).toBe(false);
    expect(res.doc.name).toBe("external-logo");
    expect(res.paths.length).toBe(2);
    expect(res.paths[0].subpaths?.length).toBe(1);
    expect(res.paths[0].style.fill).toBe("#2563eb");
    expect(res.paths[0].style.stroke).toBe("#0f172a");
    expect(res.paths[1].style.fill).toBe("#16a34a");
  });

  it("decompresses FlateDecode PDF content streams cleanly", async () => {
    const streamText = "0 1 0 0 k 72 72 144 144 re f\n";
    const compressed = await compressDeflate(enc.encode(streamText));

    const prefix =
      "%PDF-1.4\n" +
      "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
      "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R >>\nendobj\n" +
      `4 0 obj\n<< /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`;
    const suffix = "\nendstream\nendobj\n%%EOF\n";

    const p1 = enc.encode(prefix);
    const p3 = enc.encode(suffix);
    const full = new Uint8Array(p1.length + compressed.length + p3.length);
    full.set(p1, 0);
    full.set(compressed, p1.length);
    full.set(p3, p1.length + compressed.length);

    const res = await importPdfBytes(full, "flate-cmyk.pdf");
    expect(res.isLuminaRoundTrip).toBe(false);
    expect(res.paths.length).toBe(1);
    // CMYK (0, 1, 0, 0) = Magenta #ff00ff
    expect(res.paths[0].style.fill).toBe("#ff00ff");
    expect(res.paths[0].anchors.length).toBe(4);
  });
});

describe("Clean-room EPS 3.0 writer & reader", () => {
  it("round-trips paths, fills, strokes, and compound paths via EPS", () => {
    const doc = createEmptyDocument("logo-square");
    doc.name = "Vinyl Decal";
    const outer = createRectPath(96, 96, 240, 240, {
      fill: "#dc2626",
      stroke: "#0f172a",
      strokeWidth: 4,
      strokeCap: "round",
      strokeJoin: "round",
      opacity: 1
    });
    const hole = createRectPath(156, 156, 120, 120, outer.style);
    doc.paths = [{ ...outer, subpaths: [hole.anchors] }];

    const epsStr = exportDocumentToEps(doc);
    expect(epsStr.startsWith("%!PS-Adobe-3.0 EPSF-3.0")).toBe(true);
    expect(epsStr).toContain("%%HiResBoundingBox:");
    expect(epsStr).toContain("eofill");

    const imported = importEpsBytes(enc.encode(epsStr), "vinyl-decal.eps");
    expect(imported.doc.name).toBe("vinyl-decal");
    // Fill + stroke on same path emits filled contour + stroked contour
    expect(imported.paths.length).toBe(2);
    expect(imported.paths[0].style.fill).toBe("#dc2626");
    expect(imported.paths[0].subpaths?.length).toBe(1);
    expect(imported.paths[1].style.stroke).toBe("#0f172a");
  });

  it("strips binary DOS EPS headers and parses CMYK, transforms, and *u/*U compound paths", () => {
    const psBody =
      "%!PS-Adobe-3.0 EPSF-3.0\n" +
      "%%BoundingBox: 0 0 200 200\n" +
      "gsave\n" +
      "10 20 translate\n" +
      "*u\n" +
      "1 0 0 0 k\n" +
      "0 0 m 100 0 l 100 100 l 0 100 l f\n" +
      "25 25 m 75 25 l 75 75 l 25 75 l f\n" +
      "*U\n" +
      "grestore\n" +
      "%%EOF\n";
    const psBytes = enc.encode(psBody);
    const dosHeader = new Uint8Array(30);
    dosHeader[0] = 0xc5;
    dosHeader[1] = 0xd0;
    dosHeader[2] = 0xd3;
    dosHeader[3] = 0xc6;
    const view = new DataView(dosHeader.buffer);
    view.setUint32(4, 30, true);
    view.setUint32(8, psBytes.length, true);

    const combined = new Uint8Array(30 + psBytes.length);
    combined.set(dosHeader, 0);
    combined.set(psBytes, 30);

    expect(detectStreamKind(combined)).toBe("eps");
    const imported = importEpsBytes(combined, "dos-binary.eps");
    expect(imported.paths.length).toBe(1);
    // CMYK (1,0,0,0) = Cyan #00ffff
    expect(imported.paths[0].style.fill).toBe("#00ffff");
    expect(imported.paths[0].subpaths?.length).toBe(1);
  });
});

describe(".ai public stream detection & fallback", () => {
  it("opens PDF-compatible .ai files via PDF stream and retains filename", async () => {
    const doc = createStarterDocument("logo-square");
    const pdfBytes = exportDocumentToPdf(doc, { embedProject: false });
    expect(detectStreamKind(pdfBytes)).toBe("pdf");

    const opened = await openDocumentFromBytes(pdfBytes, "client-logo.ai");
    expect(opened.name).toBe("client-logo");
    expect(opened.paths.length).toBeGreaterThan(0);
  });

  it("opens PostScript-based .ai files via EPS stream and retains filename", async () => {
    const doc = createStarterDocument("logo-square");
    const epsBytes = enc.encode(exportDocumentToEps(doc));
    expect(detectStreamKind(epsBytes)).toBe("eps");

    const opened = await openDocumentFromBytes(epsBytes, "legacy-art.ai");
    expect(opened.name).toBe("legacy-art");
    expect(opened.paths.length).toBeGreaterThan(0);
  });

  it("throws clear user-friendly error for proprietary-only .ai files", async () => {
    const junk = enc.encode("PROPRIETARY_BINARY_AI_ONLY_DATA");
    expect(detectStreamKind(junk)).toBe("unknown");
    await expect(openDocumentFromBytes(junk, "private-only.ai")).rejects.toThrow(
      AI_PROPRIETARY_ERROR
    );
  });
});

describe("Eyedropper full appearance copy & undo", () => {
  it("copies solid fill, gradient fill (deep-cloned), stroke, and strokeWeight in one undoable step", () => {
    const doc = createEmptyDocument("logo-square");
    const sourceGrad: FillGradient = {
      type: "linear",
      x1: 0,
      y1: 0,
      x2: 1,
      y2: 0,
      stops: [
        { id: "orig-1", offset: 0, color: "#2ef2d6", opacity: 1 },
        { id: "orig-2", offset: 1, color: "#a855f7", opacity: 1 }
      ]
    };
    const source = createRectPath(50, 50, 120, 120, {
      fill: "#2ef2d6",
      stroke: "#fbbf24",
      strokeWidth: 9,
      strokeCap: "round",
      strokeJoin: "bevel",
      opacity: 0.75
    });
    source.fillGradient = sourceGrad;

    const target = createEllipsePath(250, 50, 120, 120, {
      fill: "#ffffff",
      stroke: "#000000",
      strokeWidth: 1,
      strokeCap: "butt",
      strokeJoin: "miter",
      opacity: 1
    });
    doc.paths = [source, target];

    const hist0 = createHistory(doc);
    const nextDoc = applyAppearanceToDocument(doc, new Set([target.id]), source);
    const hist1 = pushHistory(hist0, nextDoc);

    const updatedTarget = hist1.present.paths.find((p) => p.id === target.id)!;
    expect(updatedTarget.style.fill).toBe("#2ef2d6");
    expect(updatedTarget.style.stroke).toBe("#fbbf24");
    expect(updatedTarget.style.strokeWidth).toBe(9);
    expect(updatedTarget.style.strokeCap).toBe("round");
    expect(updatedTarget.style.strokeJoin).toBe("bevel");
    expect(updatedTarget.style.opacity).toBe(0.75);
    expect(updatedTarget.fillGradient).not.toBeNull();
    expect(updatedTarget.fillGradient).not.toBe(source.fillGradient);
    expect(updatedTarget.fillGradient!.stops[0].id).not.toBe("orig-1");

    // Mutating target gradient stop does not alias source
    updatedTarget.fillGradient!.stops[0].color = "#000000";
    expect(source.fillGradient.stops[0].color).toBe("#2ef2d6");

    // Undo restores target cleanly
    const undone = undoHistory(hist1);
    const restoredTarget = undone.present.paths.find((p) => p.id === target.id)!;
    expect(restoredTarget.style.fill).toBe("#ffffff");
    expect(restoredTarget.style.stroke).toBe("#000000");
    expect(restoredTarget.style.strokeWidth).toBe(1);
    expect(restoredTarget.fillGradient).toBeUndefined();

    // Direct helper check for solid (clearing gradient)
    const solidSource = createRectPath(0, 0, 10, 10, {
      fill: "#dc2626",
      stroke: null,
      strokeWidth: 0,
      strokeCap: "butt",
      strokeJoin: "miter",
      opacity: 1
    });
    const copiedSolid = copyPathAppearance(solidSource, updatedTarget);
    expect(copiedSolid.style.fill).toBe("#dc2626");
    expect(copiedSolid.style.stroke).toBeNull();
    expect(copiedSolid.fillGradient).toBeNull();
    expect(cloneFillGradient(null)).toBeNull();
  });
});
