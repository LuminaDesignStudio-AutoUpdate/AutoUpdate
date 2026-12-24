import type { AnchorPoint, ShapeStyle, Vec2, VectorPath } from "../types/document";
import { uid } from "./math";

/** Optimal cubic Bezier circle approximation constant: 4 * (sqrt(2) - 1) / 3. */
export const KAPPA = 0.5522847498307936;

export function createDefaultStyle(): ShapeStyle {
  return {
    fill: "#3b82f6",
    stroke: null,
    strokeWidth: 3,
    strokeCap: "round",
    strokeJoin: "round",
    opacity: 1
  };
}

export function createRectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  style: ShapeStyle,
  name = "Rectangle"
): VectorPath {
  const x0 = Math.min(x, x + width);
  const y0 = Math.min(y, y + height);
  const w = Math.abs(width);
  const h = Math.abs(height);

  const anchors: AnchorPoint[] = [
    { id: uid("pt"), x: x0, y: y0, inHandle: null, outHandle: null, mode: "corner" },
    { id: uid("pt"), x: x0 + w, y: y0, inHandle: null, outHandle: null, mode: "corner" },
    { id: uid("pt"), x: x0 + w, y: y0 + h, inHandle: null, outHandle: null, mode: "corner" },
    { id: uid("pt"), x: x0, y: y0 + h, inHandle: null, outHandle: null, mode: "corner" }
  ];

  return {
    id: uid("path"),
    name,
    kind: "rect",
    anchors,
    closed: true,
    style: { ...style },
    visible: true,
    locked: false
  };
}

export function createEllipsePath(
  x: number,
  y: number,
  width: number,
  height: number,
  style: ShapeStyle,
  name = "Ellipse"
): VectorPath {
  const x0 = Math.min(x, x + width);
  const y0 = Math.min(y, y + height);
  const w = Math.abs(width);
  const h = Math.abs(height);
  const rx = w / 2;
  const ry = h / 2;
  const cx = x0 + rx;
  const cy = y0 + ry;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;

  const anchors: AnchorPoint[] = [
    {
      id: uid("pt"),
      x: cx,
      y: cy - ry,
      inHandle: { x: cx - kx, y: cy - ry },
      outHandle: { x: cx + kx, y: cy - ry },
      mode: "symmetric"
    },
    {
      id: uid("pt"),
      x: cx + rx,
      y: cy,
      inHandle: { x: cx + rx, y: cy - ky },
      outHandle: { x: cx + rx, y: cy + ky },
      mode: "symmetric"
    },
    {
      id: uid("pt"),
      x: cx,
      y: cy + ry,
      inHandle: { x: cx + kx, y: cy + ry },
      outHandle: { x: cx - kx, y: cy + ry },
      mode: "symmetric"
    },
    {
      id: uid("pt"),
      x: cx - rx,
      y: cy,
      inHandle: { x: cx - rx, y: cy + ky },
      outHandle: { x: cx - rx, y: cy - ky },
      mode: "symmetric"
    }
  ];

  return {
    id: uid("path"),
    name,
    kind: "ellipse",
    anchors,
    closed: true,
    style: { ...style },
    visible: true,
    locked: false
  };
}

export function createLinePath(
  start: Vec2,
  end: Vec2,
  style: ShapeStyle,
  name = "Line"
): VectorPath {
  const lineStyle: ShapeStyle = {
    ...style,
    fill: null,
    stroke: style.stroke ?? style.fill ?? "#0f172a",
    strokeWidth: Math.max(1, style.strokeWidth || 3)
  };

  return {
    id: uid("path"),
    name,
    kind: "line",
    anchors: [
      { id: uid("pt"), x: start.x, y: start.y, inHandle: null, outHandle: null, mode: "corner" },
      { id: uid("pt"), x: end.x, y: end.y, inHandle: null, outHandle: null, mode: "corner" }
    ],
    closed: false,
    style: lineStyle,
    visible: true,
    locked: false
  };
}

export function clonePathWithOffset(path: VectorPath, dx = 20, dy = 20): VectorPath {
  return {
    ...path,
    id: uid("path"),
    name: `${path.name} Copy`,
    style: { ...path.style },
    anchors: path.anchors.map((a) => ({
      ...a,
      id: uid("pt"),
      x: a.x + dx,
      y: a.y + dy,
      inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
      outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null
    })),
    ...(path.subpaths
      ? {
          subpaths: path.subpaths.map((sp) =>
            sp.map((a) => ({
              ...a,
              id: uid("pt"),
              x: a.x + dx,
              y: a.y + dy,
              inHandle: a.inHandle ? { x: a.inHandle.x + dx, y: a.inHandle.y + dy } : null,
              outHandle: a.outHandle ? { x: a.outHandle.x + dx, y: a.outHandle.y + dy } : null
            }))
          )
        }
      : {}),
    ...(path.mesh
      ? { mesh: { ...path.mesh, nodes: path.mesh.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy })) } }
      : {})
  };
}
