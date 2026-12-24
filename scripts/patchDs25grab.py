p='scripts/verifyDs25Chrome.mjs'
s=open(p).read()
old="hx: h.left + h.width / 2, hy: h.top + h.height / 2,"
assert s.count(old)==1, s.count(old)
new="hx: grab.x, hy: grab.y,"
s=s.replace(old,new)
old2="const h = g.querySelector('.panel-header').getBoundingClientRect();"
assert s.count(old2)==1
s=s.replace(old2, old2 + """
    // Grab point on the header that is NOT a tab chip or button (those start tab drags / clicks).
    let grab = null;
    for (let yy = h.top + 3; yy < h.bottom - 2 && !grab; yy += 3) {
      for (let xx = h.right - 3; xx > h.left + 2; xx -= 3) {
        const el = document.elementFromPoint(xx, yy);
        if (el && g.contains(el) && el.closest('.panel-header') && !el.closest('[data-tab-chip]') && !el.closest('button')) { grab = { x: xx, y: yy }; break; }
      }
    }
    if (!grab) grab = { x: h.left + h.width / 2, y: h.top + h.height / 2 };""")
open(p,'w').write(s)
print("ok")
