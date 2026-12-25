import React from "react";
import type { EditorStore } from "../state/editorStore";
import type { AlignOp, AlignTarget, DistributeOp } from "../core/align";

interface AlignDef {
  op: AlignOp;
  label: string;
  icon: React.ReactNode;
}

interface DistDef {
  op: DistributeOp;
  label: string;
  icon: React.ReactNode;
}

const S = { stroke: "currentColor", strokeWidth: 1.3, fill: "none" } as const;
const BAR = "#2ef2d6";

// Clean-room inline SVG icons: gray object bars + a cyan reference edge/axis line.
const ALIGN_OPS: AlignDef[] = [
  {
    op: "left",
    label: "Align Left",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <line x1="2.5" y1="1.5" x2="2.5" y2="16.5" stroke={BAR} strokeWidth="1.5" />
        <rect x="4" y="3.5" width="11" height="4" fill="currentColor" fillOpacity="0.75" />
        <rect x="4" y="10.5" width="7" height="4" fill="currentColor" fillOpacity="0.75" />
      </svg>
    )
  },
  {
    op: "centerH",
    label: "Align Horizontal Center",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <line x1="9" y1="1.5" x2="9" y2="16.5" stroke={BAR} strokeWidth="1.5" />
        <rect x="3.5" y="3.5" width="11" height="4" fill="currentColor" fillOpacity="0.75" />
        <rect x="5.5" y="10.5" width="7" height="4" fill="currentColor" fillOpacity="0.75" />
      </svg>
    )
  },
  {
    op: "right",
    label: "Align Right",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <line x1="15.5" y1="1.5" x2="15.5" y2="16.5" stroke={BAR} strokeWidth="1.5" />
        <rect x="3" y="3.5" width="11" height="4" fill="currentColor" fillOpacity="0.75" />
        <rect x="7" y="10.5" width="7" height="4" fill="currentColor" fillOpacity="0.75" />
      </svg>
    )
  },
  {
    op: "top",
    label: "Align Top",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <line x1="1.5" y1="2.5" x2="16.5" y2="2.5" stroke={BAR} strokeWidth="1.5" />
        <rect x="3.5" y="4" width="4" height="11" fill="currentColor" fillOpacity="0.75" />
        <rect x="10.5" y="4" width="4" height="7" fill="currentColor" fillOpacity="0.75" />
      </svg>
    )
  },
  {
    op: "centerV",
    label: "Align Vertical Middle",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <line x1="1.5" y1="9" x2="16.5" y2="9" stroke={BAR} strokeWidth="1.5" />
        <rect x="3.5" y="3.5" width="4" height="11" fill="currentColor" fillOpacity="0.75" />
        <rect x="10.5" y="5.5" width="4" height="7" fill="currentColor" fillOpacity="0.75" />
      </svg>
    )
  },
  {
    op: "bottom",
    label: "Align Bottom",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <line x1="1.5" y1="15.5" x2="16.5" y2="15.5" stroke={BAR} strokeWidth="1.5" />
        <rect x="3.5" y="3" width="4" height="11" fill="currentColor" fillOpacity="0.75" />
        <rect x="10.5" y="7" width="4" height="7" fill="currentColor" fillOpacity="0.75" />
      </svg>
    )
  }
];

const DISTRIBUTE_OPS: DistDef[] = [
  {
    op: "centerH",
    label: "Distribute Horizontal Centers",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <line x1="3.5" y1="2" x2="3.5" y2="16" stroke={BAR} strokeWidth="1.3" strokeDasharray="2 1.5" />
        <line x1="9" y1="2" x2="9" y2="16" stroke={BAR} strokeWidth="1.3" strokeDasharray="2 1.5" />
        <line x1="14.5" y1="2" x2="14.5" y2="16" stroke={BAR} strokeWidth="1.3" strokeDasharray="2 1.5" />
        <rect x="2" y="4" width="3" height="10" fill="currentColor" fillOpacity="0.75" />
        <rect x="7.5" y="5.5" width="3" height="7" fill="currentColor" fillOpacity="0.75" />
        <rect x="13" y="3" width="3" height="12" fill="currentColor" fillOpacity="0.75" />
      </svg>
    )
  },
  {
    op: "centerV",
    label: "Distribute Vertical Centers",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <line x1="2" y1="3.5" x2="16" y2="3.5" stroke={BAR} strokeWidth="1.3" strokeDasharray="2 1.5" />
        <line x1="2" y1="9" x2="16" y2="9" stroke={BAR} strokeWidth="1.3" strokeDasharray="2 1.5" />
        <line x1="2" y1="14.5" x2="16" y2="14.5" stroke={BAR} strokeWidth="1.3" strokeDasharray="2 1.5" />
        <rect x="4" y="2" width="10" height="3" fill="currentColor" fillOpacity="0.75" />
        <rect x="5.5" y="7.5" width="7" height="3" fill="currentColor" fillOpacity="0.75" />
        <rect x="3" y="13" width="12" height="3" fill="currentColor" fillOpacity="0.75" />
      </svg>
    )
  },
  {
    op: "spaceH",
    label: "Even Horizontal Spacing",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <rect x="1.5" y="3.5" width="3" height="11" fill="currentColor" fillOpacity="0.75" />
        <rect x="7.5" y="3.5" width="3" height="11" fill="currentColor" fillOpacity="0.75" />
        <rect x="13.5" y="3.5" width="3" height="11" fill="currentColor" fillOpacity="0.75" />
        <line x1="5.5" y1="9" x2="6.5" y2="9" {...S} stroke={BAR} strokeWidth="2" />
        <line x1="11.5" y1="9" x2="12.5" y2="9" {...S} stroke={BAR} strokeWidth="2" />
      </svg>
    )
  },
  {
    op: "spaceV",
    label: "Even Vertical Spacing",
    icon: (
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <rect x="3.5" y="1.5" width="11" height="3" fill="currentColor" fillOpacity="0.75" />
        <rect x="3.5" y="7.5" width="11" height="3" fill="currentColor" fillOpacity="0.75" />
        <rect x="3.5" y="13.5" width="11" height="3" fill="currentColor" fillOpacity="0.75" />
        <line x1="9" y1="5.5" x2="9" y2="6.5" stroke={BAR} strokeWidth="2" />
        <line x1="9" y1="11.5" x2="9" y2="12.5" stroke={BAR} strokeWidth="2" />
      </svg>
    )
  }
];

const TARGETS: { id: AlignTarget; label: string; tip: string }[] = [
  { id: "selection", label: "Selection", tip: "Align to the bounds of the selection (a single object aligns to the Artboard)" },
  { id: "artboard", label: "Artboard", tip: "Align to the artboard edges and center" },
  { id: "keyObject", label: "Key Object", tip: "Align other objects to the Key Object, which stays fixed" }
];

export const AlignPanel: React.FC<{ store: EditorStore }> = ({ store }) => {
  if (store.studioMode === "bitmap") {
    const nb = store.activeBitmapNotebook;
    const hasSel = Boolean(store.bitmapSelection?.bounds);
    const disabled = !nb;
    return (
      <div className="panel-body align-panel" data-testid="align-panel">
        <div className="pf-group-label">
          {hasSel ? "Align Pixel Selection to Notebook" : "Align Active Layer to Notebook"}
        </div>
        <div className="align-grid align-grid-6">
          {ALIGN_OPS.map((item) => (
            <button
              key={item.op}
              type="button"
              className="align-btn"
              disabled={disabled}
              title={disabled ? "Create or select a Bitmap Notebook first" : `${item.label} (to Notebook bounds)`}
              aria-label={item.label}
              data-align-op={item.op}
              onClick={() => void store.alignActiveBitmapLayer(item.op)}
            >
              {item.icon}
            </button>
          ))}
        </div>
        <div className="hint-text panel-helper-hint">
          {hasSel
            ? "Aligns the active pixel selection inside the notebook."
            : "Aligns the active layer's non-transparent pixels inside the notebook."}
        </div>
      </div>
    );
  }

  const count = store.alignUnitCount;
  const target = store.alignTarget;
  const alignDisabled = count === 0 || (target === "keyObject" && count < 2);
  const distDisabled = count < 3;

  const targetWord = target === "keyObject" ? "Key Object" : target === "artboard" || count === 1 ? "Artboard" : "Selection";

  const alignTip = (label: string) => {
    if (count === 0) return label + " — select an object first";
    if (target === "keyObject" && count < 2) return label + " — Key Object alignment needs 2+ objects";
    return label + " (to " + targetWord + ")";
  };
  const distTip = (label: string) =>
    distDisabled ? label + " — select 3+ objects" : label + " (outermost objects stay fixed)";

  return (
    <div className="panel-body align-panel" data-testid="align-panel">
      <div className="pf-group-label">Align To</div>
      <div className="align-target-seg" role="radiogroup" aria-label="Align To">
        {TARGETS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={target === t.id}
            className={"align-seg-btn" + (target === t.id ? " active" : "")}
            title={t.tip}
            data-align-target={t.id}
            onClick={() => store.setAlignTarget(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {target === "keyObject" && (
        <div className="align-key-row" data-testid="align-key-row">
          <span className="align-key-label" title="The Key Object stays fixed; click any selected object on canvas to promote it">
            Key: <strong>{count > 0 && store.keyObjectName ? store.keyObjectName : "—"}</strong>
          </span>
          <button
            type="button"
            className="mini-btn"
            disabled={count < 2}
            title="Pick the next selected object as the Key Object"
            aria-label="Next Key Object"
            onClick={() => store.cycleKeyObject()}
          >
            Next ⟳
          </button>
        </div>
      )}

      <div className="pf-group-label">Align Objects</div>
      <div className="align-grid align-grid-6">
        {ALIGN_OPS.map((item) => (
          <button
            key={item.op}
            type="button"
            className="align-btn"
            disabled={alignDisabled}
            title={alignTip(item.label)}
            aria-label={item.label}
            data-align-op={item.op}
            onClick={() => store.alignSelectedPaths(item.op)}
          >
            {item.icon}
          </button>
        ))}
      </div>

      <div className="pf-group-label">Distribute Objects</div>
      <div className="align-grid align-grid-4">
        {DISTRIBUTE_OPS.map((item) => (
          <button
            key={item.op}
            type="button"
            className="align-btn"
            disabled={distDisabled}
            title={distTip(item.label)}
            aria-label={item.label}
            data-distribute-op={item.op}
            onClick={() => store.distributeSelectedPaths(item.op)}
          >
            {item.icon}
          </button>
        ))}
      </div>

      {count === 0 ? (
        <div className="hint-text panel-helper-hint">Select 2+ objects (or switch Align To → Artboard).</div>
      ) : distDisabled ? (
        <div className="hint-text">Distribute needs 3+ objects{count === 1 ? " (groups count as one)" : ""}.</div>
      ) : null}
    </div>
  );
};
