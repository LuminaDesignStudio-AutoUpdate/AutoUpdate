import React, { useMemo, useRef } from "react";
import type { EditorStore } from "../state/editorStore";
import type { FillGradient, GradientType } from "../types/document";
import {
  clamp01,
  createDefaultGradient,
  gradientAngleDeg,
  hexWithOpacity,
  reverseGradientStops,
  addGradientStopInWidestGap,
  insertGradientStopAt,
  setGradientAngleDeg,
  sortGradientStops
} from "../core/gradient";

export const GradientPanel: React.FC<{ store: EditorStore }> = ({ store }) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const eligible = store.selectedPaths.filter((p) => !p.locked && p.kind !== "text");
  const primary = eligible[0] ?? null;
  const activeGrad: FillGradient | null = primary?.fillGradient ?? null;

  const sortedStops = useMemo(
    () => (activeGrad ? sortGradientStops(activeGrad.stops) : []),
    [activeGrad]
  );

  // Shared with the on-canvas Gradient Tool (G) via the editor store.
  const selectedStopId = store.selectedGradientStopId;
  const setSelectedStopId = (id: string | null) => store.selectGradientStop(id, true);

  const activeStop = useMemo(() => {
    if (sortedStops.length === 0) return null;
    return sortedStops.find((s) => s.id === selectedStopId) ?? sortedStops[0];
  }, [sortedStops, selectedStopId]);

  const applyGradient = (next: FillGradient, commit = true) => {
    store.setFillGradientOnSelected(next, commit);
  };

  const handleSetType = (type: GradientType) => {
    if (!primary) return;
    if (!activeGrad) {
      const fresh = createDefaultGradient(primary.style.fill, type);
      setSelectedStopId(fresh.stops[0].id);
      applyGradient(fresh, true);
      return;
    }
    if (activeGrad.type === type) return;
    const next: FillGradient =
      type === "radial"
        ? { ...activeGrad, type: "radial", x1: 0.5, y1: 0.5, x2: 1, y2: 0.5 }
        : { ...activeGrad, type: "linear", x1: 0, y1: 0.5, x2: 1, y2: 0.5 };
    applyGradient(next, true);
  };

  const handleClear = () => {
    if (!primary || !activeGrad) return;
    store.setFillGradientOnSelected(null, true);
    store.selectGradientStop(null, false);
  };

  const handleReverse = () => {
    if (!activeGrad) return;
    applyGradient(reverseGradientStops(activeGrad), true);
  };

  const handleAngleChange = (raw: string) => {
    if (!activeGrad) return;
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    applyGradient(setGradientAngleDeg(activeGrad, val), true);
  };

  const handleBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-stop-thumb]")) return;
    if (!primary) return;
    const bar = barRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const offset = clamp01((e.clientX - rect.left) / Math.max(1, rect.width));

    if (!activeGrad) {
      const fresh = createDefaultGradient(primary.style.fill, "linear");
      setSelectedStopId(fresh.stops[0].id);
      applyGradient(fresh, true);
      return;
    }

    const { gradient: withStop, stop: newStop } = insertGradientStopAt(activeGrad, offset);
    setSelectedStopId(newStop.id);
    applyGradient(
      withStop,
      true
    );
  };

  const handleThumbPointerDown = (e: React.PointerEvent<HTMLButtonElement>, stopId: string) => {
    e.stopPropagation();
    e.preventDefault();
    setSelectedStopId(stopId);
    if (!activeGrad) return;
    const bar = barRef.current;
    if (!bar) return;

    const baseGrad = activeGrad;
    let latestGrad = baseGrad;

    const onMove = (ev: PointerEvent) => {
      const rect = bar.getBoundingClientRect();
      const offset = Math.round(clamp01((ev.clientX - rect.left) / Math.max(1, rect.width)) * 1000) / 1000;
      latestGrad = {
        ...baseGrad,
        stops: sortGradientStops(
          baseGrad.stops.map((s) => (s.id === stopId ? { ...s, offset } : s))
        )
      };
      applyGradient(latestGrad, false);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      applyGradient(latestGrad, true);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const handleStopColorChange = (color: string) => {
    if (!activeGrad || !activeStop) return;
    applyGradient(
      {
        ...activeGrad,
        stops: activeGrad.stops.map((s) => (s.id === activeStop.id ? { ...s, color } : s))
      },
      true
    );
  };

  const handleStopOpacityChange = (pctStr: string) => {
    if (!activeGrad || !activeStop) return;
    const pct = Math.max(0, Math.min(100, Number(pctStr) || 0));
    applyGradient(
      {
        ...activeGrad,
        stops: activeGrad.stops.map((s) =>
          s.id === activeStop.id ? { ...s, opacity: Math.round(pct) / 100 } : s
        )
      },
      true
    );
  };

  const handleAddStop = () => {
    if (!primary) return;
    if (!activeGrad) {
      const fresh = createDefaultGradient(primary.style.fill, "linear");
      setSelectedStopId(fresh.stops[0].id);
      applyGradient(fresh, true);
      return;
    }
    const { gradient, stop } = addGradientStopInWidestGap(activeGrad);
    setSelectedStopId(stop.id);
    applyGradient(gradient, true);
  };

  const handleDeleteStop = () => {
    if (!activeGrad || !activeStop || activeGrad.stops.length <= 2) return;
    const remaining = activeGrad.stops.filter((s) => s.id !== activeStop.id);
    setSelectedStopId(remaining[0]?.id ?? null);
    applyGradient({ ...activeGrad, stops: sortGradientStops(remaining) }, true);
  };

  const barCss = useMemo(() => {
    if (!activeGrad || sortedStops.length < 2) {
      return "linear-gradient(90deg, #2ef2d6 0%, #a855f7 100%)";
    }
    const parts = sortedStops.map(
      (s) => `${hexWithOpacity(s.color, s.opacity)} ${Math.round(s.offset * 1000) / 10}%`
    );
    return `linear-gradient(90deg, ${parts.join(", ")})`;
  }, [activeGrad, sortedStops]);

  const angleDeg = activeGrad ? gradientAngleDeg(activeGrad) : 0;

  return (
    <div className="gradient-panel">
      <div className="prop-grid-3">
        <button
          type="button"
          className={`mini-btn ${activeGrad?.type === "linear" ? "active" : ""}`}
          disabled={!primary}
          onClick={() => handleSetType("linear")}
          title="Apply Linear Gradient"
        >
          Linear
        </button>
        <button
          type="button"
          className={`mini-btn ${activeGrad?.type === "radial" ? "active" : ""}`}
          disabled={!primary}
          onClick={() => handleSetType("radial")}
          title="Apply Radial Gradient"
        >
          Radial
        </button>
        <button
          type="button"
          className="mini-btn"
          disabled={!activeGrad}
          onClick={handleClear}
          title="Clear gradient back to solid fill"
        >
          Clear
        </button>
      </div>

      {!primary ? (
        <div className="empty-hint">Select a vector shape to edit its gradient fill (G).</div>
      ) : (
        <>
          <div className="grad-add-row">
            <span className="field-label">
              {activeGrad ? `${activeGrad.stops.length} stops` : "No gradient"}
            </span>
            <button
              type="button"
              className="mini-btn accent-btn grad-add-stop-btn"
              disabled={!primary}
              onClick={handleAddStop}
              title="Add a color stop in the widest gap (or click the ramp below)"
            >
              + Add Stop
            </button>
          </div>

          {/* Interactive Gradient Ramp + Draggable Stops */}
          <div className="grad-bar-wrap">
            <div
              ref={barRef}
              className="grad-bar"
              style={{ background: barCss }}
              onClick={handleBarClick}
              title="Click ramp to add a color stop; drag stops to reposition"
            >
              {sortedStops.map((s) => {
                const isSelected = activeStop?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    data-stop-thumb={s.id}
                    className={`grad-stop-thumb ${isSelected ? "selected" : ""}`}
                    style={{
                      left: `${s.offset * 100}%`,
                      backgroundColor: s.color
                    }}
                    title={`Stop ${Math.round(s.offset * 100)}% (${s.color})`}
                    aria-label={`Gradient stop at ${Math.round(s.offset * 100)}%`}
                    onPointerDown={(e) => handleThumbPointerDown(e, s.id)}
                  />
                );
              })}
            </div>
          </div>

          {!activeGrad ? (
            <button
              type="button"
              className="full-btn accent-btn"
              onClick={() => handleSetType("linear")}
            >
              Apply Linear Gradient
            </button>
          ) : (
            <>
              <div className="prop-grid-2">
                <label className="grad-field">
                  <span className="field-label">Angle °</span>
                  <input
                    type="number"
                    className="num-input"
                    min={0}
                    max={360}
                    step={5}
                    value={angleDeg}
                    aria-label="Gradient angle"
                    onChange={(e) => handleAngleChange(e.target.value)}
                  />
                </label>
                <div className="grad-field">
                  <span className="field-label">Stops</span>
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={handleReverse}
                    title="Reverse gradient stop order"
                  >
                    ⇄ Reverse
                  </button>
                </div>
              </div>

              {activeStop && (
                <div className="grad-stop-editor">
                  <div className="grad-stop-row">
                    <span className="field-label">Stop Color</span>
                    <div className="grad-color-pair">
                      <input
                        type="color"
                        className="grad-color-input"
                        value={activeStop.color}
                        aria-label="Gradient stop color"
                        onChange={(e) => handleStopColorChange(e.target.value)}
                      />
                      <span className="grad-hex-readout">{activeStop.color.toUpperCase()}</span>
                    </div>
                  </div>
                  <div className="grad-stop-row">
                    <span className="field-label">
                      Opacity ({Math.round(activeStop.opacity * 100)}%)
                    </span>
                    <input
                      type="range"
                      className="grad-opacity-slider"
                      min={0}
                      max={100}
                      value={Math.round(activeStop.opacity * 100)}
                      aria-label="Gradient stop opacity"
                      onChange={(e) => handleStopOpacityChange(e.target.value)}
                    />
                  </div>
                  <div className="grad-stop-footer">
                    <span className="grad-pos-label">
                      Pos: {Math.round(activeStop.offset * 100)}%
                    </span>
                    <button
                      type="button"
                      className="mini-btn"
                      disabled={activeGrad.stops.length <= 2}
                      onClick={handleDeleteStop}
                      title="Delete selected stop"
                    >
                      Delete Stop
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
};
