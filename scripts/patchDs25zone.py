p='src/components/DockablePanel.tsx'
s=open(p).read()
old="""    const ratio = (clientY - r.top) / Math.max(1, r.height);
    if (ratio < DOCK_EDGE_ZONE) return mk(g, "above");
    if (ratio > 1 - DOCK_EDGE_ZONE) return mk(g, "below");
    return null;"""
assert s.count(old)==1
new="""    const header = g.querySelector<HTMLElement>(".panel-header");
    const hr = header?.getBoundingClientRect();
    if (hr && hr.height > 0 && clientY >= hr.top && clientY <= hr.bottom) {
      // Over the header (the merge drop zone): split the header itself into top / middle / bottom
      // so the middle of the header still merges into tabs even when the group is tall.
      const hRatio = (clientY - hr.top) / hr.height;
      if (hRatio < DOCK_EDGE_ZONE) return mk(g, "above");
      if (hRatio > 1 - DOCK_EDGE_ZONE) return mk(g, "below");
      return null;
    }
    const ratio = (clientY - r.top) / Math.max(1, r.height);
    if (ratio < DOCK_EDGE_ZONE) return mk(g, "above");
    if (ratio > 1 - DOCK_EDGE_ZONE) return mk(g, "below");
    return null;"""
s=s.replace(old,new)
open(p,'w').write(s)
print("ok")
