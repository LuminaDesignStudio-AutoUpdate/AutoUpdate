
import opentype from "opentype.js";
import fs from "node:fs";

const FONTS = [
  { id: "sans", name: "Liberation Sans", file: "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf" },
  { id: "sans-bold", name: "Liberation Sans Bold", file: "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf" },
  { id: "serif", name: "Liberation Serif", file: "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf" },
  { id: "mono", name: "Liberation Mono", file: "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf" },
];

const out = {};

for (const spec of FONTS) {
  const buf = fs.readFileSync(spec.file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const font = opentype.parse(ab);
  const scale = 1000 / font.unitsPerEm;
  const glyphs = {};
  for (let code = 32; code <= 126; code++) {
    const ch = String.fromCharCode(code);
    const g = font.charToGlyph(ch);
    const adv = Math.round((g.advanceWidth ?? font.unitsPerEm * 0.5) * scale);
    const p = g.getPath(0, 0, 1000);
    const cmds = [];
    for (const c of p.commands) {
      if (c.type === "M") cmds.push("M" + Math.round(c.x) + "," + Math.round(c.y));
      else if (c.type === "L") cmds.push("L" + Math.round(c.x) + "," + Math.round(c.y));
      else if (c.type === "Q") cmds.push("Q" + Math.round(c.x1) + "," + Math.round(c.y1) + "," + Math.round(c.x) + "," + Math.round(c.y));
      else if (c.type === "C") cmds.push("C" + Math.round(c.x1) + "," + Math.round(c.y1) + "," + Math.round(c.x2) + "," + Math.round(c.y2) + "," + Math.round(c.x) + "," + Math.round(c.y));
      else if (c.type === "Z") cmds.push("Z");
    }
    glyphs[ch] = [adv, cmds.join("")];
  }
  out[spec.id] = {
    name: spec.name,
    ascender: Math.round(font.ascender * scale),
    descender: Math.round(font.descender * scale),
    glyphs,
  };
}

const ts = `// Auto-generated offline open-source glyph outline tables (Liberation Fonts, SIL OFL)
// Coordinates normalized to 1000 UPM with Y-down screen orientation.
export interface CompactFontTable {
  name: string;
  ascender: number;
  descender: number;
  glyphs: Record<string, [number, string]>;
}

export const OFFLINE_FONTS: Record<string, CompactFontTable> = ${JSON.stringify(out)};
`;

fs.writeFileSync("/workspace/vector-editor/src/core/fontData.ts", ts, "utf8");
console.log("Wrote fontData.ts:", ts.length, "bytes");
