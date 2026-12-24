# Draftline — Clean-Room Vector Editor Architecture

**Draftline** is a 100% clean-room vector graphics editor designed for **logo design** and **print-ready T-shirt artwork**, built with **Tauri v2 (Rust) + TypeScript + React + HTML5 Canvas** and tuned for **Windows & Surface Pro 4** hardware (low RAM footprint via WebView2, high-DPI crisp rendering, stylus/pen input, and palm rejection).

---

## 1. Scene Graph & Immutable Document Model

All artwork state lives in a serializable, immutable `DraftlineDocument` tree (`src/types/document.ts`):

- **`Artboard`**: Dimensions in artboard units (`width`, `height`), target print `dpi` (e.g., 300 DPI for T-shirt print files), `unit` (`px` | `in`), and `background`.
- **`VectorPath[]`**: Ordered bottom-to-top (last item renders front-most). Every primitive shape (Rectangle, Ellipse, Line) as well as Pen and Pencil strokes is stored directly as editable cubic Bézier `AnchorPoint[]` geometry:
  - `x, y`: Anchor position in artboard coordinates.
  - `inHandle, outHandle`: Optional absolute artboard-space cubic Bézier control handles.
  - `mode`: `"corner" | "smooth" | "symmetric"`.
  - `kind`: Non-destructive metadata tag (`"path" | "rect" | "ellipse" | "line"`). "Convert to Path" simply detaches primitive metadata while keeping identical geometry.
  - `style`: `fill`, `stroke`, `strokeWidth`, `strokeCap`, `strokeJoin`, `opacity`.
  - `visible`, `locked`: Layer controls.
- **Undo/Redo History (`src/core/history.ts`)**:
  - Pure immutable snapshot stack (`past`, `present`, `future`, bounded at 100 entries).
  - Live drag interactions (moving, resizing, rotating, dragging anchors/handles) update `present` via `replacePresent` for 60fps smoothness and commit a single atomic snapshot via `pushSnapshot` on `pointerup`.

---

## 2. High-DPI HTML5 Canvas Rendering Pipeline

The viewport renderer (`src/render/canvasRenderer.ts`) is a stateless pure render function split into two passes:

1. **World-Space Pass**: Applies `devicePixelRatio` scaling plus viewport `translate(panX, panY)` and `scale(zoom, zoom)` to render the artboard backdrop, adaptive grid, all visible `VectorPath` objects, and live shape previews.
2. **Screen-Space Overlay Pass**: Projects world coordinates via `worldToScreen` to draw crisp 1px UI overlays regardless of zoom level:
   - Select bounding boxes, 8 resize handles, and rotation stem/handle.
   - Direct Select anchor squares and cubic Bézier handle lines/knobs.
   - Pen live rubber-band curve preview and close-path snap ring.
   - Pencil raw stroke preview and marquee selection box.

**WebGL2 Upgrade Path**: Because `renderViewport` consumes only immutable `DraftlineDocument`, `ViewportState`, and `RenderOverlayState`, a future WebGL2 / tessellated path backend can replace Pass 1 without touching tools, hit-testing, or UI components.

---

## 3. Surface Pro 4 Input & Stylus Pipeline

Handled in `src/components/CanvasViewport.tsx` using unified **Pointer Events** with `touch-action: none`:

- **Device Detection**: Inspects `PointerEvent.pointerType` (`"pen" | "mouse" | "touch"`). Automatically flags `stylusDetected` when a Surface Pen touches the screen.
- **Palm Rejection**: When **Pen-Only Draw** is enabled (or after a stylus is detected), single-finger `touch` events are ignored for drawing tools (Pen, Pencil, Rectangle, Ellipse, Line) so resting a palm on a Surface Pro 4 never leaves stray marks.
- **Two-Finger Touch Pan & Pinch-Zoom**: Tracks active touch pointers in a `Map<pointerId, Vec2>`. Whenever two touch pointers are active, single-finger drawing cancels and smooth pinch-zoom + two-finger pan drives the viewport centered on the pinch midpoint.
- **High-Frequency Pen Capture & Curve Fitting (`src/core/curveFit.ts`)**:
  - Uses `getCoalescedEvents()` when available to capture full Surface Pen sample rate.
  - Runs deduplication → **Ramer-Douglas-Peucker** simplification (controlled by the Pencil smoothing slider) → centripetal Catmull-Rom to cubic Bézier conversion, producing clean, low-node editable vector paths.

---

## 4. Tauri v2 Rust Backend Boundary & Web Fallback

- **Rust Backend (`src-tauri/src/lib.rs`)**: Exposes Tauri v2 commands (`read_text_file`, `write_text_file`, `save_project_file`, `export_svg_file`) writing to `Documents/Draftline` (or app data dir). Future milestones will host native **300-DPI transparent PNG** (e.g., `tiny-skia` / `resvg`), **PDF**, and **DXF** exporters here in Rust for speed and low memory usage.
- **Frontend Bridge (`src/bridge/files.ts`)**: Checks `window.__TAURI_INTERNALS__`. When running inside Tauri, it invokes the Rust commands; when running in a standard browser (`npm run dev`), it seamlessly falls back to browser file downloads and `<input type="file">`.

---

## 5. Four-Milestone Roadmap

- **Milestone 1 (Current — Complete)**:
  - Project scaffold (Tauri v2 + React + TypeScript + Vite + Vitest)
  - Dark Illustrator-style UI shell, original clean-room SVG icons, artboard presets, starter swatches, layers panel
  - High-DPI Canvas viewport, pan/zoom, Surface Pro 4 pen support, palm rejection, two-finger pinch/pan
  - Select (`V`), Direct Select (`A`), Pen (`P`), Pencil (`N`), Rectangle (`M`), Ellipse (`L`), Line (`\`), Hand (`H`)
  - Undo/Redo, `.draftline.json` save/load, clean SVG export, unit tests
- **Milestone 2 — Typography, Precision & Print Presets**:
  - Type tool (`T`) with system/custom font selection, tracking, kerning, alignment
  - **Convert to Outlines** (glyph-to-cubic-Bézier via OpenType parsing for print-ready logos & T-shirts)
  - Smart Guides, snapping to objects/artboard centers, Align & Distribute panel
  - Expanded T-shirt / vehicle wrap / print artboard presets with safe-area & bleed guides
- **Milestone 3 — Pathfinder & Advanced Styling**:
  - Boolean / Pathfinder operations (Unite, Subtract, Intersect, Exclude)
  - Expand Stroke (stroke-to-filled-outline conversion)
  - Linear & radial gradients, compound paths, grouping, eyedropper (`I`)
- **Milestone 4 — Print-Ready Exporters & Windows Surface Pro 4 Packaging**:
  - Rust-accelerated **300-DPI transparent PNG** export (DTG / screen-print ready)
  - Vector **PDF** (with bleed/artboard box) and **DXF** (for vinyl cutters / CNC / print-cut workflows)
  - Windows MSI/NSIS installer build, Surface Pro 4 RAM/frame-time profiling, and optional native file dialog plugin
