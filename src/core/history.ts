export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  limit: number;
  pastLabels?: string[];
  presentLabel?: string;
  futureLabels?: string[];
}

export interface HistoryEntryInfo {
  index: number;
  label: string;
  isCurrent: boolean;
  isFuture: boolean;
}

export function createHistory<T>(initial: T, limit = 100, initialLabel = "Initial State"): HistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
    limit,
    pastLabels: [],
    presentLabel: initialLabel,
    futureLabels: []
  };
}

export function pushHistory<T>(state: HistoryState<T>, next: T, label = "Edit"): HistoryState<T> {
  if (Object.is(state.present, next)) return state;
  const past = [...state.past, state.present];
  const pastLabels = [...(state.pastLabels ?? state.past.map((_, i) => `Step ${i + 1}`)), state.presentLabel ?? "Edit"];
  if (past.length > state.limit) {
    past.shift();
    pastLabels.shift();
  }
  return {
    past,
    present: next,
    future: [],
    limit: state.limit,
    pastLabels,
    presentLabel: label,
    futureLabels: []
  };
}

/** Update present without pushing to undo stack (used during live drag previews). */
export function replacePresent<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  return {
    ...state,
    present: next
  };
}

export function canUndo<T>(state: HistoryState<T>): boolean {
  return state.past.length > 0;
}

export function canRedo<T>(state: HistoryState<T>): boolean {
  return state.future.length > 0;
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  const pastLabels = state.pastLabels ?? state.past.map((_, i) => `Step ${i + 1}`);
  const prevLabel = pastLabels[pastLabels.length - 1] ?? "Initial State";
  const curLabel = state.presentLabel ?? "Edit";
  const futLabels = state.futureLabels ?? state.future.map((_, i) => `Step +${i + 1}`);
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
    limit: state.limit,
    pastLabels: pastLabels.slice(0, -1),
    presentLabel: prevLabel,
    futureLabels: [curLabel, ...futLabels]
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  const pastLabels = state.pastLabels ?? state.past.map((_, i) => `Step ${i + 1}`);
  const curLabel = state.presentLabel ?? "Edit";
  const futLabels = state.futureLabels ?? state.future.map((_, i) => `Step +${i + 1}`);
  const nextLabel = futLabels[0] ?? "Edit";
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
    limit: state.limit,
    pastLabels: [...pastLabels, curLabel],
    presentLabel: nextLabel,
    futureLabels: futLabels.slice(1)
  };
}

/** Return flat chronological list of history entries (past + present + future). */
export function getHistoryEntries<T>(state: HistoryState<T>): HistoryEntryInfo[] {
  const pastLabels = state.pastLabels ?? state.past.map((_, i) => (i === 0 ? "Initial State" : `Step ${i}`));
  const futLabels = state.futureLabels ?? state.future.map((_, i) => `Redo ${i + 1}`);
  const entries: HistoryEntryInfo[] = [];
  for (let i = 0; i < state.past.length; i++) {
    entries.push({
      index: i,
      label: pastLabels[i] ?? `Step ${i}`,
      isCurrent: false,
      isFuture: false
    });
  }
  const curIdx = state.past.length;
  entries.push({
    index: curIdx,
    label: state.presentLabel ?? (curIdx === 0 ? "Initial State" : "Edit"),
    isCurrent: true,
    isFuture: false
  });
  for (let i = 0; i < state.future.length; i++) {
    entries.push({
      index: curIdx + 1 + i,
      label: futLabels[i] ?? `Step ${curIdx + 1 + i}`,
      isCurrent: false,
      isFuture: true
    });
  }
  return entries;
}

/** Jump directly to any index in the chronological history timeline (0..total-1). */
export function jumpToHistoryIndex<T>(state: HistoryState<T>, targetIndex: number): HistoryState<T> {
  const curIdx = state.past.length;
  const total = state.past.length + 1 + state.future.length;
  if (targetIndex < 0 || targetIndex >= total || targetIndex === curIdx) return state;
  let next = state;
  if (targetIndex < curIdx) {
    for (let i = 0; i < curIdx - targetIndex; i++) {
      next = undoHistory(next);
    }
  } else {
    for (let i = 0; i < targetIndex - curIdx; i++) {
      next = redoHistory(next);
    }
  }
  return next;
}
