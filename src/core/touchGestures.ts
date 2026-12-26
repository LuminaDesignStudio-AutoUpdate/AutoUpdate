import type { Vec2 } from "../types/document";

export const TWO_FINGER_TAP_UNDO_STORAGE_KEY = "lumina:twoFingerTapUndo";

/** Maximum total tap duration (ms) for 2-finger Undo / 3-finger Redo. */
export const MAX_MULTI_TOUCH_TAP_MS = 240;
/** Maximum landing time spread (ms) between first and subsequent fingers. */
export const MAX_LANDING_SPREAD_MS = 120;
/** Any single finger moving more than this distance (px) cancels tap classification. */
export const MAX_FINGER_MOVE_PX = 8;
/** Midpoint pan distance (px) that cancels tap classification. */
export const MAX_MIDPOINT_PAN_PX = 6;
/** Inter-finger pinch distance change (px) that cancels tap classification. */
export const MAX_PINCH_DELTA_PX = 6;
/** Context menu suppression window (ms) after multi-touch Undo/Redo/pan/pinch. */
export const CONTEXT_MENU_SUPPRESS_MS = 450;

export interface TouchTapTracker {
  startTime: number;
  maxCount: number;
  moved: boolean;
  /** True when fingers landed too far apart in time (> MAX_LANDING_SPREAD_MS). */
  spreadExceeded: boolean;
  starts: Map<number, Vec2>;
  /** Initial 2-finger midpoint & distance once 2 fingers are down. */
  initialMidpoint: Vec2 | null;
  initialPinchDist: number | null;
}

export function createTouchTapTracker(pointerId: number, pos: Vec2, nowMs: number): TouchTapTracker {
  const starts = new Map<number, Vec2>();
  starts.set(pointerId, { x: pos.x, y: pos.y });
  return {
    startTime: nowMs,
    maxCount: 1,
    moved: false,
    spreadExceeded: false,
    starts,
    initialMidpoint: null,
    initialPinchDist: null
  };
}

export function registerTouchDown(
  tracker: TouchTapTracker | null,
  pointerId: number,
  pos: Vec2,
  activePoints: Map<number, Vec2>,
  nowMs: number
): TouchTapTracker {
  if (!tracker || activePoints.size <= 1) {
    return createTouchTapTracker(pointerId, pos, nowMs);
  }
  const nextCount = Math.max(tracker.maxCount, activePoints.size);
  tracker.maxCount = nextCount;
  tracker.starts.set(pointerId, { x: pos.x, y: pos.y });
  if (nowMs - tracker.startTime > MAX_LANDING_SPREAD_MS) {
    tracker.spreadExceeded = true;
  }
  if (activePoints.size === 2 && !tracker.initialMidpoint) {
    const pts = Array.from(activePoints.values());
    tracker.initialMidpoint = {
      x: (pts[0].x + pts[1].x) / 2,
      y: (pts[0].y + pts[1].y) / 2
    };
    tracker.initialPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }
  return tracker;
}

export function registerTouchMove(
  tracker: TouchTapTracker | null,
  pointerId: number,
  pos: Vec2,
  activePoints: Map<number, Vec2>
): void {
  if (!tracker || tracker.moved) return;
  const start = tracker.starts.get(pointerId);
  if (start && Math.hypot(pos.x - start.x, pos.y - start.y) > MAX_FINGER_MOVE_PX) {
    tracker.moved = true;
    return;
  }
  if (activePoints.size >= 2 && tracker.initialMidpoint && tracker.initialPinchDist !== null) {
    const pts = Array.from(activePoints.values());
    const midX = (pts[0].x + pts[1].x) / 2;
    const midY = (pts[0].y + pts[1].y) / 2;
    const panDelta = Math.hypot(midX - tracker.initialMidpoint.x, midY - tracker.initialMidpoint.y);
    if (panDelta > MAX_MIDPOINT_PAN_PX) {
      tracker.moved = true;
      return;
    }
    const pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    if (Math.abs(pinchDist - tracker.initialPinchDist) > MAX_PINCH_DELTA_PX) {
      tracker.moved = true;
    }
  }
}

export type MultiTouchTapAction = "undo" | "redo" | null;

/**
 * Evaluate a completed multi-touch sequence when the last finger lifts.
 */
export function classifyMultiTouchTap(
  tracker: TouchTapTracker | null,
  nowMs: number,
  enabled = true
): MultiTouchTapAction {
  if (!enabled || !tracker) return null;
  if (tracker.moved || tracker.spreadExceeded) return null;
  const elapsed = nowMs - tracker.startTime;
  if (elapsed < 0 || elapsed > MAX_MULTI_TOUCH_TAP_MS) return null;
  if (tracker.maxCount === 2) return "undo";
  if (tracker.maxCount === 3) return "redo";
  return null;
}

/**
 * Detect inverted Surface Pen (back eraser end) on Windows WebView2 / W3C Pointer Events:
 * pointerType === "pen" with button === 5 (Eraser) or buttons bitmask 32 (0x20).
 */
export function isPenEraserEvent(e: { pointerType: string; button: number; buttons: number }): boolean {
  return e.pointerType === "pen" && (e.button === 5 || (e.buttons & 32) !== 0);
}

/**
 * Automatically widen anchor-point and Bezier handle hit radius by 1.5x for stylus/touch input.
 */
export function getPointerHitMultiplier(pointerType: string): number {
  return pointerType === "pen" || pointerType === "touch" ? 1.5 : 1;
}

export function loadTwoFingerTapUndoEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(TWO_FINGER_TAP_UNDO_STORAGE_KEY);
    if (raw === null) return true;
    return raw !== "false" && raw !== "0";
  } catch {
    return true;
  }
}

export function saveTwoFingerTapUndoEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(TWO_FINGER_TAP_UNDO_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // ignore
  }
}
