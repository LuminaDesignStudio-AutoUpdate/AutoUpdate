export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  limit: number;
}

export function createHistory<T>(initial: T, limit = 100): HistoryState<T> {
  return {
    past: [],
    present: initial,
    future: [],
    limit
  };
}

export function pushHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  if (Object.is(state.present, next)) return state;
  const past = [...state.past, state.present];
  if (past.length > state.limit) {
    past.shift();
  }
  return {
    past,
    present: next,
    future: [],
    limit: state.limit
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
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
    limit: state.limit
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
    limit: state.limit
  };
}
