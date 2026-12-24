import type { DisplayUnit } from "../types/document";

/** SVG / CSS physical standard: 96 document px = 1 inch. */
export const PX_PER_INCH = 96;
export const MM_PER_INCH = 25.4;
export const PX_PER_MM = PX_PER_INCH / MM_PER_INCH;

export function normalizeUnit(raw: unknown): DisplayUnit {
  return raw === "mm" ? "mm" : "in";
}

export function pxToUnit(px: number, unit: DisplayUnit): number {
  return unit === "mm" ? (px * MM_PER_INCH) / PX_PER_INCH : px / PX_PER_INCH;
}

export function unitToPx(val: number, unit: DisplayUnit): number {
  return unit === "mm" ? (val * PX_PER_INCH) / MM_PER_INCH : val * PX_PER_INCH;
}

/** Rounded value suitable for numeric Inspector input fields. */
export function pxToUnitInput(px: number, unit: DisplayUnit): number {
  const raw = pxToUnit(px, unit);
  const factor = unit === "mm" ? 100 : 1000;
  const rounded = Math.round((raw + Math.sign(raw) * 1e-12) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Clean human-readable readout, e.g. "2.50 in" or "63.5 mm". */
export function formatUnit(px: number, unit: DisplayUnit, decimals?: number): string {
  const d = decimals ?? (unit === "mm" ? 1 : 2);
  const raw = pxToUnit(px, unit);
  const factor = Math.pow(10, d);
  const rounded = Math.round((raw + Math.sign(raw) * 1e-9) * factor) / factor;
  const clean = Object.is(rounded, -0) ? 0 : rounded;
  return `${clean.toFixed(d)} ${unit}`;
}

/** High-precision physical length for SVG width/height attributes, e.g. "10in" or "254mm". */
export function formatSvgLength(px: number, unit: DisplayUnit): string {
  const raw = pxToUnit(px, unit);
  const rounded = Math.round((raw + Math.sign(raw) * 1e-12) * 10000) / 10000;
  const clean = Object.is(rounded, -0) ? 0 : rounded;
  return `${clean}${unit}`;
}
