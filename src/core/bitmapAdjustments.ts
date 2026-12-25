import type { BitmapSelectionMask } from "../types/document";
import { clamp } from "./math";

export interface BitmapAdjustmentParams {
  /** -100..100 (0 = neutral) */
  brightness: number;
  /** -100..100 (0 = neutral) */
  contrast: number;
  /** -2..+2 EV stops (0 = neutral) */
  exposure: number;
  /** -180..180 degrees (0 = neutral) */
  hue: number;
  /** -100..100 (0 = neutral) */
  saturation: number;
  /** -100..100 (0 = neutral) */
  lightness: number;
  /** Input black point 0..250 (0 = neutral) */
  levelsBlack: number;
  /** Midtone gamma 0.2..3.0 (1 = neutral) */
  levelsGamma: number;
  /** Input white point 5..255 (255 = neutral) */
  levelsWhite: number;
}

export const DEFAULT_BITMAP_ADJUSTMENTS: BitmapAdjustmentParams = {
  brightness: 0,
  contrast: 0,
  exposure: 0,
  hue: 0,
  saturation: 0,
  lightness: 0,
  levelsBlack: 0,
  levelsGamma: 1,
  levelsWhite: 255
};

export function isNeutralAdjustments(p: BitmapAdjustmentParams): boolean {
  return (
    Math.abs(p.brightness) < 1e-6 &&
    Math.abs(p.contrast) < 1e-6 &&
    Math.abs(p.exposure) < 1e-6 &&
    Math.abs(p.hue) < 1e-6 &&
    Math.abs(p.saturation) < 1e-6 &&
    Math.abs(p.lightness) < 1e-6 &&
    Math.abs(p.levelsBlack) < 1e-6 &&
    Math.abs(p.levelsGamma - 1) < 1e-6 &&
    Math.abs(p.levelsWhite - 255) < 1e-6
  );
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hue2rgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)];
}

/** Pure Brightness (-100..100) and Contrast (-100..100) adjustment on an RGBA buffer (returns new buffer). */
export function applyBrightnessContrast(
  src: Uint8ClampedArray,
  brightness: number,
  contrast: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  if (Math.abs(brightness) < 1e-6 && Math.abs(contrast) < 1e-6) return out;
  const bOffset = clamp(brightness, -100, 100) * 2.55;
  const cVal = clamp(contrast, -100, 100) * 2.55;
  const cFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));

  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue;
    out[i] = clamp(Math.round(cFactor * (out[i] + bOffset - 128) + 128), 0, 255);
    out[i + 1] = clamp(Math.round(cFactor * (out[i + 1] + bOffset - 128) + 128), 0, 255);
    out[i + 2] = clamp(Math.round(cFactor * (out[i + 2] + bOffset - 128) + 128), 0, 255);
  }
  return out;
}

/** Pure Exposure (-2..+2 stops) adjustment on an RGBA buffer (returns new buffer). */
export function applyExposure(src: Uint8ClampedArray, exposureStops: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  if (Math.abs(exposureStops) < 1e-6) return out;
  const gain = Math.pow(2, clamp(exposureStops, -2, 2));
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue;
    out[i] = clamp(Math.round(out[i] * gain), 0, 255);
    out[i + 1] = clamp(Math.round(out[i + 1] * gain), 0, 255);
    out[i + 2] = clamp(Math.round(out[i + 2] * gain), 0, 255);
  }
  return out;
}

/** Pure Hue (-180..180), Saturation (-100..100), Lightness (-100..100) on RGBA buffer (returns new buffer). */
export function applyHsl(
  src: Uint8ClampedArray,
  hueDeg: number,
  saturation: number,
  lightness: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  if (Math.abs(hueDeg) < 1e-6 && Math.abs(saturation) < 1e-6 && Math.abs(lightness) < 1e-6) return out;
  const hShift = clamp(hueDeg, -180, 180) / 360;
  const sDelta = clamp(saturation, -100, 100) / 100;
  const lDelta = clamp(lightness, -100, 100) / 100;

  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue;
    const [h0, s0, l0] = rgbToHsl(out[i] / 255, out[i + 1] / 255, out[i + 2] / 255);
    let h = (h0 + hShift) % 1;
    if (h < 0) h += 1;
    const s = sDelta >= 0 ? clamp(s0 + (1 - s0) * sDelta, 0, 1) : clamp(s0 * (1 + sDelta), 0, 1);
    const l = lDelta >= 0 ? clamp(l0 + (1 - l0) * lDelta, 0, 1) : clamp(l0 * (1 + lDelta), 0, 1);
    const [r, g, b] = hslToRgb(h, s, l);
    out[i] = clamp(Math.round(r * 255), 0, 255);
    out[i + 1] = clamp(Math.round(g * 255), 0, 255);
    out[i + 2] = clamp(Math.round(b * 255), 0, 255);
  }
  return out;
}

/** Pure Levels (black 0..250, gamma 0.2..3.0, white 5..255) on RGBA buffer (returns new buffer). */
export function applyLevels(
  src: Uint8ClampedArray,
  black: number,
  gamma: number,
  white: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  const blk = clamp(black, 0, 250);
  const wht = clamp(white, Math.max(5, blk + 1), 255);
  const gam = clamp(gamma, 0.2, 3.0);
  if (blk === 0 && wht === 255 && Math.abs(gam - 1) < 1e-6) return out;

  // Build 256-entry LUT for Surface Pro 4 speed
  const lut = new Uint8Array(256);
  const invRange = 1 / Math.max(1, wht - blk);
  const invGamma = 1 / gam;
  for (let v = 0; v < 256; v++) {
    const norm = clamp((v - blk) * invRange, 0, 1);
    lut[v] = clamp(Math.round(Math.pow(norm, invGamma) * 255), 0, 255);
  }

  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue;
    out[i] = lut[out[i]];
    out[i + 1] = lut[out[i + 1]];
    out[i + 2] = lut[out[i + 2]];
  }
  return out;
}

/**
 * Apply the full adjustment pipeline to an RGBA buffer.
 * Respects an optional selectionMask (including feathered 0..255 masks) by blending adjusted RGB
 * with original RGB according to mask weight, while leaving pixel alpha untouched.
 */
export function applyBitmapAdjustmentsToRgba(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  params: BitmapAdjustmentParams,
  selectionMask?: BitmapSelectionMask | null
): Uint8ClampedArray {
  if (isNeutralAdjustments(params)) return new Uint8ClampedArray(src);

  let buf = applyLevels(src, params.levelsBlack, params.levelsGamma, params.levelsWhite);
  buf = applyExposure(buf, params.exposure);
  buf = applyBrightnessContrast(buf, params.brightness, params.contrast);
  buf = applyHsl(buf, params.hue, params.saturation, params.lightness);

  if (selectionMask && selectionMask.bounds && selectionMask.width === width && selectionMask.height === height) {
    const mask = selectionMask.data;
    const pixelCount = width * height;
    for (let p = 0; p < pixelCount; p++) {
      const m = mask[p] / 255;
      if (m >= 1) continue;
      const i = p * 4;
      if (m <= 0) {
        buf[i] = src[i];
        buf[i + 1] = src[i + 1];
        buf[i + 2] = src[i + 2];
      } else {
        buf[i] = Math.round(src[i] + (buf[i] - src[i]) * m);
        buf[i + 1] = Math.round(src[i + 1] + (buf[i + 1] - src[i + 1]) * m);
        buf[i + 2] = Math.round(src[i + 2] + (buf[i + 2] - src[i + 2]) * m);
      }
    }
  }

  return buf;
}
