import { PX_PER_INCH } from "./units";

/**
 * Custom artboard DPI preference (default 75 DPI for lightweight Surface Pro 4 & large-format workflows).
 * Stored in localStorage (mirrored to LUMINA-Data in the portable desktop build).
 */
export const DEFAULT_CUSTOM_ARTBOARD_DPI = 75;
export const CUSTOM_ARTBOARD_DPI_KEY = "lumina:customArtboardDpi";
export const MIN_CUSTOM_ARTBOARD_DPI = 36;
export const MAX_CUSTOM_ARTBOARD_DPI = 600;

/** Soft large-format DPI guidance thresholds (vehicle wraps, banners, trailers). */
export const LARGE_FORMAT_INCH_THRESHOLD = 36;
export const LARGE_FORMAT_RECOMMENDED_MAX_DPI = 150;

export interface LargeFormatDpiGuard {
  triggered: boolean;
  widthInches: number;
  heightInches: number;
  dpi: number;
  message: string;
}

/**
 * Non-blocking soft guard: warns when either artboard dimension exceeds 36 in AND DPI exceeds 150.
 */
export function checkLargeFormatDpiGuard(
  widthPx: number,
  heightPx: number,
  dpi: number
): LargeFormatDpiGuard {
  const widthInches = Math.max(0, widthPx / PX_PER_INCH);
  const heightInches = Math.max(0, heightPx / PX_PER_INCH);
  const maxDimIn = Math.max(widthInches, heightInches);
  const triggered =
    Number.isFinite(maxDimIn) &&
    Number.isFinite(dpi) &&
    maxDimIn > LARGE_FORMAT_INCH_THRESHOLD &&
    dpi > LARGE_FORMAT_RECOMMENDED_MAX_DPI;
  const message = triggered
    ? `Large-format artboard (${widthInches.toFixed(1)} × ${heightInches.toFixed(1)} in) at ${Math.round(dpi)} DPI — wraps & banners rarely need above ${LARGE_FORMAT_RECOMMENDED_MAX_DPI} DPI (75–150 DPI keeps Surface Pro 4 fast).`
    : "";
  return { triggered, widthInches, heightInches, dpi, message };
}

export function clampCustomArtboardDpi(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_CUSTOM_ARTBOARD_DPI;
  return Math.min(MAX_CUSTOM_ARTBOARD_DPI, Math.max(MIN_CUSTOM_ARTBOARD_DPI, Math.round(n)));
}

function storage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
    const g = globalThis as { localStorage?: Storage };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Last-used custom artboard DPI (defaults to 75 when unset or invalid). */
export function loadCustomArtboardDpi(): number {
  const s = storage();
  if (!s) return DEFAULT_CUSTOM_ARTBOARD_DPI;
  try {
    const raw = s.getItem(CUSTOM_ARTBOARD_DPI_KEY);
    if (raw === null || raw.trim() === "") return DEFAULT_CUSTOM_ARTBOARD_DPI;
    return clampCustomArtboardDpi(Number(raw));
  } catch {
    return DEFAULT_CUSTOM_ARTBOARD_DPI;
  }
}

/** Persist the custom artboard DPI (clamped to 36..600). Returns the stored value. */
export function saveCustomArtboardDpi(value: unknown): number {
  const dpi = clampCustomArtboardDpi(value);
  const s = storage();
  try {
    s?.setItem(CUSTOM_ARTBOARD_DPI_KEY, String(dpi));
  } catch {
    // Storage unavailable: keep going with the in-memory value.
  }
  return dpi;
}
