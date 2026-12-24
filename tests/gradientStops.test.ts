import { describe, expect, it } from "vitest";
import {
  addGradientStopInWidestGap,
  createDefaultGradient,
  gradientPinNormal,
  gradientStopPinScreen,
  insertGradientStopAt,
  moveGradientStop,
  projectOntoGradientBar,
  removeGradientStop,
  widestGradientGapMidpoint,
  GRADIENT_STOP_PIN_OFFSET_PX
} from "../src/core/gradient";
import type { FillGradient } from "../src/types/document";

function grad(offsets: number[], colors?: string[], opacities?: number[]): FillGradient {
  const g = createDefaultGradient("#000000", "linear");
  return {
    ...g,
    stops: offsets.map((o, i) => ({
      id: "s" + i,
      offset: o,
      color: colors?.[i] ?? "#000000",
      opacity: opacities?.[i] ?? 1
    }))
  };
}

describe("gradient color stops", () => {
  it("finds the widest gap midpoint", () => {
    expect(widestGradientGapMidpoint(grad([0, 1]).stops)).toBe(0.5);
    expect(widestGradientGapMidpoint(grad([0, 0.5, 1]).stops)).toBe(0.25);
    expect(widestGradientGapMidpoint(grad([0, 0.2, 1]).stops)).toBe(0.6);
    // gap before the first stop counts too
    expect(widestGradientGapMidpoint(grad([0.6, 0.8, 1]).stops)).toBe(0.3);
  });

  it("adds a stop in the widest gap with interpolated color and opacity", () => {
    const g = grad([0, 1], ["#000000", "#ffffff"], [1, 0]);
    const { gradient, stop } = addGradientStopInWidestGap(g);
    expect(gradient.stops.length).toBe(3);
    expect(stop.offset).toBe(0.5);
    expect(stop.color).toBe("#808080");
    expect(stop.opacity).toBeCloseTo(0.5, 2);
    expect(gradient.stops.map((s) => s.offset)).toEqual([0, 0.5, 1]);
  });

  it("adds a stop at an arbitrary offset, interpolating between neighbors", () => {
    const g = grad([0, 0.5, 1], ["#ff0000", "#00ff00", "#0000ff"]);
    const { gradient, stop } = insertGradientStopAt(g, 0.25);
    expect(gradient.stops.length).toBe(4);
    expect(stop.offset).toBe(0.25);
    expect(stop.color).toBe("#808000");
    const clamped = insertGradientStopAt(g, 1.7);
    expect(clamped.stop.offset).toBe(1);
    expect(clamped.stop.color).toBe("#0000ff");
  });

  it("removes stops but never goes below 2", () => {
    const g = grad([0, 0.5, 1]);
    const r = removeGradientStop(g, "s1");
    expect(r.removed).toBe(true);
    expect(r.gradient.stops.map((s) => s.id)).toEqual(["s0", "s2"]);
    expect(r.nextSelectedId).toBe("s2");
    const r2 = removeGradientStop(r.gradient, "s0");
    expect(r2.removed).toBe(false);
    expect(r2.gradient.stops.length).toBe(2);
    const r3 = removeGradientStop(g, "missing");
    expect(r3.removed).toBe(false);
  });

  it("moves a stop offset clamped to 0..1 and keeps stops sorted", () => {
    const g = grad([0, 0.5, 1]);
    const m = moveGradientStop(g, "s1", 0.123456);
    expect(m.stops.find((s) => s.id === "s1")?.offset).toBe(0.123);
    const m2 = moveGradientStop(g, "s0", 1.4);
    expect(m2.stops.find((s) => s.id === "s0")?.offset).toBe(1);
    expect(m2.stops[m2.stops.length - 1].offset).toBe(1);
    const m3 = moveGradientStop(g, "s2", -3);
    expect(m3.stops.find((s) => s.id === "s2")?.offset).toBe(0);
  });

  it("places stop pins perpendicular to the bar, clear of the endpoints", () => {
    const start = { x: 100, y: 200 };
    const end = { x: 300, y: 200 };
    const n = gradientPinNormal(start, end);
    expect(n.y).toBeLessThan(0);
    const p0 = gradientStopPinScreen(start, end, 0);
    const p1 = gradientStopPinScreen(start, end, 1);
    expect(Math.hypot(p0.x - start.x, p0.y - start.y)).toBeCloseTo(GRADIENT_STOP_PIN_OFFSET_PX, 5);
    expect(Math.hypot(p1.x - end.x, p1.y - end.y)).toBeCloseTo(GRADIENT_STOP_PIN_OFFSET_PX, 5);
    const mid = gradientStopPinScreen(start, end, 0.5);
    expect(mid.x).toBeCloseTo(200, 5);
  });

  it("projects screen points onto the gradient bar", () => {
    const start = { x: 0, y: 0 };
    const end = { x: 200, y: 0 };
    const pr = projectOntoGradientBar({ x: 50, y: 12 }, start, end);
    expect(pr.t).toBeCloseTo(0.25, 5);
    expect(pr.perp).toBeCloseTo(12, 5);
    const beyond = projectOntoGradientBar({ x: 260, y: 0 }, start, end);
    expect(beyond.t).toBe(1);
    expect(beyond.distToSegment).toBeCloseTo(60, 5);
  });
});
