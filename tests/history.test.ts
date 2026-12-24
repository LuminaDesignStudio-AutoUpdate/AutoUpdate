import { describe, expect, it } from "vitest";
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  replacePresent,
  undoHistory
} from "../src/core/history";

describe("Undo/Redo history stack", () => {
  it("pushes, undoes, redoes, and clears future on new branch", () => {
    let h = createHistory(1);
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);

    h = pushHistory(h, 2);
    h = pushHistory(h, 3);
    expect(h.present).toBe(3);
    expect(canUndo(h)).toBe(true);

    h = undoHistory(h);
    expect(h.present).toBe(2);
    expect(canRedo(h)).toBe(true);

    h = redoHistory(h);
    expect(h.present).toBe(3);

    h = undoHistory(h);
    h = pushHistory(h, 99);
    expect(h.present).toBe(99);
    expect(canRedo(h)).toBe(false);
  });

  it("replaces present without polluting undo stack and respects history limit", () => {
    let h = createHistory(0, 3);
    h = replacePresent(h, 10);
    expect(h.present).toBe(10);
    expect(canUndo(h)).toBe(false);

    h = pushHistory(h, 11);
    h = pushHistory(h, 12);
    h = pushHistory(h, 13);
    h = pushHistory(h, 14);
    expect(h.past.length).toBe(3);
    expect(h.past).toEqual([11, 12, 13]);
  });
});
