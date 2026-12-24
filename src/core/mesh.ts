import type { GradientMesh, MeshNode, Rect, Vec2, VectorPath } from "../types/document";
import { hexToRgb, rgbToHex } from "./color";
import { clamp, dist, getPathBounds, lerp, uid } from "./math";

/** Create a clean rows x cols GradientMesh spanning a path's bounding box. */
export function createGradientMesh(
  path: VectorPath,
  rows = 3,
  cols = 3,
  accentPoint?: Vec2,
  accentColor?: string
): GradientMesh {
  const b = getPathBounds(path);
  const w = Math.max(10, b.width);
  const h = Math.max(10, b.height);
  const baseHex = path.style.fill ?? "#a855f7";
  const nodes: MeshNode[] = [];

  for (let r = 0; r < rows; r++) {
    const v = rows === 1 ? 0.5 : r / (rows - 1);
    for (let c = 0; c < cols; c++) {
      const u = cols === 1 ? 0.5 : c / (cols - 1);
      nodes.push({
        id: uid("mn"),
        x: b.x + u * w,
        y: b.y + v * h,
        color: baseHex
      });
    }
  }

  if (accentPoint && accentColor) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const d = dist(accentPoint, nodes[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    nodes[bestIdx] = { ...nodes[bestIdx], color: accentColor };
  }

  return { rows, cols, nodes };
}

export function getMeshNodeAt(mesh: GradientMesh, r: number, c: number): MeshNode {
  return mesh.nodes[r * mesh.cols + c];
}

export function hitTestMeshNode(
  point: Vec2,
  path: VectorPath,
  tolerance: number
): MeshNode | null {
  if (!path.mesh) return null;
  let best: MeshNode | null = null;
  let bestD = tolerance;
  for (const node of path.mesh.nodes) {
    const d = dist(point, node);
    if (d <= bestD) {
      bestD = d;
      best = node;
    }
  }
  return best;
}

export function moveMeshNode(
  mesh: GradientMesh,
  nodeId: string,
  x: number,
  y: number
): GradientMesh {
  return {
    ...mesh,
    nodes: mesh.nodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n))
  };
}

export function setMeshNodeColors(
  mesh: GradientMesh,
  nodeIds: Set<string>,
  color: string
): GradientMesh {
  return {
    ...mesh,
    nodes: mesh.nodes.map((n) => (nodeIds.has(n.id) ? { ...n, color } : n))
  };
}

function lerpColor(hexA: string, hexB: string, t: number): string {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(lerp(a.r, b.r, t), lerp(a.g, b.g, t), lerp(a.b, b.b, t));
}

/** Insert a smoothly interpolated row after row index `afterRow` (0 <= afterRow < rows - 1). */
export function addMeshRow(mesh: GradientMesh, afterRow?: number, t = 0.5): GradientMesh {
  const { rows, cols, nodes } = mesh;
  if (rows >= 10) return mesh;
  const insertAfter = clamp(afterRow ?? Math.floor((rows - 1) / 2), 0, rows - 2);
  const frac = clamp(t, 0.15, 0.85);
  const nextNodes: MeshNode[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      nextNodes.push(nodes[r * cols + c]);
    }
    if (r === insertAfter) {
      for (let c = 0; c < cols; c++) {
        const top = nodes[r * cols + c];
        const bot = nodes[(r + 1) * cols + c];
        nextNodes.push({
          id: uid("mn"),
          x: lerp(top.x, bot.x, frac),
          y: lerp(top.y, bot.y, frac),
          color: lerpColor(top.color, bot.color, frac)
        });
      }
    }
  }
  return { rows: rows + 1, cols, nodes: nextNodes };
}

/** Insert a smoothly interpolated column after column index `afterCol` (0 <= afterCol < cols - 1). */
export function addMeshCol(mesh: GradientMesh, afterCol?: number, t = 0.5): GradientMesh {
  const { rows, cols, nodes } = mesh;
  if (cols >= 10) return mesh;
  const insertAfter = clamp(afterCol ?? Math.floor((cols - 1) / 2), 0, cols - 2);
  const frac = clamp(t, 0.15, 0.85);
  const nextNodes: MeshNode[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      nextNodes.push(nodes[r * cols + c]);
      if (c === insertAfter) {
        const left = nodes[r * cols + c];
        const right = nodes[r * cols + c + 1];
        nextNodes.push({
          id: uid("mn"),
          x: lerp(left.x, right.x, frac),
          y: lerp(left.y, right.y, frac),
          color: lerpColor(left.color, right.color, frac)
        });
      }
    }
  }
  return { rows, cols: cols + 1, nodes: nextNodes };
}

/** Insert a row + column split at the clicked world point inside a mesh. */
export function insertMeshSplitAtPoint(mesh: GradientMesh, pt: Vec2): GradientMesh {
  let bestR = 0;
  let bestC = 0;
  let bestD = Infinity;
  for (let r = 0; r < mesh.rows - 1; r++) {
    for (let c = 0; c < mesh.cols - 1; c++) {
      const n00 = getMeshNodeAt(mesh, r, c);
      const n10 = getMeshNodeAt(mesh, r, c + 1);
      const n01 = getMeshNodeAt(mesh, r + 1, c);
      const n11 = getMeshNodeAt(mesh, r + 1, c + 1);
      const cx = (n00.x + n10.x + n01.x + n11.x) / 4;
      const cy = (n00.y + n10.y + n01.y + n11.y) / 4;
      const d = Math.hypot(pt.x - cx, pt.y - cy);
      if (d < bestD) {
        bestD = d;
        bestR = r;
        bestC = c;
      }
    }
  }
  const withRow = addMeshRow(mesh, bestR, 0.5);
  return addMeshCol(withRow, bestC, 0.5);
}

// --- Offscreen Bilinear Mesh Rasterizer with WeakMap Cache ---

const meshCanvasCache = new WeakMap<GradientMesh, { canvas: HTMLCanvasElement; bounds: Rect }>();

function getMeshBounds(mesh: GradientMesh, pathBounds: Rect): Rect {
  let minX = pathBounds.x;
  let minY = pathBounds.y;
  let maxX = pathBounds.x + pathBounds.width;
  let maxY = pathBounds.y + pathBounds.height;
  for (const n of mesh.nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x > maxX) maxX = n.x;
    if (n.y > maxY) maxY = n.y;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY)
  };
}

/**
 * Rasterize a GradientMesh into a cached offscreen canvas using subdivided bilinear
 * Gouraud-interpolated patches so warped meshes render smoothly at 60fps.
 */
export function renderMeshToOffscreen(
  mesh: GradientMesh,
  pathBounds: Rect,
  maxRes = 180
): { canvas: HTMLCanvasElement; bounds: Rect } | null {
  if (typeof document === "undefined") return null;

  const cached = meshCanvasCache.get(mesh);
  if (cached) return cached;

  const bounds = getMeshBounds(mesh, pathBounds);
  const aspect = bounds.width / Math.max(1, bounds.height);
  const cw = Math.max(24, Math.round(aspect >= 1 ? maxRes : maxRes * aspect));
  const ch = Math.max(24, Math.round(aspect >= 1 ? maxRes / aspect : maxRes));

  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Fill background with average mesh color to prevent edge seams
  const firstNode = mesh.nodes[0];
  ctx.fillStyle = firstNode ? firstNode.color : "#a855f7";
  ctx.fillRect(0, 0, cw, ch);

  const sx = cw / bounds.width;
  const sy = ch / bounds.height;
  const toLocalX = (wx: number) => (wx - bounds.x) * sx;
  const toLocalY = (wy: number) => (wy - bounds.y) * sy;

  // Subdivide each mesh quad into sub-quads for silky-smooth bilinear color interpolation
  const SUBS = 14;
  for (let r = 0; r < mesh.rows - 1; r++) {
    for (let c = 0; c < mesh.cols - 1; c++) {
      const n00 = getMeshNodeAt(mesh, r, c);
      const n10 = getMeshNodeAt(mesh, r, c + 1);
      const n01 = getMeshNodeAt(mesh, r + 1, c);
      const n11 = getMeshNodeAt(mesh, r + 1, c + 1);

      const c00 = hexToRgb(n00.color);
      const c10 = hexToRgb(n10.color);
      const c01 = hexToRgb(n01.color);
      const c11 = hexToRgb(n11.color);

      const evalPos = (u: number, v: number): Vec2 => {
        const tx = lerp(n00.x, n10.x, u);
        const bx = lerp(n01.x, n11.x, u);
        const ty = lerp(n00.y, n10.y, u);
        const by = lerp(n01.y, n11.y, u);
        return { x: toLocalX(lerp(tx, bx, v)), y: toLocalY(lerp(ty, by, v)) };
      };

      const evalColor = (u: number, v: number): string => {
        const rr = lerp(lerp(c00.r, c10.r, u), lerp(c01.r, c11.r, u), v);
        const gg = lerp(lerp(c00.g, c10.g, u), lerp(c01.g, c11.g, u), v);
        const bb = lerp(lerp(c00.b, c10.b, u), lerp(c01.b, c11.b, u), v);
        return `rgb(${Math.round(rr)},${Math.round(gg)},${Math.round(bb)})`;
      };

      for (let iv = 0; iv < SUBS; iv++) {
        const v0 = iv / SUBS;
        const v1 = (iv + 1) / SUBS;
        const vm = (v0 + v1) * 0.5;
        for (let iu = 0; iu < SUBS; iu++) {
          const u0 = iu / SUBS;
          const u1 = (iu + 1) / SUBS;
          const um = (u0 + u1) * 0.5;
          const p00 = evalPos(u0, v0);
          const p10 = evalPos(u1, v0);
          const p11 = evalPos(u1, v1);
          const p01 = evalPos(u0, v1);
          const col = evalColor(um, vm);
          ctx.fillStyle = col;
          ctx.strokeStyle = col;
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(p00.x, p00.y);
          ctx.lineTo(p10.x, p10.y);
          ctx.lineTo(p11.x, p11.y);
          ctx.lineTo(p01.x, p01.y);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  }

  const entry = { canvas, bounds };
  meshCanvasCache.set(mesh, entry);
  return entry;
}

/** Export a GradientMesh as a PNG data URI + bounds for reliable SVG <clipPath> + <image> export. */
export function meshToPngDataUri(
  mesh: GradientMesh,
  pathBounds: Rect
): { dataUri: string; bounds: Rect } | null {
  const rendered = renderMeshToOffscreen(mesh, pathBounds, 256);
  if (!rendered) return null;
  try {
    return {
      dataUri: rendered.canvas.toDataURL("image/png"),
      bounds: rendered.bounds
    };
  } catch {
    return null;
  }
}
