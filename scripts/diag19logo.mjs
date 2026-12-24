import fs from "node:fs";
const d=JSON.parse(fs.readFileSync("brand/lumina-logo.lumina.json","utf8"));
for (const p of d.paths.filter(p=>p.name==="Minus Front")) {
  console.log("==", p.id, p.anchors.length);
  console.log(p.anchors.map((a,i)=>i+":"+a.x.toFixed(2)+","+a.y.toFixed(2)+(a.inHandle?" I"+a.inHandle.x.toFixed(1)+","+a.inHandle.y.toFixed(1):"")+(a.outHandle?" O"+a.outHandle.x.toFixed(1)+","+a.outHandle.y.toFixed(1):"")).join("\n"));
}
