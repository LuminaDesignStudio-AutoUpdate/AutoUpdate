
p='scripts/verifyDs19Chrome.mjs'
s=open(p).read()
a='''  for (let i = 0; i < 14; i++) await wheel(zx, zy, -240);'''
b='''  for (let i = 0; i < 6; i++) await wheel(zx, zy, -200);'''
assert a in s; s=s.replace(a,b)
a='''  for (let i = 0; i < 16; i++) await wheel(cr2.x + cr2.w * 0.5, cr2.y + cr2.h * 0.5, -240);'''
b='''  // Crescent tip of the logo result is near artboard (2240, 90); zoom centered there.
  const tip = await worldToScreen(2240, 100, 7000, 3300);
  for (let i = 0; i < 7; i++) await wheel(tip.x, tip.y, -200);'''
assert a in s; s=s.replace(a,b)
a='''async function canvasRect() {'''
b='''async function worldToScreen(wx, wy, abW, abH) {
  const cr = await canvasRect();
  const pad = 64;
  const zoom = Math.min((cr.w - pad * 2) / abW, (cr.h - pad * 2) / abH, 2);
  const panX = (cr.w - abW * zoom) / 2;
  const panY = (cr.h - abH * zoom) / 2;
  return { x: cr.x + panX + wx * zoom, y: cr.y + panY + wy * zoom };
}

async function canvasRect() {'''
assert a in s; s=s.replace(a,b)
open(p,'w').write(s)
print('ok')
