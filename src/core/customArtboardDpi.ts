/**
 * Custom artboard DPI preference (Proposal: Custom artboard DPI field).
 * Stored in localStorage (mirrored to LUMINA-Data in the portable desktop build).
 */
export const DEFAULT_CUSTOM_ARTBOARD_DPI = 100;
export const CUSTOM_ARTBOARD_DPI_KEY = "lumina:customArtboardDpi";
export const MIN_CUSTOM_ARTBOARD_DPI = 36;
export const MAX_CUSTOM_ARTBOARD_DPI = 600;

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

/** Last-used custom artboard DPI (defaults to 100 when unset or invalid). */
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
