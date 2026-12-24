import React from "react";
import type { EditorStore } from "../state/editorStore";
import type { PathfinderOp } from "../core/pathfinder";
import { OffsetPathSection } from "./OffsetPathSection";

interface OpDef {
  op: PathfinderOp;
  label: string;
  tip: string;
  icon: React.ReactNode;
}

const SHAPE_MODES: OpDef[] = [
  {
    op: "unite",
    label: "Unite",
    tip: "Combine all selected shapes into one unified outline",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 2H10V6H14V14H6V10H2V2Z" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  },
  {
    op: "subtract",
    label: "Minus Front",
    tip: "Subtract front shape(s) from the back-most shape",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 2H10V6H6V10H2V2Z" fill="currentColor" fillOpacity="0.32" stroke="currentColor" strokeWidth="1.3" />
        <rect x="6" y="6" width="8" height="8" stroke="currentColor" strokeWidth="1.1" strokeDasharray="2 1.5" />
      </svg>
    )
  },
  {
    op: "intersect",
    label: "Intersect",
    tip: "Keep only the overlapping area shared by selected shapes",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="2" y="2" width="8" height="8" stroke="currentColor" strokeWidth="1" strokeOpacity="0.5" />
        <rect x="6" y="6" width="8" height="8" stroke="currentColor" strokeWidth="1" strokeOpacity="0.5" />
        <rect x="6" y="6" width="4" height="4" fill="currentColor" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    )
  },
  {
    op: "exclude",
    label: "Exclude",
    tip: "Keep non-overlapping areas and punch out overlaps (XOR)",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 2H10V6H6V10H2V2Z" fill="currentColor" fillOpacity="0.32" stroke="currentColor" strokeWidth="1.2" />
        <path d="M10 6H14V14H6V10H10V6Z" fill="currentColor" fillOpacity="0.32" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    )
  }
];

const PATHFINDERS: OpDef[] = [
  {
    op: "divide",
    label: "Divide",
    tip: "Split all overlapping regions into separate editable shapes",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="2" y="2" width="8" height="8" stroke="currentColor" strokeWidth="1.2" />
        <rect x="6" y="6" width="8" height="8" stroke="currentColor" strokeWidth="1.2" />
        <line x1="6" y1="6" x2="10" y2="10" stroke="currentColor" strokeWidth="1" />
      </svg>
    )
  },
  {
    op: "trim",
    label: "Trim",
    tip: "Remove hidden overlapping parts of lower shapes",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 2H10V6H6V10H2V2Z" stroke="currentColor" strokeWidth="1.2" />
        <rect x="6" y="6" width="8" height="8" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  },
  {
    op: "merge",
    label: "Merge",
    tip: "Trim hidden overlaps and unite adjacent shapes with the same fill",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path d="M2 2H10V6H14V14H6V10H2V2Z" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="8" cy="8" r="1.5" fill="currentColor" />
      </svg>
    )
  },
  {
    op: "crop",
    label: "Crop",
    tip: "Clip lower shapes to the boundary of the topmost shape",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="5" y="5" width="9" height="9" stroke="currentColor" strokeWidth="1.1" strokeDasharray="2 1.5" />
        <rect x="5" y="5" width="5" height="5" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  },
  {
    op: "outline",
    label: "Outline",
    tip: "Convert overlapping shape boundaries into stroked open segments",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="2" y="2" width="8" height="8" stroke="currentColor" strokeWidth="1.2" />
        <rect x="6" y="6" width="8" height="8" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    )
  },
  {
    op: "minusBack",
    label: "Minus Back",
    tip: "Subtract back shape(s) from the front-most shape",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <rect x="2" y="2" width="8" height="8" stroke="currentColor" strokeWidth="1.1" strokeDasharray="2 1.5" />
        <path d="M10 6H14V14H6V10H10V6Z" fill="currentColor" fillOpacity="0.32" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    )
  }
];

export const PathfinderPanelBody: React.FC<{ store: EditorStore }> = ({ store }) => {
  const closedCount = store.selectedPaths.filter(
    (p) => p.visible && !p.locked && p.closed && p.kind !== "text" && p.anchors.length >= 3
  ).length;
  const disabled = closedCount < 2;

  return (
    <div className="panel-body">
      <div className="pf-group-label">Shape Modes</div>
      <div className="pf-grid pf-grid-4">
        {SHAPE_MODES.map((item) => (
          <button
            key={item.op}
            type="button"
            className="pf-btn"
            disabled={disabled}
            title={item.tip}
            aria-label={`Pathfinder ${item.label}`}
            onClick={() => store.runPathfinder(item.op)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="pf-group-label">Pathfinders</div>
      <div className="pf-grid pf-grid-3">
        {PATHFINDERS.map((item) => (
          <button
            key={item.op}
            type="button"
            className="pf-btn"
            disabled={disabled}
            title={item.tip}
            aria-label={`Pathfinder ${item.label}`}
            onClick={() => store.runPathfinder(item.op)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {disabled && (
        <div className="hint-text panel-helper-hint">Select 2 or more shapes to combine or cut them.</div>
      )}
    </div>
  );
};

/** Pathfinder tab body: boolean / pathfinder operations, then Offset Path underneath. */
export const PathfinderPanel: React.FC<{ store: EditorStore }> = ({ store }) => (
  <>
    <PathfinderPanelBody store={store} />
    <div className="pathfinder-offset-wrap">
      <OffsetPathSection store={store} />
    </div>
  </>
);
