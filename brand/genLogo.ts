
import fs from "node:fs";
import { deserializeProjectJson, exportDocumentToSvg, pathToSvgD } from "../src/core/serializer";
import { getPathBounds } from "../src/core/math";
import { gradientPointsToWorld } from "../src/core/gradient";
const raw = fs.readFileSync("/workspace/vector-editor/brand/lumina-logo.lumina.json","utf8");
const doc = deserializeProjectJson(raw);
fs.writeFileSync("/workspace/vector-editor/brand/lumina-logo-full.svg", exportDocumentToSvg(doc));
let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
for (const p of doc.paths) { if(!p.visible) continue; const b=getPathBounds(p); console.log(p.name, JSON.stringify(b)); minX=Math.min(minX,b.x);minY=Math.min(minY,b.y);maxX=Math.max(maxX,b.x+b.width);maxY=Math.max(maxY,b.y+b.height);} 
const w=maxX-minX,h=maxY-minY; const pad=Math.max(w,h)*0.015;
console.log("union", minX,minY,w,h,"pad",pad);
const vb=[minX-pad,minY-pad,w+2*pad,h+2*pad];
const f=(n:number)=>String(Math.round(n*100)/100);
const paths = doc.paths.filter(p=>p.visible).map(p=>{
  const d = pathToSvgD(p);
  const hasSub = Boolean(p.subpaths && p.subpaths.length>0);
  let fill = p.style.fill ?? "none";
  let gradDef = "";
  if (p.fillGradient) {
    const b=getPathBounds(p); const {start,end}=gradientPointsToWorld(p.fillGradient,b);
    console.log("grad world", start, end, "bounds", b);
    gradDef = `    <linearGradient id="lumina-logo-grad" gradientUnits="userSpaceOnUse" x1="${f(start.x)}" y1="${f(start.y)}" x2="${f(end.x)}" y2="${f(end.y)}">\n` +
      p.fillGradient.stops.map(s=>`      <stop offset="${f(s.offset*100)}%" stopColor="${s.color}"${s.opacity<0.999?` stopOpacity="${s.opacity}"`:""} />`).join("\n") + "\n    </linearGradient>";
    fill = "url(#lumina-logo-grad)";
  }
  return {el: `  <path d="${d}" fill="${fill}"${hasSub?' fillRule="evenodd"':""} />`, gradDef};
});
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.map(f).join(" ")}">\n  <defs>\n${paths.map(p=>p.gradDef).filter(Boolean).join("\n")}\n  </defs>\n${paths.map(p=>p.el).join("\n")}\n</svg>\n`;
fs.writeFileSync("/workspace/vector-editor/brand/lumina-logo.svg", svg);
console.log(svg.length);
