import fs from "node:fs";
const d=JSON.parse(fs.readFileSync("brand/lumina-logo.lumina.json","utf8"));
const ox=3500, oy=1600, sc=1000;
function fit(pts){
  const A=pts.map(p=>{const x=(p.x-ox)/sc, y=(p.y-oy)/sc; return [x*x,x*y,y*y,x,y];});
  const M=Array.from({length:5},()=>new Array(6).fill(0));
  for(const r of A){ for(let i=0;i<5;i++){ for(let j=0;j<5;j++) M[i][j]+=r[i]*r[j]; M[i][5]+=r[i]; } }
  for(let c=0;c<5;c++){ let piv=c; for(let r=c+1;r<5;r++) if(Math.abs(M[r][c])>Math.abs(M[piv][c])) piv=r; [M[c],M[piv]]=[M[piv],M[c]];
    for(let r=0;r<5;r++){ if(r===c) continue; const f=M[r][c]/M[c][c]; for(let k=c;k<6;k++) M[r][k]-=f*M[c][k]; } }
  return M.map((row,i)=>row[5]/row[i]);
}
function params([A,B,C,D,E]){
  const a11=A, a12=B/2, a22=C;
  const det=a11*a22-a12*a12;
  // grad: 2 a11 x + 2 a12 y + D =0 ; 2 a12 x + 2 a22 y + E =0
  const cx = (-D/2*a22 + a12*E/2)/det;
  const cy = (-a11*E/2 + a12*D/2)/det;
  const val = 1 + A*cx*cx + B*cx*cy + C*cy*cy + D*cx + E*cy;
  const tr=a11+a22, disc=Math.sqrt((a11-a22)*(a11-a22)+4*a12*a12);
  const l1=(tr+disc)/2, l2=(tr-disc)/2;
  // eigenvector for l1
  const ang = Math.atan2(l1-a11, a12)*180/Math.PI;
  return {cx: cx*sc+ox, cy: cy*sc+oy, axis1: Math.sqrt(Math.abs(val/l1))*sc*Math.sign(val/l1), axis2: Math.sqrt(Math.abs(val/l2))*sc*Math.sign(val/l2), angAxis1: ang, det};
}
const P = Object.fromEntries(d.paths.map(p=>[p.id,p]));
const runs = { sb_phayjle4d29: [[3,23],[24,45]], sb_phaynyjv8n8: [[1,24],[24,45]], sb_g7zr45f0yby: [[2,25],[25,47],[47,68],[68,0]] };
for (const [id, rs] of Object.entries(runs)) {
  for (const [a,b] of rs) {
    const an=P[id].anchors; const pts=[];
    if (b===0){ for(let i=a;i<an.length;i++) pts.push(an[i]); pts.push(an[0]); } else for(let i=a;i<=b;i++) pts.push(an[i]);
    console.log(id, a, b, JSON.stringify(params(fit(pts))));
  }
}
