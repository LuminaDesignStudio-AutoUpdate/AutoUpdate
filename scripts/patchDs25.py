import sys
p='src/state/editorStore.ts'
s=open(p).read()
s=s.replace('import { reorderPathsInDocument } from "../core/layersTree";','import {\n  hideSelectedPaths,\n  renameGroupInDocument,\n  reorderPathsInDocument,\n  showAllHiddenPaths\n} from "../core/layersTree";',1)

anchor="  const duplicateSelection = useCallback(() => {"
assert s.count(anchor)==1
actions='''  /** Ctrl+3: hide all currently selected visible objects and deselect them. */
  const hideSelection = useCallback(() => {
    const res = hideSelectedPaths(doc, selectedPathIds);
    if (!res) {
      setStatusMessage("No visible objects selected to hide");
      return;
    }
    commitDoc(() => res.doc);
    setSelectedPathIds((prev) => {
      const next = new Set(prev);
      for (const id of res.hiddenIds) next.delete(id);
      return next;
    });
    setSelectedAnchor(null);
    const n = res.hiddenIds.size;
    setStatusMessage("Hid " + n + " object" + (n === 1 ? "" : "s") + " (Ctrl+Alt+3 to show all)");
  }, [commitDoc, doc, selectedPathIds, setSelectedAnchor]);

  /** Ctrl+Alt+3: show / unhide every hidden object in the document. */
  const showAllPaths = useCallback(() => {
    const res = showAllHiddenPaths(doc);
    if (!res) {
      setStatusMessage("No hidden objects");
      return;
    }
    commitDoc(() => res.doc);
    setStatusMessage("Unhid " + res.count + " object" + (res.count === 1 ? "" : "s"));
  }, [commitDoc, doc]);

  /** Rename a Layers panel group folder (blank restores the default inferred name). */
  const renameGroup = useCallback(
    (groupId: string, name: string) => {
      commitDoc((prev) => renameGroupInDocument(prev, groupId, name));
    },
    [commitDoc]
  );

'''
s=s.replace(anchor, actions+anchor)
key="    unlockAllPaths,\n"
print("unlock exports", s.count(key))
s=s.replace(key, "    unlockAllPaths,\n    hideSelection,\n    showAllPaths,\n")
print("rename exports", s.count("    renamePath,\n"))
s=s.replace("    renamePath,\n","    renamePath,\n    renameGroup,\n")
open(p,'w').write(s)

p='src/App.tsx'
s=open(p).read()
old='''      if (mod && !e.altKey && !e.shiftKey && (key === "2" || e.code === "Digit2")) {
        e.preventDefault();
        store.lockSelection();
        return;
      }
'''
assert old in s
s=s.replace(old, old+'''      // Ctrl+3: Hide selection. With Alt held, some keyboard layouts report e.key as a symbol,
      // so also match the physical key via e.code.
      if (mod && e.altKey && (e.key === "3" || e.code === "Digit3")) {
        e.preventDefault();
        store.showAllPaths();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && (e.key === "3" || e.code === "Digit3")) {
        e.preventDefault();
        store.hideSelection();
        return;
      }
''')
open(p,'w').write(s)

p='src/components/ShortcutsModal.tsx'
s=open(p).read()
old='      { keys: ["Ctrl", "Alt", "2"], label: "Unlock All" },\n'
assert s.count(old)==1
s=s.replace(old, old+'      { keys: ["Ctrl", "3"], label: "Hide Selection" },\n      { keys: ["Ctrl", "Alt", "3"], label: "Show / Unhide All" },\n')
open(p,'w').write(s)

p='src/components/LayersPanel.tsx'
s=open(p).read()
old="buildLayerTree(store.doc.paths), [store.doc.paths]"
assert old in s
s=s.replace(old,"buildLayerTree(store.doc.paths, store.doc.groupNames), [store.doc.paths, store.doc.groupNames]")
old='''  const [renameDraft, setRenameDraft] = useState("");'''
assert old in s
s=s.replace(old,'''  const [renameDraft, setRenameDraft] = useState("");
  const [renamingGroupId, setRenamingGroupId] = useState<string | null>(null);
  const [groupRenameDraft, setGroupRenameDraft] = useState("");
  const groupRenameCancelledRef = useRef(false);''',1)
old='''            <span className="layer-tree-name" title={node.name}>
              {node.name}
            </span>'''
assert old in s
s=s.replace(old,'''            {renamingGroupId === node.groupId ? (
              <input
                type="text"
                className="layer-rename-input"
                data-testid="layer-group-rename-input"
                value={groupRenameDraft}
                autoFocus
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => setGroupRenameDraft(e.target.value)}
                onBlur={() => {
                  if (!groupRenameCancelledRef.current) {
                    store.renameGroup(node.groupId, groupRenameDraft);
                  }
                  groupRenameCancelledRef.current = false;
                  setRenamingGroupId(null);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    groupRenameCancelledRef.current = true;
                    e.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <span
                className="layer-tree-name"
                data-testid="layer-group-name"
                title={node.name + " (double-click to rename)"}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  groupRenameCancelledRef.current = false;
                  setRenamingGroupId(node.groupId);
                  setGroupRenameDraft(node.name);
                }}
              >
                {node.name}
              </span>
            )}''')
old='''          onClick={(e) => {
            if (e.shiftKey) {
              const next = new Set(store.selectedPathIds);
              if (allSelected) {'''
assert old in s
s=s.replace(old,'''          onClick={(e) => {
            if (renamingGroupId === node.groupId) return;
            if (e.shiftKey) {
              const next = new Set(store.selectedPathIds);
              if (allSelected) {''')
open(p,'w').write(s)
print("ok")
