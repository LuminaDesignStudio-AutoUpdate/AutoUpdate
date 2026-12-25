import React, { useEffect, useRef, useState } from "react";
import type { EditorStore } from "../state/editorStore";
import type { BitmapToolId, DisplayUnit, PointerDevice, ToolId, Vec2 } from "../types/document";
import { liveChannel } from "../state/liveChannel";
import { formatUnit } from "../core/units";

const TOOL_HINTS: Record<ToolId, string> = {
  select: "Click to select • Drag to move or resize • Hold Shift to lock axis or proportion",
  directSelect: "Drag anchors or handles • Hold Shift to lock horizontal/vertical/45° • Drag empty area to marquee anchors",
  pen: "Click to add corner • Drag for smooth curve • Double-click or Esc to finish",
  anchorPoint: "Click anchor for sharp corner • Drag anchor for smooth handles • Drag a curve to bend it",
  pencil: "Draw freehand to create smooth paths • Adjust smoothing in Properties • End near start to close",
  rect: "Drag to draw a rectangle • Hold Shift for a square • Hold Alt to draw from center",
  ellipse: "Drag to draw an ellipse • Hold Shift for a circle • Hold Alt to draw from center",
  line: "Drag to draw a straight line • Hold Shift to snap to 45° angles",
  type: "Click artboard to add text • Click a path for Type on Path • Ctrl+Shift+O converts to outlines",
  shapeBuilder: "Drag across overlapping shapes to merge • Hold Alt to erase • Click a region to split",
  gradient: "Drag across selection or group to set gradient • Click bar to add color stop • Drag stop off bar to delete",
  mesh: "Click a shape to create a color mesh • Click a node to recolor • Drag nodes to warp",
  eyedropper: "Click any object to copy its fill, stroke & weight • Hold Shift to sample a single color",
  artboard: "Drag handles to resize the artboard • Or drag on the canvas to draw a new size",
  hand: "Drag to pan the canvas • Scroll to zoom • Two-finger tap to Undo on touch screens"
};

const BITMAP_TOOL_HINTS: Record<BitmapToolId, string> = {
  "bitmap-brush": "Drag to paint • [ / ] size, Shift+[ / ] hardness • Alt+Click samples color • X swaps FG/BG",
  "bitmap-eraser": "Drag to erase pixels • [ / ] size, Shift+[ / ] hardness • 1–9 sets opacity",
  "bitmap-fill": "Click to flood fill contiguous pixels • Adjust tolerance in Properties • Alt+Click samples color",
  "bitmap-marquee": "Drag to select Rectangle or Ellipse • Shift adds, Alt subtracts • Adjust Feather in Properties",
  "bitmap-lasso": "Drag freehand loop to select pixels • Shift adds, Alt subtracts • Ctrl+D deselects",
  "bitmap-wand": "Click to select similar contiguous pixels • Shift adds, Alt subtracts • Adjust tolerance in Properties",
  "bitmap-move": "Drag inside to move pixels • Corner/edge handles resize (Shift locks ratio) • Top handle rotates (Shift snaps 15°)",
  "bitmap-crop": "Drag crop area on notebook • Click Apply Crop or Enter to crop all layers • Esc cancels",
  "bitmap-clone": "Alt+Click to set clone source point • Drag to stamp pixels from source",
  "bitmap-heal": "Alt+Click to set healing source • Drag to blend source texture with local tone",
  "bitmap-retouch": "Drag to Smudge, Blur, Sharpen, Dodge, or Burn • Switch mode & strength in Properties",
  "bitmap-eyedropper": "Hover for live color loupe • Click to sample into Bitmap Foreground Color",
  "bitmap-type": "Click notebook to place rasterized text • Enter or Apply commits to a new layer • Esc cancels"
};

interface StatusBarProps {
  store: EditorStore;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitView: () => void;
}

const deviceLabel = (d: PointerDevice) =>
  d === "pen" ? "Surface Pen" : d === "touch" ? "Touch" : "Mouse";

/** Cursor coordinates: written straight into the DOM from the live channel. */
const CursorReadout: React.FC<{ unit: DisplayUnit }> = React.memo(({ unit }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const unitRef = useRef<DisplayUnit>(unit);
  const lastPtRef = useRef<Vec2>({ x: 0, y: 0 });

  unitRef.current = unit;

  useEffect(() => {
    if (ref.current) {
      const pt = lastPtRef.current;
      ref.current.textContent = `X: ${formatUnit(pt.x, unit)}   Y: ${formatUnit(pt.y, unit)}`;
    }
  }, [unit]);

  useEffect(
    () =>
      liveChannel.subscribeCursor((pt) => {
        lastPtRef.current = pt;
        if (ref.current) {
          const u = unitRef.current;
          ref.current.textContent = `X: ${formatUnit(pt.x, u)}   Y: ${formatUnit(pt.y, u)}`;
        }
      }),
    []
  );
  return (
    <div ref={ref} className="status-coords">
      X: {formatUnit(0, unit)}   Y: {formatUnit(0, unit)}
    </div>
  );
});
CursorReadout.displayName = "CursorReadout";

/** Zoom percentage: stays live during wheel / pinch zooms. */
const ZoomReadout: React.FC<{ committedZoom: number }> = React.memo(({ committedZoom }) => {
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.textContent = `${Math.round(committedZoom * 100)}%`;
  }, [committedZoom]);
  useEffect(
    () =>
      liveChannel.subscribeZoom((z) => {
        if (ref.current) ref.current.textContent = `${Math.round(z * 100)}%`;
      }),
    []
  );
  return (
    <span ref={ref} className="zoom-readout">
      {Math.round(committedZoom * 100)}%
    </span>
  );
});
ZoomReadout.displayName = "ZoomReadout";

const DeviceBadge: React.FC = React.memo(() => {
  const [device, setDevice] = useState<PointerDevice>("mouse");
  useEffect(() => liveChannel.subscribeDevice(setDevice), []);
  return <span className={`pointer-badge ${device}`}>{deviceLabel(device)}</span>;
});
DeviceBadge.displayName = "DeviceBadge";

const StatusBarImpl: React.FC<StatusBarProps> = ({ store, onZoomIn, onZoomOut, onFitView }) => {
  const unit = store.doc.artboard.unit;
  return (
    <footer className="status-bar">
      <div className="zoom-controls">
        <button type="button" className="status-btn" onClick={onFitView} title="Fit artboard (Ctrl+0)">
          Fit
        </button>
        <button type="button" className="status-btn" onClick={onZoomOut} title="Zoom Out">
          −
        </button>
        <ZoomReadout committedZoom={store.viewport.zoom} />
        <button type="button" className="status-btn" onClick={onZoomIn} title="Zoom In">
          +
        </button>
      </div>

      <CursorReadout unit={unit} />

      <button
        type="button"
        className="status-btn unit-status-btn"
        onClick={store.toggleDocumentUnit}
        title="Switch measurement units between Inches (in) and Millimeters (mm)"
      >
        {unit}
      </button>

      {store.studioMode === "vector" && store.outlineView && (
        <span className="outline-badge" title="Outline wireframe mode active (Ctrl+Y)">
          Outline
        </span>
      )}

      <div className="status-hint" title={store.statusMessage}>
        {store.studioMode === "bitmap"
          ? BITMAP_TOOL_HINTS[store.activeBitmapTool]
          : TOOL_HINTS[store.activeTool]}
      </div>

      <div className="status-right">
        {(store.penOnlyDraw || store.stylusDetected) && (
          <span className="palm-badge" title="Single-finger touch drawing ignored; two-finger pan/zoom active">
            Palm Reject
          </span>
        )}
        <DeviceBadge />
      </div>
    </footer>
  );
};

export const StatusBar = React.memo(StatusBarImpl);
