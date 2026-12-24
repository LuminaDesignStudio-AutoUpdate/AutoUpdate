import { describe, expect, it } from "vitest";
import { fitImportedPathsToArtboard, parseSvgToPaths } from "../src/core/svgImport";
import { getPathBounds } from "../src/core/math";

describe("SVG Import", () => {
  it("parses <path> commands (M/L/H/V/C/S/Q/T/A/Z) and compound subpaths", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
      <path id="compound" fill="#22c55e" stroke="#78350f" stroke-width="3"
        d="M 10 10 H 190 V 190 H 10 Z M 60 60 L 140 60 L 140 140 L 60 140 Z" />
      <path id="curved" fill="none" stroke="#a855f7" stroke-width="2"
        d="M 20 100 C 40 20, 80 20, 100 100 S 160 180, 180 100 Q 190 60, 200 100 T 220 100 A 30 30 0 0 1 250 130" />
    </svg>`;
    const paths = parseSvgToPaths(svg);
    expect(paths.length).toBe(2);

    const comp = paths[0];
    expect(comp.closed).toBe(true);
    expect(comp.style.fill).toBe("#22c55e");
    expect(comp.style.stroke).toBe("#78350f");
    expect(comp.style.strokeWidth).toBe(3);
    expect(comp.subpaths?.length).toBe(1);

    const curved = paths[1];
    expect(curved.closed).toBe(false);
    expect(curved.anchors.some((a) => a.inHandle !== null || a.outHandle !== null)).toBe(true);
  });

  it("parses <rect> (with rx/ry), <circle>, <ellipse>, <polygon>, <polyline>, <line>, and nested <g> transforms", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">
      <g transform="translate(50, 40) scale(2)" fill="#ff0000" opacity="0.8">
        <rect x="0" y="0" width="20" height="10" rx="4" />
        <circle cx="30" cy="30" r="10" style="fill: #00ff00; stroke: #000; stroke-width: 2" />
        <ellipse cx="60" cy="30" rx="15" ry="8" />
        <polygon points="0,0 10,0 5,10" />
        <polyline points="0,0 10,10 20,0" fill="none" stroke="#111" />
        <line x1="0" y1="0" x2="10" y2="10" stroke="#222" />
      </g>
    </svg>`;
    const paths = parseSvgToPaths(svg);
    expect(paths.length).toBe(6);

    // Rect translated by (50, 40) and scaled by 2 => width 40, height 20
    const rectB = getPathBounds(paths[0]);
    expect(rectB.x).toBeCloseTo(50, 1);
    expect(rectB.y).toBeCloseTo(40, 1);
    expect(rectB.width).toBeCloseTo(40, 1);
    expect(rectB.height).toBeCloseTo(20, 1);
    expect(paths[0].style.fill).toBe("#ff0000");

    // Circle inline style overrides parent fill
    expect(paths[1].style.fill).toBe("#00ff00");
    expect(paths[1].style.stroke).toBe("#000000");
  });

  it("fits out-of-bounds imported artwork cleanly onto the artboard while preserving aspect ratio", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">
      <rect x="2000" y="2000" width="1000" height="500" fill="#a855f7" />
    </svg>`;
    const raw = parseSvgToPaths(svg);
    const fitted = fitImportedPathsToArtboard(raw, 800, 800);
    const b = getPathBounds(fitted[0]);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(800.1);
    expect(b.y + b.height).toBeLessThanOrEqual(800.1);
    expect(b.width / b.height).toBeCloseTo(2, 1);
  });
});
