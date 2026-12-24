import type { PointerDevice, Vec2, ViewportState } from "../types/document";

/**
 * Tiny pub/sub channel for high-frequency readouts (cursor coordinates, zoom %,
 * pointer device). The canvas writes here directly and the StatusBar updates its
 * own DOM text nodes, so pointer moves / pan / zoom never re-render React.
 */

type CursorListener = (pt: Vec2) => void;
type ZoomListener = (zoom: number) => void;
type DeviceListener = (device: PointerDevice) => void;

const cursorListeners = new Set<CursorListener>();
const zoomListeners = new Set<ZoomListener>();
const deviceListeners = new Set<DeviceListener>();

let lastCursor: Vec2 = { x: 0, y: 0 };
let lastZoom = 1;
let lastDevice: PointerDevice = "mouse";

export const liveChannel = {
  publishCursor(pt: Vec2): void {
    lastCursor = pt;
    for (const l of cursorListeners) l(pt);
  },
  publishZoom(zoom: number): void {
    if (zoom === lastZoom) return;
    lastZoom = zoom;
    for (const l of zoomListeners) l(zoom);
  },
  publishDevice(device: PointerDevice): void {
    if (device === lastDevice) return;
    lastDevice = device;
    for (const l of deviceListeners) l(device);
  },
  subscribeCursor(l: CursorListener): () => void {
    cursorListeners.add(l);
    l(lastCursor);
    return () => cursorListeners.delete(l);
  },
  subscribeZoom(l: ZoomListener): () => void {
    zoomListeners.add(l);
    return () => zoomListeners.delete(l);
  },
  subscribeDevice(l: DeviceListener): () => void {
    deviceListeners.add(l);
    l(lastDevice);
    return () => deviceListeners.delete(l);
  }
};

/** Live (not yet committed to React) viewport override, shared so App-level
 *  zoom buttons / fit can start from what is currently on screen. */
export const liveViewportRef: { current: ViewportState | null } = { current: null };
