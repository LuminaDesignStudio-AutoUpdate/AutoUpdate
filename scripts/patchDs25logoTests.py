p='tests/starterLogo.test.ts'
s=open(p).read()
s=s.replace("toHaveLength(7)","toHaveLength(19)")
s=s.replace("all 7 paths","all 19 paths")
s=s.replace("for (let i = 0; i < 7; i++)","for (let i = 0; i < 19; i++)")
s=s.replace("expect(ids.size).toBe(14);","expect(ids.size).toBe(38);")
s=s.replace('  it("stores exactly 7 logo paths','  it("stores exactly 19 logo paths')
old='''  // 6 green swooshes + gradient wordmark with compound subpaths.'''
assert old in s
s=s.replace(old,'''  // DESIGN STUDIO subtitle: 12 cyan outlined glyph paths.
  const subtitle = doc.paths.filter((p) => p.name.startsWith("DESIGN STUDIO "));
  expect(subtitle.map((p) => p.name.replace("DESIGN STUDIO ", "")).join("")).toBe("DESIGNSTUDIO");
  expect(subtitle.every((p) => p.style.fill === "#38bdf8" && !p.fillGradient)).toBe(true);
  const grp = buildLayerTree(doc.paths).find((n) => n.kind === "group");
  expect(grp && grp.kind === "group" ? grp.name : null).toBe("LUMINA Logo");

  // 6 green swooshes + gradient wordmark with compound subpaths.''')
imp='import { ungroupSelectedPaths } from "../src/core/grouping";'
assert imp in s
s=s.replace(imp, imp+'\nimport { buildLayerTree } from "../src/core/layersTree";')
open(p,'w').write(s)
print("ok")
