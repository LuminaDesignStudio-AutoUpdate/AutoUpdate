import fs from "node:fs";
const d=JSON.parse(fs.readFileSync("brand/lumina-logo.lumina.json","utf8"));
function circ(a,b,c){ const D=2*(a.x*(b.y-c.y)+b.x*(c.y-a.y)+c.x*(a.y-b.y)); if(Math.abs(D)<1e-9) return null;
 const ux=((a.x*a.x+a.y*a.y)*(b.y-c.y)+(b.x*b.x+b.y*b.y)*(c.y-a.y)+(c.x*c.x+c.y*c.y)*(a.y-b.y))/D;
 const uy=((a.x*a.x+a.y*a.y)*(c.x-b.x)+(b.x*b.x+b.y*b.y)*(a.x-c.x)+(c.x*c.x+c.y*c.y)*(b.x-a.x))/D;
 return {x:ux,y:uy,r:Math.hypot(a.x-ux,a.y-uy)}; }
for (const p of d.paths.filter(p=>p.anchors.length>10)) {
  const an=p.anchors; const n=an.length;
  console.log("==", p.id);
  const out=[];
  for(let i=0;i<n;i++){ const a=an[(i-1+n)%n], b=an[i], c=an[(i+1)%n];
    const straight = !b.inHandle && !b.outHandle;
    const cc=circ(a,b,c);
    const L1=Math.hypot(b.x-a.x,b.y-a.y), L2=Math.hypot(c.x-b.x,c.y-b.y);
    // sagitta of each adjacent chord approx L^2/8R
    out.push(i+(straight?"":"*")+":R"+(cc?cc.r.toFixed(0):"-")+"/s"+(cc?(L1*L1/(8*cc.r)).toFixed(2):"-")); }
  console.log(out.join(" "));
}
