export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type HandleMode = "corner" | "smooth" | "symmetric";

export interface AnchorPoint {
  id: string;
  x: number;
  y: number;
  /** Absolute artboard-space incoming cubic Bezier handle, or null if sharp. */
  inHandle: Vec2 | null;
  /** Absolute artboard-space outgoing cubic Bezier handle, or null if sharp. */
  outHandle: Vec2 | null;
  mode: HandleMode;
}

export type StrokeCap = "butt" | "round" | "square";
export type StrokeJoin = "miter" | "round" | "bevel";

export interface ShapeStyle {
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  strokeCap: StrokeCap;
  strokeJoin: StrokeJoin;
  opacity: number;
}

export type PathKind = "path" | "rect" | "ellipse" | "line" | "text" | "bitmap-notebook";

export type StudioMode = "vector" | "bitmap";

export type BitmapToolId =
  | "bitmap-brush"
  | "bitmap-eraser"
  | "bitmap-fill"
  | "bitmap-marquee"
  | "bitmap-lasso"
  | "bitmap-wand"
  | "bitmap-move"
  | "bitmap-crop"
  | "bitmap-clone"
  | "bitmap-heal"
  | "bitmap-retouch"
  | "bitmap-eyedropper"
  | "bitmap-type";

export type BitmapMarqueeShape = "rect" | "ellipse";

export interface BitmapMarqueeSettings {
  shape: BitmapMarqueeShape;
  /** Feather blur radius in pixels (0..40). */
  feather: number;
}

export type BitmapRetouchMode = "smudge" | "blur" | "sharpen" | "dodge" | "burn";

export interface BitmapRetouchSettings {
  mode: BitmapRetouchMode;
  size: number;
  hardness: number;
  /** Strength 0.05..1.0 */
  strength: number;
}

export interface BitmapCloneSettings {
  size: number;
  hardness: number;
  opacity: number;
}

export type BitmapBrushPresetId =
  | "hard-round"
  | "soft-airbrush"
  | "inking-pen"
  | "flat-chisel"
  | "textured-charcoal"
  | "pixel-sharp";

export type BitmapPressureCurve = "soft" | "linear" | "firm";

export type BitmapSymmetryMode = "off" | "vertical" | "horizontal" | "quad" | "radial";

export interface BitmapSelectionMask {
  width: number;
  height: number;
  /** 0 = unselected, 255 = selected, row-major length width * height. */
  data: Uint8Array;
  /** Tight pixel bounding box of selected pixels, or null when empty. */
  bounds: Rect | null;
}

export type BitmapBlendMode = "source-over" | "multiply" | "screen" | "overlay";

export interface BitmapDropShadowStyle {
  enabled: boolean;
  color: string;
  opacity: number;
  offsetX: number;
  offsetY: number;
  blur: number;
}

export type BitmapStrokePosition = "outside" | "center" | "inside";

export interface BitmapStrokeStyle {
  enabled: boolean;
  color: string;
  opacity: number;
  size: number;
  position: BitmapStrokePosition;
}

export interface BitmapOuterGlowStyle {
  enabled: boolean;
  color: string;
  opacity: number;
  blur: number;
  spread: number;
}

export interface BitmapInnerGlowStyle {
  enabled: boolean;
  color: string;
  opacity: number;
  blur: number;
}

export interface BitmapColorOverlayStyle {
  enabled: boolean;
  color: string;
  opacity: number;
  blendMode: BitmapBlendMode;
}

export interface BitmapBevelStyle {
  enabled: boolean;
  size: number;
  angle: number;
  highlightColor: string;
  highlightOpacity: number;
  shadowColor: string;
  shadowOpacity: number;
}

export interface BitmapLayerStyles {
  dropShadow: BitmapDropShadowStyle;
  stroke: BitmapStrokeStyle;
  outerGlow: BitmapOuterGlowStyle;
  innerGlow: BitmapInnerGlowStyle;
  colorOverlay: BitmapColorOverlayStyle;
  bevel: BitmapBevelStyle;
}

export interface BitmapLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  blendMode: BitmapBlendMode;
  /** Base64 PNG data URL (or empty string for blank transparent layer). */
  imageDataUrl: string;
  /** Optional non-destructive grayscale layer mask (white=reveal, black=hide). */
  maskDataUrl?: string;
  /** Whether the layer mask is active when maskDataUrl is present (defaults to true). */
  maskEnabled?: boolean;
  /** Optional non-destructive bitmap layer styles (Drop Shadow, Stroke, Glows, Color Overlay, Bevel). */
  layerStyles?: BitmapLayerStyles;
  /** Optional forward-compatible pixel storage format hint ("flat" | "tiled-512"). */
  storageFormat?: "flat" | "tiled-512";
}

export interface BitmapPage {
  id: string;
  name: string;
  visible: boolean;
  layers: BitmapLayer[];
}

export interface BitmapNotebook {
  id: string;
  name: string;
  pixelWidth: number;
  pixelHeight: number;
  dpi: number;
  activePageId: string;
  activeLayerId: string;
  pages: BitmapPage[];
}

export interface BitmapBrushSettings {
  presetId: BitmapBrushPresetId;
  size: number;
  hardness: number;
  opacity: number;
  /** Tip rotation in degrees (used by flat-chisel and charcoal). */
  angle: number;
  /** Backward-compatible alias for pressureSize. */
  pressureEnabled: boolean;
  pressureSize: boolean;
  pressureOpacity: boolean;
  pressureCurve: BitmapPressureCurve;
  /** Minimum size ratio (0.05..1) at lightest pen pressure. */
  minSizeRatio: number;
}

export interface BitmapEraserSettings {
  presetId: BitmapBrushPresetId;
  size: number;
  hardness: number;
  opacity: number;
  angle: number;
  pressureSize: boolean;
  pressureOpacity: boolean;
  pressureCurve: BitmapPressureCurve;
  minSizeRatio: number;
}

export interface BitmapFillSettings {
  tolerance: number;
}

export interface BitmapWandSettings {
  tolerance: number;
}

export interface BitmapSymmetrySettings {
  mode: BitmapSymmetryMode;
  radialSpokes: number;
  /** Normalized center position (0..1) inside the active notebook. */
  centerX: number;
  centerY: number;
}

export type TextFontWeight = 400 | 600 | 700 | 900;
export type TextFontStyle = "normal" | "italic";

export interface TextData {
  content: string;
  /** Offline font key ("sans" | "sans-bold" | "serif" | "mono" | "display" | custom font id). */
  fontFamily: string;
  /** Font size in points (1 pt = 96/72 px). */
  fontSize: number;
  fontWeight: TextFontWeight;
  fontStyle: TextFontStyle;
  /** Letter-spacing tracking in thousandths of an em (e.g. -200 to +500). */
  tracking: number;
  /** Optical/pair kerning adjustment in thousandths of an em (e.g. -200 to +200). */
  kerning: number;
  /** Top-left origin in artboard px. */
  x: number;
  y: number;
  /** Rotation in radians around text origin. */
  rotation: number;
  scaleX: number;
  scaleY: number;
  /** Optional curved guide path for Type on Path. */
  textOnPath?: TextOnPathData;
}

export interface TextOnPathData {
  /** Embedded guide path anchors in artboard px (survives move/scale/rotate/undo/redo/JSON). */
  anchors: AnchorPoint[];
  closed: boolean;
  /** Start offset along the path arc length as percentage (0..100). */
  pathOffset: number;
  /** False = normal/outside orientation; true = flipped/inside orientation. */
  flipPath: boolean;
}

export type GradientType = "linear" | "radial";

export interface GradientStop {
  id: string;
  /** Position along gradient 0..1. */
  offset: number;
  color: string;
  /** Stop opacity 0..1. */
  opacity: number;
}

export interface FillGradient {
  type: GradientType;
  stops: GradientStop[];
  /** Normalized object-bounding-box start/end coordinates (0..1). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface MeshNode {
  id: string;
  x: number;
  y: number;
  color: string;
}

export interface GradientMesh {
  rows: number;
  cols: number;
  /** Row-major list of length rows * cols. */
  nodes: MeshNode[];
}

export interface VectorPath {
  id: string;
  name: string;
  kind: PathKind;
  anchors: AnchorPoint[];
  /** Optional secondary closed contours (e.g. holes in outlined glyphs or Shape Builder cutouts). */
  subpaths?: AnchorPoint[][];
  closed: boolean;
  style: ShapeStyle;
  visible: boolean;
  locked: boolean;
  /** Stack of group IDs from innermost (index 0) to outermost (last element). */
  groupIds?: string[];
  /** Typography metadata when kind === "text". */
  text?: TextData;
  /** Optional linear or radial gradient fill. */
  fillGradient?: FillGradient | null;
  /** Optional gradient mesh fill clipped to this path's silhouette. */
  mesh?: GradientMesh;
  /** Shared ID for a non-destructive clipping mask group. */
  clipGroupId?: string;
  /** True for the topmost vector mask shape inside a clipping group. */
  isClipMask?: boolean;
  /** Linked Bitmap Notebook ID when kind === "bitmap-notebook". */
  bitmapNotebookId?: string;
}

export type DisplayUnit = "in" | "mm";

export interface Artboard {
  id: string;
  name: string;
  presetId: string;
  width: number;
  height: number;
  dpi: number;
  unit: DisplayUnit;
  background: string;
}

export interface CustomSwatch {
  id: string;
  name: string;
  hex: string;
  /** Optional shop/print color code (e.g. "INK-01"). */
  code?: string;
  /** Optional linear or radial gradient swatch (solid swatch when omitted). */
  gradient?: FillGradient;
}

export interface SwatchLibrary {
  id: string;
  name: string;
  swatches: CustomSwatch[];
  builtIn?: boolean;
}

export interface UserGuide {
  id: string;
  orientation: "horizontal" | "vertical";
  /** World-space position in artboard px (y for horizontal, x for vertical). */
  pos: number;
}

export interface DraftlineDocument {
  version: 1;
  name: string;
  artboard: Artboard;
  /** Bottom-to-top draw order (last element is front-most). */
  paths: VectorPath[];
  /** User-created custom swatches saved alongside the document. */
  customSwatches?: CustomSwatch[];
  /** User-created ruler guides. */
  guides?: UserGuide[];
  /** Custom names for group folders in the Layers panel, keyed by top-level group ID. */
  groupNames?: Record<string, string>;
  /** Embedded Phase 2 Bitmap Notebooks (stacked pages of raster layers), keyed by notebook ID. */
  bitmapNotebooks?: Record<string, BitmapNotebook>;
}

export type ToolId =
  | "select"
  | "directSelect"
  | "pen"
  | "anchorPoint"
  | "pencil"
  | "type"
  | "rect"
  | "ellipse"
  | "line"
  | "shapeBuilder"
  | "gradient"
  | "mesh"
  | "eyedropper"
  | "artboard"
  | "hand";

export interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
}

export type PointerDevice = "mouse" | "pen" | "touch";

export interface SelectedAnchorRef {
  pathId: string;
  anchorId: string;
}

/** A single selected Bezier handle tip (Direct Select). */
export interface SelectedHandleRef {
  pathId: string;
  anchorId: string;
  handle: "in" | "out";
}

/** A selected path segment (both bounding anchors show their handles). */
export interface SelectedSegmentRef {
  pathId: string;
  segIndex: number;
}

/** A selected vertex on a path's Gradient Mesh. */
export interface SelectedMeshNodeRef {
  pathId: string;
  nodeId: string;
}

export type ColorTarget = "fill" | "stroke";

export interface ArtboardPreset {
  id: string;
  label: string;
  description: string;
  width: number;
  height: number;
  dpi: number;
  unit: DisplayUnit;
  background: string;
}

export type LastTransform =
  | { kind: "move"; dx: number; dy: number; duplicate: boolean }
  | { kind: "scale"; sx: number; sy: number; duplicate: boolean }
  | { kind: "rotate"; angle: number; duplicate: boolean };

/** Bitmap Type tool settings (rasterized text in Bitmap Studio). fontSize is in points. */
export interface BitmapTypeSettings {
  fontFamily: string;
  fontSize: number;
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
  align: "left" | "center" | "right";
}
