import type { VectorPath } from "../types/document";

export interface InlineEditGuardState {
  editingTextId: string | null;
  selectedPathIds: ReadonlySet<string>;
  paths: readonly Pick<VectorPath, "id" | "kind" | "visible" | "locked">[];
  /** True when the active tool changed since the previous check. */
  toolChanged: boolean;
}

/**
 * Decide whether an in-progress inline text edit must end.
 * Ends when the edited text is no longer selected (click on empty canvas, selecting
 * another object, Layers panel selection, undo/redo...), when the text was deleted,
 * converted to outlines, hidden or locked, or when the user switches tools.
 * Double-click-to-edit with the Select tool does not change the tool, so it stays active.
 */
export function shouldEndInlineTextEdit(state: InlineEditGuardState): boolean {
  const { editingTextId } = state;
  if (!editingTextId) return false;
  if (state.toolChanged) return true;
  if (!state.selectedPathIds.has(editingTextId)) return true;
  const target = state.paths.find((p) => p.id === editingTextId);
  if (!target || target.kind !== "text" || !target.visible || target.locked) return true;
  return false;
}
