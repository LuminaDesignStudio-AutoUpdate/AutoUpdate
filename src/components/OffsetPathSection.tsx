import React, { useEffect, useState } from "react";
import type { EditorStore } from "../state/editorStore";
import type { StrokeJoin } from "../types/document";
import { offsetVectorPaths } from "../core/offsetPath";
import { unitToPx } from "../core/units";

export const OffsetPathSection: React.FC<{ store: EditorStore }> = ({ store }) => {
  const unit = store.doc.artboard.unit;
  const [expanded, setExpanded] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [distanceStr, setDistanceStr] = useState(() => (unit === "mm" ? "3" : "0.125"));
  const [join, setJoin] = useState<StrokeJoin>("miter");
  const [miterLimit, setMiterLimit] = useState("4");
  const [previewError, setPreviewError] = useState<string | null>(null);

  const eligible = store.selectedPaths.filter((p) => p.visible && !p.locked && p.kind !== "text");
  const hasSelection = eligible.length > 0;

  // Debounced (~80ms) live preview on canvas wrapped in try/catch so complex paths stay responsive
  useEffect(() => {
    if (!expanded || !hasSelection || !showPreview) {
      store.setOffsetPreviewPaths([]);
      setPreviewError(null);
      return;
    }
    const val = Number(distanceStr);
    const ml = Math.max(1, Number(miterLimit) || 4);
    if (!Number.isFinite(val)) {
      store.setOffsetPreviewPaths([]);
      setPreviewError(null);
      return;
    }
    const distPx = unitToPx(val, unit);
    const timer = window.setTimeout(() => {
      try {
        const preview = offsetVectorPaths(eligible, distPx, { join, miterLimit: ml });
        store.setOffsetPreviewPaths(preview);
        setPreviewError(null);
      } catch (err) {
        store.setOffsetPreviewPaths([]);
        setPreviewError(err instanceof Error ? err.message : "Preview failed");
      }
    }, 80);

    return () => {
      window.clearTimeout(timer);
      store.setOffsetPreviewPaths([]);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, showPreview, distanceStr, join, miterLimit, unit, store.selectedPathIds, store.doc.paths]);

  const handleApply = () => {
    const val = Number(distanceStr);
    const ml = Math.max(1, Number(miterLimit) || 4);
    if (!Number.isFinite(val)) return;
    const distPx = unitToPx(val, unit);
    try {
      store.applyOffsetPath(distPx, { join, miterLimit: ml });
      setPreviewError(null);
      setExpanded(false);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : "Offset failed");
    }
  };

  const handleCancel = () => {
    store.setOffsetPreviewPaths([]);
    setPreviewError(null);
    setExpanded(false);
  };

  return (
    <div className="offset-path-box">
      <div className="offset-path-head">
        <span className="subpanel-title">Offset Path</span>
        <button
          type="button"
          className="mini-btn"
          disabled={!hasSelection}
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          {expanded ? "Hide" : "Offset…"}
        </button>
      </div>

      {expanded && hasSelection && (
        <div className="offset-path-form">
          <div className="field-row">
            <span className="field-label">Offset ({unit})</span>
            <input
              type="number"
              className="num-input"
              step={unit === "mm" ? 0.5 : 0.05}
              value={distanceStr}
              aria-label="Offset distance"
              onChange={(e) => setDistanceStr(e.target.value)}
            />
          </div>

          <div className="field-row">
            <span className="field-label">Joins</span>
            <select
              className="select-input"
              value={join}
              aria-label="Offset join style"
              onChange={(e) => setJoin(e.target.value as StrokeJoin)}
            >
              <option value="miter">Miter</option>
              <option value="round">Round</option>
              <option value="bevel">Bevel</option>
            </select>
          </div>

          {join === "miter" && (
            <div className="field-row">
              <span className="field-label">Miter Limit</span>
              <input
                type="number"
                className="num-input"
                min={1}
                max={20}
                step={0.5}
                value={miterLimit}
                aria-label="Offset miter limit"
                onChange={(e) => setMiterLimit(e.target.value)}
              />
            </div>
          )}

          <label className="offset-preview-toggle">
            <input
              type="checkbox"
              checked={showPreview}
              aria-label="Preview offset path"
              onChange={(e) => setShowPreview(e.target.checked)}
            />
            <span>Preview</span>
          </label>

          {previewError && <div className="offset-error-msg">{previewError}</div>}

          <div className="btn-row">
            <button type="button" className="full-btn accent-btn" onClick={handleApply}>
              Apply Offset
            </button>
            <button type="button" className="full-btn" onClick={handleCancel}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
