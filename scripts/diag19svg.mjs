import fs from "node:fs";
for (const f of ["brand/lumina-logo.svg","brand/lumina-logo-full.svg","brand/logo-preview.svg"]) {
  const s = fs.readFileSync(f,"utf8");
  console.log("=====", f, s.length);
  console.log(s.slice(0, 3000));
}
