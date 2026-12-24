import fs from "node:fs";
import { createEmptyDocument } from "../src/core/presets.ts";
import { createEllipsePath, createRectPath } from "../src/core/shapes.ts";
import { createTextPath } from "../src/core/textOutlines.ts";
import { exportDocumentToPdf } from "../src/core/pdf.ts";

const doc = createEmptyDocument("logo-square");
doc.name = "LUMINA Sample Print";

// 1. Linear gradient rounded-feeling background badge
const gradRect = createRectPath(80, 80, 800, 320, {
  fill: "#2ef2d6",
  stroke: "#0f172a",
  strokeWidth: 8,
  strokeCap: "round",
  strokeJoin: "round",
  opacity: 1
});
gradRect.fillGradient = {
  type: "linear",
  x1: 0,
  y1: 0,
  x2: 1,
  y2: 0.4,
  stops: [
    { id: "g1", offset: 0, color: "#2ef2d6", opacity: 1 },
    { id: "g2", offset: 0.5, color: "#a855f7", opacity: 1 },
    { id: "g3", offset: 1, color: "#ec4899", opacity: 1 }
  ]
};

// 2. Compound path (ring / hollow square)
const outer = createRectPath(120, 460, 260, 260, {
  fill: "#2563eb",
  stroke: "#0f172a",
  strokeWidth: 6,
  strokeCap: "round",
  strokeJoin: "round",
  opacity: 1
});
const inner = createRectPath(185, 525, 130, 130);
const compound = { ...outer, name: "Hollow Square", subpaths: [inner.anchors] };

// 3. Semi-transparent circle overlapping
const circle = createEllipsePath(280, 500, 240, 240, {
  fill: "#16a34a",
  stroke: "#ffffff",
  strokeWidth: 6,
  strokeCap: "round",
  strokeJoin: "round",
  opacity: 0.8
});

// 4. Text
const label = createTextPath(140, 185, {
  fill: "#ffffff",
  stroke: null,
  strokeWidth: 0,
  strokeCap: "butt",
  strokeJoin: "miter",
  opacity: 1
}, { content: "LUMINA VECTOR PDF", fontSize: 54 });

doc.paths = [gradRect, compound, circle, label];

const outDir = "/workspace/vector-editor/verification-notes/ds18";
fs.mkdirSync(outDir, { recursive: true });
const pdfBytes = exportDocumentToPdf(doc, { embedProject: true });
const pdfPath = outDir + "/sample-lumina.pdf";
fs.writeFileSync(pdfPath, pdfBytes);
console.log("Wrote sample PDF:", pdfPath, pdfBytes.length, "bytes");
