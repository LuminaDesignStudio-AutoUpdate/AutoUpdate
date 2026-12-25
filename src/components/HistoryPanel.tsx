import React from "react";
import type { EditorStore } from "../state/editorStore";

export const HistoryPanel: React.FC<{ store: EditorStore }> = ({ store }) => {
  const entries = store.historyEntries;
  // Show most recent steps at the bottom (chronological), capped to last 40 for fast rendering
  const visible = entries.length > 40 ? entries.slice(entries.length - 40) : entries;

  return (
    <div className="panel-body history-panel" data-testid="history-panel">
      <div className="history-toolbar">
        <button
          type="button"
          className="mini-btn"
          disabled={!store.canUndo}
          onClick={() => store.undo()}
          title="Undo (Ctrl+Z)"
        >
          ↶ Undo
        </button>
        <button
          type="button"
          className="mini-btn"
          disabled={!store.canRedo}
          onClick={() => store.redo()}
          title="Redo (Ctrl+Shift+Z)"
        >
          ↷ Redo
        </button>
        <span className="mono-val history-count">{entries.length} steps</span>
      </div>
      <div className="history-list" role="listbox" aria-label="Edit history">
        {visible.map((item) => (
          <button
            key={item.index}
            type="button"
            role="option"
            aria-selected={item.isCurrent}
            className={[
              "history-row",
              item.isCurrent ? "current" : "",
              item.isFuture ? "future" : ""
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={() => store.jumpToHistoryIndex(item.index)}
            title={`Jump to step #${item.index + 1}: ${item.label}`}
          >
            <span className="history-idx">{item.index + 1}</span>
            <span className="history-label">{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
