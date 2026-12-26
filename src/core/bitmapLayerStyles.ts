import type { BitmapLayerStyles } from "../types/document";
import { clamp } from "./math";

export const DEFAULT_BITMAP_LAYER_STYLES: BitmapLayerStyles = {
  dropShadow: {
    enabled: false,
    color: "#000000",
    opacity: 0.65,
    offsetX: 6,
    offsetY: 8,
    blur: 10
  },
  stroke: {
    enabled: false,
    color: "#ffffff",
    opacity: 1,
    size: 4,
    position: "outside"
  },
  outerGlow: {
    enabled: false,
    color: "#38bdf8",
    opacity: 0.75,
    blur: 14,
    spread: 2
  },
  innerGlow: {
    enabled: false,
    color: "#fef08a",
    opacity: 0.65,
    blur: 10
  },
  colorOverlay: {
    enabled: false,
    color: "#ef4444",
    opacity: 0.85,
    blendMode: "source-over"
  },
  bevel: {
    enabled: false,
    size: 5,
    angle: 135,
    highlightColor: "#ffffff",
    highlightOpacity: 0.65,
    shadowColor: "#000000",
    shadowOpacity: 0.55
  }
};

export function cloneBitmapLayerStyles(styles?: BitmapLayerStyles | null): BitmapLayerStyles {
  const s = styles ?? DEFAULT_BITMAP_LAYER_STYLES;
  return {
    dropShadow: { ...DEFAULT_BITMAP_LAYER_STYLES.dropShadow, ...s.dropShadow },
    stroke: { ...DEFAULT_BITMAP_LAYER_STYLES.stroke, ...s.stroke },
    outerGlow: { ...DEFAULT_BITMAP_LAYER_STYLES.outerGlow, ...s.outerGlow },
    innerGlow: { ...DEFAULT_BITMAP_LAYER_STYLES.innerGlow, ...s.innerGlow },
    colorOverlay: { ...DEFAULT_BITMAP_LAYER_STYLES.colorOverlay, ...s.colorOverlay },
    bevel: { ...DEFAULT_BITMAP_LAYER_STYLES.bevel, ...s.bevel }
  };
}

export function hasActiveLayerStyles(styles?: BitmapLayerStyles | null): boolean {
  if (!styles) return false;
  return Boolean(
    styles.dropShadow?.enabled ||
      styles.stroke?.enabled ||
      styles.outerGlow?.enabled ||
      styles.innerGlow?.enabled ||
      styles.colorOverlay?.enabled ||
      styles.bevel?.enabled
  );
}

export function hashLayerStyles(styles?: BitmapLayerStyles | null): string {
  if (!hasActiveLayerStyles(styles)) return "";
  const s = cloneBitmapLayerStyles(styles);
  const parts: string[] = [];
  if (s.dropShadow.enabled) {
    parts.push(
      `ds:${s.dropShadow.color},${s.dropShadow.opacity.toFixed(2)},${s.dropShadow.offsetX},${s.dropShadow.offsetY},${s.dropShadow.blur}`
    );
  }
  if (s.stroke.enabled) {
    parts.push(
      `st:${s.stroke.color},${s.stroke.opacity.toFixed(2)},${s.stroke.size},${s.stroke.position}`
    );
  }
  if (s.outerGlow.enabled) {
    parts.push(
      `og:${s.outerGlow.color},${s.outerGlow.opacity.toFixed(2)},${s.outerGlow.blur},${s.outerGlow.spread}`
    );
  }
  if (s.innerGlow.enabled) {
    parts.push(`ig:${s.innerGlow.color},${s.innerGlow.opacity.toFixed(2)},${s.innerGlow.blur}`);
  }
  if (s.colorOverlay.enabled) {
    parts.push(
      `co:${s.colorOverlay.color},${s.colorOverlay.opacity.toFixed(2)},${s.colorOverlay.blendMode}`
    );
  }
  if (s.bevel.enabled) {
    parts.push(
      `bv:${s.bevel.size},${s.bevel.angle},${s.bevel.highlightColor},${s.bevel.highlightOpacity.toFixed(2)},${s.bevel.shadowColor},${s.bevel.shadowOpacity.toFixed(2)}`
    );
  }
  return parts.join(";");
}

interface StyleCacheEntry {
  key: string;
  canvas: HTMLCanvasElement;
}

const MAX_STYLE_CACHE_ENTRIES = 24;
const styleCache = new Map<string, StyleCacheEntry>();

export function clearBitmapLayerStyleCache(): void {
  styleCache.clear();
}

export function getBitmapLayerStyleCacheSize(): number {
  return styleCache.size;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

/** Create a solid-color silhouette canvas matching the alpha of srcCanvas. */
function buildTintedSilhouette(src: HTMLCanvasElement, color: string): HTMLCanvasElement {
  const c = makeCanvas(src.width, src.height);
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

/** Dilate a silhouette canvas by radius px using radial stamp offsets. */
function buildDilatedSilhouette(silhouette: HTMLCanvasElement, radius: number): HTMLCanvasElement {
  const r = Math.max(0, Math.round(radius));
  if (r <= 0) return silhouette;
  const c = makeCanvas(silhouette.width, silhouette.height);
  const ctx = c.getContext("2d");
  if (!ctx) return c;
  const steps = Math.max(8, Math.min(32, Math.ceil(r * 2.5)));
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ctx.drawImage(silhouette, Math.cos(a) * r, Math.sin(a) * r);
  }
  if (r > 3) {
    const innerR = r * 0.5;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.drawImage(silhouette, Math.cos(a) * innerR, Math.sin(a) * innerR);
    }
  }
  ctx.drawImage(silhouette, 0, 0);
  return c;
}

/**
 * Render all active non-destructive layer styles for a masked bitmap layer.
 * Stack order: Drop Shadow -> Outer Glow -> Outside/Center Stroke -> Layer Pixels ->
 * Color Overlay -> Inner Glow -> Bevel & Emboss -> Inside Stroke.
 * Cached by (layerId, srcRevision, stylesHash) so panning/zooming or painting other layers
 * blits the cached result with zero blur overhead on Surface Pro 4.
 */
export function renderStyledBitmapLayer(
  srcCanvas: HTMLCanvasElement,
  styles: BitmapLayerStyles | null | undefined,
  cacheMeta?: { layerId: string; srcRevision: string }
): HTMLCanvasElement {
  if (!hasActiveLayerStyles(styles) || typeof document === "undefined") {
    return srcCanvas;
  }
  const s = cloneBitmapLayerStyles(styles);
  const stylesHash = hashLayerStyles(s);
  const cacheKey = cacheMeta
    ? `${cacheMeta.layerId}|${cacheMeta.srcRevision}|${srcCanvas.width}x${srcCanvas.height}|${stylesHash}`
    : null;

  if (cacheKey && cacheMeta) {
    const existing = styleCache.get(cacheMeta.layerId);
    if (existing && existing.key === cacheKey) {
      return existing.canvas;
    }
  }

  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = makeCanvas(w, h);
  const ctx = out.getContext("2d");
  if (!ctx) return srcCanvas;

  // 1. Drop Shadow (behind)
  if (s.dropShadow.enabled && s.dropShadow.opacity > 0) {
    const sil = buildTintedSilhouette(srcCanvas, s.dropShadow.color);
    ctx.save();
    ctx.globalAlpha = clamp(s.dropShadow.opacity, 0, 1);
    if (s.dropShadow.blur > 0) {
      ctx.filter = `blur(${Math.max(0, s.dropShadow.blur)}px)`;
    }
    ctx.drawImage(sil, s.dropShadow.offsetX, s.dropShadow.offsetY);
    ctx.restore();
  }

  // 2. Outer Glow (behind)
  if (s.outerGlow.enabled && s.outerGlow.opacity > 0) {
    const sil = buildTintedSilhouette(srcCanvas, s.outerGlow.color);
    const dilated = s.outerGlow.spread > 0 ? buildDilatedSilhouette(sil, s.outerGlow.spread) : sil;
    ctx.save();
    ctx.globalAlpha = clamp(s.outerGlow.opacity, 0, 1);
    if (s.outerGlow.blur > 0) {
      ctx.filter = `blur(${Math.max(0, s.outerGlow.blur)}px)`;
    }
    ctx.drawImage(dilated, 0, 0);
    ctx.restore();
  }

  // 3. Outside or Center Stroke (behind pixels)
  if (s.stroke.enabled && s.stroke.opacity > 0 && s.stroke.size > 0 && s.stroke.position !== "inside") {
    const sil = buildTintedSilhouette(srcCanvas, s.stroke.color);
    const expand = s.stroke.position === "center" ? Math.max(1, s.stroke.size * 0.5) : s.stroke.size;
    const dilated = buildDilatedSilhouette(sil, expand);
    ctx.save();
    ctx.globalAlpha = clamp(s.stroke.opacity, 0, 1);
    ctx.drawImage(dilated, 0, 0);
    ctx.restore();
  }

  // 4. Build interior-styled copy of the layer pixels (Color Overlay, Inner Glow, Bevel, Inside Stroke)
  const interior = makeCanvas(w, h);
  const ictx = interior.getContext("2d");
  if (ictx) {
    ictx.drawImage(srcCanvas, 0, 0);

    // 4a. Color Overlay (alpha-clipped)
    if (s.colorOverlay.enabled && s.colorOverlay.opacity > 0) {
      const overlay = makeCanvas(w, h);
      const octx = overlay.getContext("2d");
      if (octx) {
        octx.drawImage(interior, 0, 0);
        octx.globalCompositeOperation = s.colorOverlay.blendMode;
        octx.globalAlpha = clamp(s.colorOverlay.opacity, 0, 1);
        octx.fillStyle = s.colorOverlay.color;
        octx.fillRect(0, 0, w, h);
        octx.globalCompositeOperation = "destination-in";
        octx.globalAlpha = 1;
        octx.drawImage(srcCanvas, 0, 0);
        ictx.clearRect(0, 0, w, h);
        ictx.drawImage(overlay, 0, 0);
      }
    }

    // 4b. Inner Glow (inverted alpha blurred & clipped inside srcCanvas)
    if (s.innerGlow.enabled && s.innerGlow.opacity > 0 && s.innerGlow.blur > 0) {
      const inv = makeCanvas(w, h);
      const invCtx = inv.getContext("2d");
      if (invCtx) {
        invCtx.fillStyle = s.innerGlow.color;
        invCtx.fillRect(0, 0, w, h);
        invCtx.globalCompositeOperation = "destination-out";
        invCtx.drawImage(srcCanvas, 0, 0);

        const blurred = makeCanvas(w, h);
        const bctx = blurred.getContext("2d");
        if (bctx) {
          bctx.filter = `blur(${Math.max(1, s.innerGlow.blur)}px)`;
          bctx.drawImage(inv, 0, 0);
          bctx.filter = "none";
          bctx.globalCompositeOperation = "destination-in";
          bctx.drawImage(srcCanvas, 0, 0);

          ictx.save();
          ictx.globalAlpha = clamp(s.innerGlow.opacity, 0, 1);
          ictx.drawImage(blurred, 0, 0);
          ictx.restore();
        }
      }
    }

    // 4c. Bevel & Emboss (directional highlight & shadow clipped inside srcCanvas)
    if (s.bevel.enabled && s.bevel.size > 0) {
      const rad = ((s.bevel.angle - 180) * Math.PI) / 180;
      const dx = Math.cos(rad) * s.bevel.size;
      const dy = Math.sin(rad) * s.bevel.size;

      const drawEdge = (color: string, opacity: number, ox: number, oy: number) => {
        if (opacity <= 0) return;
        const edge = makeCanvas(w, h);
        const ectx = edge.getContext("2d");
        if (!ectx) return;
        ectx.fillStyle = color;
        ectx.fillRect(0, 0, w, h);
        ectx.globalCompositeOperation = "destination-out";
        ectx.drawImage(srcCanvas, ox, oy);
        const blurEdge = makeCanvas(w, h);
        const bctx = blurEdge.getContext("2d");
        if (!bctx) return;
        bctx.filter = `blur(${Math.max(1, s.bevel.size * 0.6)}px)`;
        bctx.drawImage(edge, 0, 0);
        bctx.filter = "none";
        bctx.globalCompositeOperation = "destination-in";
        bctx.drawImage(srcCanvas, 0, 0);
        ictx.save();
        ictx.globalAlpha = clamp(opacity, 0, 1);
        ictx.drawImage(blurEdge, 0, 0);
        ictx.restore();
      };

      drawEdge(s.bevel.highlightColor, s.bevel.highlightOpacity, -dx, -dy);
      drawEdge(s.bevel.shadowColor, s.bevel.shadowOpacity, dx, dy);
    }

    // 4d. Inside or Center Stroke (clipped inside srcCanvas)
    if (
      s.stroke.enabled &&
      s.stroke.opacity > 0 &&
      s.stroke.size > 0 &&
      (s.stroke.position === "inside" || s.stroke.position === "center")
    ) {
      const inset = s.stroke.position === "center" ? Math.max(1, s.stroke.size * 0.5) : s.stroke.size;
      const inv = makeCanvas(w, h);
      const invCtx = inv.getContext("2d");
      if (invCtx) {
        invCtx.fillStyle = s.stroke.color;
        invCtx.fillRect(0, 0, w, h);
        invCtx.globalCompositeOperation = "destination-out";
        invCtx.drawImage(srcCanvas, 0, 0);
        const dilatedInv = buildDilatedSilhouette(inv, inset);
        const ring = makeCanvas(w, h);
        const rctx = ring.getContext("2d");
        if (rctx) {
          rctx.drawImage(dilatedInv, 0, 0);
          rctx.globalCompositeOperation = "destination-in";
          rctx.drawImage(srcCanvas, 0, 0);
          ictx.save();
          ictx.globalAlpha = clamp(s.stroke.opacity, 0, 1);
          ictx.drawImage(ring, 0, 0);
          ictx.restore();
        }
      }
    }

    ctx.drawImage(interior, 0, 0);
  } else {
    ctx.drawImage(srcCanvas, 0, 0);
  }

  if (cacheKey && cacheMeta) {
    if (styleCache.size >= MAX_STYLE_CACHE_ENTRIES && !styleCache.has(cacheMeta.layerId)) {
      const oldestKey = styleCache.keys().next().value;
      if (oldestKey !== undefined) styleCache.delete(oldestKey);
    }
    styleCache.set(cacheMeta.layerId, { key: cacheKey, canvas: out });
  }

  return out;
}
