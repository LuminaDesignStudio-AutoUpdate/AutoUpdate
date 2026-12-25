import { propsEqualIgnoringViewport } from "./memoCompare";
import React, { useCallback, useRef, useState } from "react";
import type { EditorStore } from "../state/editorStore";
import type { BitmapToolId, ToolId } from "../types/document";
import {
  AnchorPointIcon,
  ArtboardToolIcon,
  DirectSelectIcon,
  EllipseIcon,
  EyedropperIcon,
  GradientIcon,
  HandIcon,
  LineIcon,
  MeshIcon,
  PencilIcon,
  PenIcon,
  RectIcon,
  SelectIcon,
  ShapeBuilderIcon,
  SwapIcon,
  TypeIcon
} from "./Icons";

interface ToolDef {
  id: ToolId;
  label: string;
  shortcut: string;
  tip: string;
  icon: React.ReactNode;
}

const TOOL_GROUPS: ToolDef[][] = [
  [
    { id: "select", label: "Select Tool", shortcut: "V", tip: "Select, move, resize, or rotate objects", icon: <SelectIcon /> },
    { id: "directSelect", label: "Direct Select", shortcut: "A", tip: "Move anchor points & curve handles (Shift locks axis)", icon: <DirectSelectIcon /> }
  ],
  [
    { id: "pen", label: "Pen Tool", shortcut: "P", tip: "Click for corners, click & drag for smooth curves", icon: <PenIcon /> },
    { id: "anchorPoint", label: "Anchor Point", shortcut: "⇧C", tip: "Click to make sharp corner, drag to pull curve handles", icon: <AnchorPointIcon /> },
    { id: "pencil", label: "Pencil Tool", shortcut: "N", tip: "Draw smooth freehand vector strokes with mouse or stylus", icon: <PencilIcon /> },
    { id: "type", label: "Type Tool", shortcut: "T", tip: "Click canvas to add text, or click a path for Type on Path", icon: <TypeIcon /> }
  ],
  [
    { id: "rect", label: "Rectangle Tool", shortcut: "M", tip: "Drag to draw rectangles (hold Shift for a square)", icon: <RectIcon /> },
    { id: "ellipse", label: "Ellipse Tool", shortcut: "L", tip: "Drag to draw ovals (hold Shift for a perfect circle)", icon: <EllipseIcon /> },
    { id: "line", label: "Line Tool", shortcut: "\\", tip: "Drag to draw straight lines (hold Shift for 45° angles)", icon: <LineIcon /> }
  ],
  [
    { id: "shapeBuilder", label: "Shape Builder", shortcut: "⇧M", tip: "Drag across overlapping shapes to merge (Alt to erase)", icon: <ShapeBuilderIcon /> },
    { id: "gradient", label: "Gradient Tool", shortcut: "G", tip: "Drag across a shape or group to aim a smooth color blend", icon: <GradientIcon /> },
    { id: "mesh", label: "Gradient Mesh", shortcut: "U", tip: "Click a shape to create a 2D color grid and warp nodes", icon: <MeshIcon /> },
    { id: "eyedropper", label: "Eyedropper", shortcut: "I", tip: "Click any shape to copy its fill, stroke, and weight", icon: <EyedropperIcon /> }
  ],
  [
    { id: "artboard", label: "Artboard Tool", shortcut: "⇧O", tip: "Drag edges to resize the canvas or draw a new artboard", icon: <ArtboardToolIcon /> },
    { id: "hand", label: "Hand Tool", shortcut: "H", tip: "Drag to pan around the canvas (or hold Space anytime)", icon: <HandIcon /> }
  ]
];


interface BitmapToolDef {
  id: BitmapToolId;
  label: string;
  shortcut: string;
  tip: string;
  icon: React.ReactNode;
}

const BrushToolIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18.37 2.63 14 7l-1.59-1.59a2 2 0 0 0-2.82 0L8 7l9 9 1.59-1.59a2 2 0 0 0 0-2.82L17 10l4.37-4.37a2.12 2.12 0 1 0-3-3Z" />
    <path d="M9 8c-2 3-4 3.5-7 4l8 10c2-1 6-5 6-7" />
  </svg>
);

const EraserToolIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
    <path d="M22 21H7" />
    <path d="m5 11 9 9" />
  </svg>
);

const FillBucketIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z" />
    <path d="m5 2 5 5" />
    <path d="M2 13h15" />
    <path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z" />
  </svg>
);

const LassoToolIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M7 22a5 5 0 0 1-2-4" />
    <path d="M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1" />
    <circle cx="5" cy="16" r="2" />
  </svg>
);

const MagicWandIcon: React.FC = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="m15 4-1 2 2 1-2 1 1 2-2-1-1 2-1-2-2 1 1-2-2-1 2-1-1-2 2 1 1-2 1 2Z" />
    <path d="m3 21 9-9" />
    <path d="M18 11v2M20 12h-2" />
  </svg>
);

const MarqueeIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.2 1.6" aria-hidden="true">
    <rect x="2.2" y="3" width="11.6" height="10" rx="1" />
  </svg>
);
const CropIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 1.5v10h10" />
    <path d="M1.5 4.5h10v10" />
  </svg>
);
const CloneStampIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="4.2" r="2.2" />
    <path d="M6.4 6.2 5.6 9.5h4.8L9.6 6.2" />
    <rect x="2.5" y="9.5" width="11" height="2.8" rx="0.8" />
    <line x1="3" y1="14" x2="13" y2="14" />
  </svg>
);
const HealBrushIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.4" y="5.2" width="11.2" height="5.6" rx="2.6" transform="rotate(-35 8 8)" />
    <circle cx="7.4" cy="7.4" r="0.7" fill="currentColor" />
    <circle cx="9.2" cy="8.8" r="0.7" fill="currentColor" />
  </svg>
);
const RetouchDropIcon: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.2C8 2.2 3.5 7.5 3.5 10.3a4.5 4.5 0 0 0 9 0C12.5 7.5 8 2.2 8 2.2Z" />
  </svg>
);

const BITMAP_TOOL_GROUPS: BitmapToolDef[][] = [
  [
    { id: "bitmap-move", label: "Move / Manipulate", shortcut: "V", tip: "Move, resize, or rotate selected pixels (or the active layer). Shift keeps aspect ratio / snaps rotation to 15°", icon: <SelectIcon /> },
    { id: "bitmap-marquee", label: "Marquee Select", shortcut: "M", tip: "Rectangle or Ellipse pixel selection with Feather (Shift adds, Alt subtracts)", icon: <MarqueeIcon /> },
    { id: "bitmap-lasso", label: "Lasso Select", shortcut: "L", tip: "Freehand raster selection (Shift adds, Alt subtracts, Ctrl+D deselects)", icon: <LassoToolIcon /> },
    { id: "bitmap-wand", label: "Magic Wand", shortcut: "W", tip: "Select contiguous similar pixels (Shift adds, Alt subtracts)", icon: <MagicWandIcon /> },
    { id: "bitmap-crop", label: "Crop Tool", shortcut: "C", tip: "Drag to crop all layers of the active Bitmap Notebook", icon: <CropIcon /> }
  ],
  [
    { id: "bitmap-brush", label: "Brush Tool", shortcut: "B", tip: "Paint smooth strokes on active raster layer or layer mask ([ / ] size, Alt to sample)", icon: <BrushToolIcon /> },
    { id: "bitmap-eraser", label: "Eraser Tool", shortcut: "E", tip: "Erase pixels on active raster layer ([ / ] size, stylus pressure supported)", icon: <EraserToolIcon /> },
    { id: "bitmap-fill", label: "Fill Bucket", shortcut: "K", tip: "Contiguous flood fill with tolerance (clips to selection, Alt to sample)", icon: <FillBucketIcon /> },
    { id: "bitmap-type", label: "Type Tool", shortcut: "T", tip: "Add rasterized text on a new layer (uses the bitmap foreground color)", icon: <TypeIcon /> }
  ],
  [
    { id: "bitmap-clone", label: "Clone Stamp", shortcut: "S", tip: "Alt+Click to pick source point, then drag to copy pixels", icon: <CloneStampIcon /> },
    { id: "bitmap-heal", label: "Healing Brush", shortcut: "J", tip: "Alt+Click to pick source, then drag to blend texture with local tone", icon: <HealBrushIcon /> },
    { id: "bitmap-retouch", label: "Retouch (Smudge/Blur/Sharpen/Dodge/Burn)", shortcut: "R", tip: "Smudge, Blur, Sharpen, Dodge, or Burn pixels (choose mode in Properties)", icon: <RetouchDropIcon /> },
    { id: "bitmap-eyedropper", label: "Eyedropper", shortcut: "I", tip: "Sample color with live loupe (or hold Alt with Brush / Fill) into the bitmap foreground color", icon: <EyedropperIcon /> }
  ]
];

export type ToolRailMode = "wide" | "slim";
const TOOL_RAIL_MODE_KEY = "lumina.toolrail.mode";
const SLIM_WIDTH = 52;
const WIDE_WIDTH = 86;
const SNAP_MIDPOINT = (SLIM_WIDTH + WIDE_WIDTH) / 2; // 69px

function readStoredMode(): ToolRailMode {
  try {
    return window.localStorage.getItem(TOOL_RAIL_MODE_KEY) === "slim" ? "slim" : "wide";
  } catch {
    return "wide";
  }
}

const ToolRailImpl: React.FC<{ store: EditorStore }> = ({ store }) => {
  const { activeStyle, colorTarget, setColorTarget, swapFillStroke, applySwatchColor } = store;
  const [mode, setModeState] = useState<ToolRailMode>(readStoredMode);
  const [dragging, setDragging] = useState(false);
  const railRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ pointerId: number; left: number } | null>(null);

  const setMode = useCallback((next: ToolRailMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(TOOL_RAIL_MODE_KEY, next);
    } catch {
      /* storage unavailable — keep in-memory mode */
    }
  }, []);
  const toggleMode = () => setMode(mode === "wide" ? "slim" : "wide");

  const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rail = railRef.current;
    if (!rail) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current = { pointerId: e.pointerId, left: rail.getBoundingClientRect().left };
    setDragging(true);
  };
  const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const w = e.clientX - d.left;
    const next: ToolRailMode = w < SNAP_MIDPOINT ? "slim" : "wide";
    if (next !== mode) setMode(next);
  };
  const onHandlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  return (
    <aside
      ref={railRef}
      className={`tool-rail tool-rail-${mode}`}
      data-mode={mode}
      aria-label={store.studioMode === "bitmap" ? "Bitmap tools" : "Vector tools"}
    >
      <button
        type="button"
        className="tool-rail-toggle"
        title={mode === "wide" ? "Slim toolbar (1 column)" : "Wide toolbar (2 columns)"}
        aria-label={mode === "wide" ? "Switch to slim toolbar" : "Switch to wide toolbar"}
        aria-pressed={mode === "slim"}
        onClick={toggleMode}
      >
        {mode === "wide" ? "‹" : "›"}
      </button>
      <div className="tool-groups">
        {store.studioMode === "bitmap"
          ? BITMAP_TOOL_GROUPS.map((group, gi) => (
              <React.Fragment key={"bm-" + gi}>
                {gi > 0 && <div className="tool-group-divider" />}
                <div className="tool-grid">
                  {group.map((tool) => {
                    const active = store.activeBitmapTool === tool.id;
                    const fullTip = `${tool.label} (${tool.shortcut}) — ${tool.tip}`;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        className={`tool-btn ${active ? "active" : ""}`}
                        title={fullTip}
                        aria-label={`${tool.label} (${tool.shortcut})`}
                        aria-pressed={active}
                        onClick={() => store.setActiveBitmapTool(tool.id)}
                      >
                        {tool.icon}
                        <span className="tool-shortcut">{tool.shortcut}</span>
                      </button>
                    );
                  })}
                </div>
              </React.Fragment>
            ))
          : TOOL_GROUPS.map((group, gi) => (
              <React.Fragment key={gi}>
                {gi > 0 && <div className="tool-group-divider" />}
                <div className="tool-grid">
                  {group.map((tool) => {
                    const active = store.activeTool === tool.id;
                    const fullTip = `${tool.label} (${tool.shortcut}) — ${tool.tip}`;
                    return (
                      <button
                        key={tool.id}
                        type="button"
                        className={`tool-btn ${active ? "active" : ""}`}
                        title={fullTip}
                        aria-label={`${tool.label} (${tool.shortcut})`}
                        aria-pressed={active}
                        onClick={() => store.setActiveTool(tool.id)}
                      >
                        {tool.icon}
                        <span className="tool-shortcut">{tool.shortcut}</span>
                      </button>
                    );
                  })}
                </div>
              </React.Fragment>
            ))}
      </div>

      {store.studioMode === "bitmap" ? (
      <div className="swatch-widget bitmap-color-widget" aria-label="Bitmap foreground and background colors">
        <div className="swatch-pair-row">
          <div className="swatch-tile-group">
            <span className="swatch-micro-label">FG</span>
            <button
              type="button"
              className="swatch-box fill-box focused"
              title={`Foreground color: ${store.bitmapForegroundColor} — used by Brush, Fill, and Type`}
              aria-label={`Bitmap foreground color: ${store.bitmapForegroundColor}`}
              style={{ background: store.bitmapForegroundColor }}
            />
          </div>
          <div className="swatch-tile-group">
            <span className="swatch-micro-label">BG</span>
            <button
              type="button"
              className="swatch-box stroke-box"
              title={`Background color: ${store.bitmapBackgroundColor}`}
              aria-label={`Bitmap background color: ${store.bitmapBackgroundColor}`}
              style={{ background: store.bitmapBackgroundColor }}
            />
          </div>
        </div>
        <div className="swatch-action-row">
          <button
            type="button"
            className="swatch-swap-btn"
            title="Swap Foreground & Background (X)"
            aria-label="Swap bitmap foreground and background"
            onClick={() => store.swapBitmapColors()}
          >
            <SwapIcon />
          </button>
          <button
            type="button"
            className="swatch-none-btn"
            title="Reset foreground/background colors (D)"
            aria-label="Reset bitmap colors"
            onClick={() => store.resetBitmapColors()}
          >
            Reset
          </button>
        </div>
      </div>
      ) : (
      <div className="swatch-widget" aria-label="Fill and Stroke controls">
        <div className="swatch-pair-row">
          <div className="swatch-tile-group">
            <span className="swatch-micro-label">FILL</span>
            <button
              type="button"
              className={`swatch-box fill-box ${colorTarget === "fill" ? "focused" : ""}`}
              title={`Fill color: ${activeStyle.fill ?? "None"} — click to edit fill`}
              aria-label={`Fill color: ${activeStyle.fill ?? "None"}`}
              aria-pressed={colorTarget === "fill"}
              onClick={() => setColorTarget("fill")}
              style={{
                background: activeStyle.fill ?? "#140e24"
              }}
            >
              {!activeStyle.fill && <span className="none-slash" />}
            </button>
          </div>

          <div className="swatch-tile-group">
            <span className="swatch-micro-label">STRK</span>
            <button
              type="button"
              className={`swatch-box stroke-box ${colorTarget === "stroke" ? "focused" : ""}`}
              title={`Stroke color: ${activeStyle.stroke ?? "None"} — click to edit stroke`}
              aria-label={`Stroke color: ${activeStyle.stroke ?? "None"}`}
              aria-pressed={colorTarget === "stroke"}
              onClick={() => setColorTarget("stroke")}
              style={{
                borderColor: activeStyle.stroke ?? "#4b5563"
              }}
            >
              {!activeStyle.stroke && <span className="none-slash" />}
            </button>
          </div>
        </div>

        <div className="swatch-action-row">
          <button
            type="button"
            className="swatch-swap-btn"
            title="Swap Fill & Stroke (Shift+X)"
            aria-label="Swap Fill and Stroke"
            onClick={swapFillStroke}
          >
            <SwapIcon />
          </button>
          <button
            type="button"
            className="swatch-none-btn"
            title="Set active Fill or Stroke to None (/)"
            aria-label="Set active color to None"
            onClick={() => applySwatchColor(null)}
          >
            None
          </button>
        </div>
      </div>
      )}
      <div
        className={`tool-rail-resize-handle ${dragging ? "dragging" : ""}`}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize toolbar (drag or double-click to switch slim / wide)"
        title="Drag or double-click to switch between slim and wide toolbar"
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerEnd}
        onPointerCancel={onHandlePointerEnd}
        onDoubleClick={toggleMode}
      />
    </aside>
  );
};

export const ToolRail = React.memo(ToolRailImpl, propsEqualIgnoringViewport);
