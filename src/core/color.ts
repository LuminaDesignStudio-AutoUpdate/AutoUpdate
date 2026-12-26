export interface RGB {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

export interface HSV {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

export function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function normalizeHex(input: string): string | null {
  const s = input.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(s)) {
    return (
      "#" +
      s[0] + s[0] + s[1] + s[1] + s[2] + s[2]
    ).toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    return ("#" + s).toLowerCase();
  }
  return null;
}

export function hexToRgb(hex: string): RGB {
  const norm = normalizeHex(hex) ?? "#a855f7";
  const num = parseInt(norm.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return "#" + toHex(r) + toHex(g) + toHex(b);
}

export function rgbToHsv({ r, g, b }: RGB): HSV {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max <= 1e-6 ? 0 : d / max;
  return { h, s, v: max };
}

export function hsvToRgb({ h, s, v }: HSV): RGB {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp01(s);
  const vv = clamp01(v);
  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;
  let r1 = 0, g1 = 0, b1 = 0;
  if (hh < 60) [r1, g1, b1] = [c, x, 0];
  else if (hh < 120) [r1, g1, b1] = [x, c, 0];
  else if (hh < 180) [r1, g1, b1] = [0, c, x];
  else if (hh < 240) [r1, g1, b1] = [0, x, c];
  else if (hh < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255)
  };
}

export function hexToHsv(hex: string): HSV {
  return rgbToHsv(hexToRgb(hex));
}

export function hsvToHex(hsv: HSV): string {
  const { r, g, b } = hsvToRgb(hsv);
  return rgbToHex(r, g, b);
}

/**
 * Polar Color Wheel helpers (360° outer hue ring + centered inner S/V square).
 * 0° = top (12 o'clock, matching CSS conic-gradient default), increasing clockwise.
 */
export function wheelAngleToHue(dx: number, dy: number): number {
  // atan2(dy, dx) gives 0 at 3 o'clock; add 90° so 12 o'clock is 0° (red) matching CSS conic-gradient
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return ((deg % 360) + 360) % 360;
}

export function hueToWheelPoint(
  hue: number,
  cx: number,
  cy: number,
  radius: number
): { x: number; y: number } {
  const rad = (((hue - 90) % 360) * Math.PI) / 180;
  return {
    x: cx + Math.cos(rad) * radius,
    y: cy + Math.sin(rad) * radius
  };
}

export interface WheelInnerRect {
  left: number;
  top: number;
  size: number;
}

/** Inscribed S/V square centered inside the hue ring's inner radius. */
export function wheelInnerSquareRect(
  cx: number,
  cy: number,
  innerRadius: number,
  padding = 5
): WheelInnerRect {
  const r = Math.max(4, innerRadius - padding);
  const size = Math.floor(r * Math.SQRT2);
  return {
    left: cx - size / 2,
    top: cy - size / 2,
    size
  };
}

export function hitTestColorWheel(
  x: number,
  y: number,
  cx: number,
  cy: number,
  innerRadius: number,
  outerRadius: number
): "ring" | "inner" | "outside" {
  const r = Math.hypot(x - cx, y - cy);
  if (r >= innerRadius && r <= outerRadius + 6) return "ring";
  const rect = wheelInnerSquareRect(cx, cy, innerRadius);
  if (
    x >= rect.left &&
    x <= rect.left + rect.size &&
    y >= rect.top &&
    y <= rect.top + rect.size
  ) {
    return "inner";
  }
  return r < innerRadius ? "inner" : "outside";
}

export function clampWheelInnerSv(
  x: number,
  y: number,
  rect: WheelInnerRect
): { s: number; v: number } {
  const size = Math.max(1, rect.size);
  return {
    s: clamp01((x - rect.left) / size),
    v: clamp01(1 - (y - rect.top) / size)
  };
}
