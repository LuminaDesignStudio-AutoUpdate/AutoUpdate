p='scripts/verifyDs25Chrome.mjs'
s=open(p).read()
anchor='  await keyCombo("?", "Slash", { shift: true });'
assert s.count(anchor)==1
add = r'''  // e) Right-dock drag-to-reorder
  await keyCombo("Escape", "Escape");
  await evalJs("localStorage.clear();");
  await send("Page.reload", { ignoreCache: true });
  await sleep(1000);
  const dockOrder = () => evalJs("return [...document.querySelectorAll('aside.inspector .dockable-panel.docked')].map(g => g.getAttribute('data-group-id'));");
  const groupBox = (id) => evalJs("const g = document.querySelector('aside.inspector .dockable-panel.docked[data-group-id=\"" + id + "\"]'); if (!g) return null; const r = g.getBoundingClientRect(); const h = g.querySelector('.panel-header').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height, hx: h.left + h.width / 2, hy: h.top + h.height / 2, left: r.left, right: r.right };");
  async function dragWithProbe(x1, y1, x2, y2, probeExpr) {
    await mouse("mouseMoved", x1, y1);
    await mouse("mousePressed", x1, y1, { button: "left", clickCount: 1 });
    await sleep(50);
    const steps = 8;
    for (let i = 1; i <= steps; i++) {
      await mouse("mouseMoved", x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, { button: "left", buttons: 1 });
      await sleep(40);
    }
    const probe = probeExpr ? await evalJs(probeExpr) : null;
    await mouse("mouseReleased", x2, y2, { button: "left", clickCount: 1 });
    await sleep(250);
    return probe;
  }
  const order0 = await dockOrder();
  check("e0. Default right dock has 3 docked groups", order0.length === 3, JSON.stringify(order0));
  const src = order0[order0.length - 1];
  const dst = order0[0];
  const sb = await groupBox(src);
  const db = await groupBox(dst);
  const probeAbove = await dragWithProbe(sb.hx, sb.hy, db.hx, db.top + db.height * 0.1,
    "return { above: document.querySelectorAll('.panel-dock-drop-above').length, below: document.querySelectorAll('.panel-dock-drop-below').length };");
  check("e1. Dragging over the top 28% of a docked group shows the cyan drop line above it", probeAbove && probeAbove.above === 1, JSON.stringify(probeAbove));
  const order1 = await dockOrder();
  const floating1 = await evalJs("return document.querySelectorAll('.dockable-panel.floating').length;");
  check("e2. Releasing moves the dragged docked group above the target (still docked)",
    order1[0] === src && order1.length === 3 && floating1 === 0 && order1.slice(1).join() === order0.slice(0, -1).join(),
    JSON.stringify({ before: order0, after: order1, floating: floating1 }));
  await shot("dock-reordered.png");

  await send("Page.reload", { ignoreCache: true });
  await sleep(1000);
  const orderReload = await dockOrder();
  check("e3. Dock order persists after reload (localStorage)", JSON.stringify(orderReload) === JSON.stringify(order1), JSON.stringify(orderReload));

  // Move the top group below the bottom group via bottom 28% zone
  const topId = orderReload[0];
  const botId = orderReload[orderReload.length - 1];
  const tb = await groupBox(topId);
  const bb = await groupBox(botId);
  const probeBelow = await dragWithProbe(tb.hx, tb.hy, bb.hx, bb.bottom - bb.height * 0.08,
    "return { above: document.querySelectorAll('.panel-dock-drop-above').length, below: document.querySelectorAll('.panel-dock-drop-below').length };");
  const order2 = await dockOrder();
  check("e4. Dragging over the bottom 28% shows the drop line below and inserts the group below",
    probeBelow && probeBelow.below === 1 && order2[order2.length - 1] === topId && order2.length === 3,
    JSON.stringify({ probeBelow, order2 }));

  // Vertical drag inside the rail with no target change must not undock
  const mid = order2[1];
  const mb = await groupBox(mid);
  await dragWithProbe(mb.hx, mb.hy, mb.hx + 6, mb.top + mb.height * 0.5 + 2, null);
  const floatingAfterVertical = await evalJs("return document.querySelectorAll('.dockable-panel.floating').length;");
  check("e5. Small vertical drag of a docked group inside the rail does not undock it", floatingAfterVertical === 0 && (await dockOrder()).length === 3, "floating=" + floatingAfterVertical);

  // Merge into tabs still works via middle zone of header
  const cur = await dockOrder();
  const mSrc = cur[cur.length - 1];
  const mDst = cur[0];
  const msb = await groupBox(mSrc);
  const mdb = await groupBox(mDst);
  const tabsBefore = await evalJs("return document.querySelectorAll('aside.inspector .dockable-panel.docked[data-group-id=\"" + mDst + "\"] [data-tab-chip]').length;");
  const probeMid = await dragWithProbe(msb.hx, msb.hy, mdb.hx, mdb.hy,
    "return { lines: document.querySelectorAll('.panel-dock-drop-line').length, merge: document.querySelectorAll('.panel-drop-target').length };");
  const orderAfterMerge = await dockOrder();
  const tabsAfter = await evalJs("return document.querySelectorAll('aside.inspector .dockable-panel.docked[data-group-id=\"" + mDst + "\"] [data-tab-chip]').length;");
  check("e6. Dropping on the middle of a header still merges into tabs",
    orderAfterMerge.length === 2 && tabsAfter > tabsBefore && probeMid && probeMid.lines === 0,
    JSON.stringify({ probeMid, before: cur, after: orderAfterMerge, tabsBefore, tabsAfter }));
  await shot("dock-merged.png");

'''
s=s.replace(anchor, add+anchor,1)
open(p,'w').write(s)
print("ok")
