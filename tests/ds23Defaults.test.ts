import { describe, expect, it } from "vitest";
import { createDefaultStyle, createLinePath, createRectPath } from "../src/core/shapes";

describe("DS-23 default new shape style", () => {
  it("new shapes default to blue fill with no stroke", () => {
    const style = createDefaultStyle();
    expect(style.fill).toBe("#3b82f6");
    expect(style.stroke).toBeNull();
    const rect = createRectPath(0, 0, 50, 40, style);
    expect(rect.style.fill).toBe("#3b82f6");
    expect(rect.style.stroke).toBeNull();
  });

  it("lines still get a visible stroke when the default stroke is none", () => {
    const line = createLinePath({ x: 0, y: 0 }, { x: 80, y: 0 }, createDefaultStyle());
    expect(line.style.fill).toBeNull();
    expect(line.style.stroke).toBe("#3b82f6");
  });
});
