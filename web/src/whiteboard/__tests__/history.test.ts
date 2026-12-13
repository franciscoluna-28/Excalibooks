import { describe, expect, it } from "vitest";

import { APP_DEFAULTS, createElementBase } from "@/whiteboard/defaults";
import {
  cloneElements,
  cloneSpreadSnapshot,
  SpreadHistory,
  type SpreadSnapshot,
} from "@/whiteboard/history";
import type { FreedrawElement, SceneElement } from "@/whiteboard/types";

function stroke(id: string, x = 10): FreedrawElement {
  return {
    ...createElementBase("freedraw", { id, x, y: 20, width: 30, height: 40 }),
    type: "freedraw",
    points: [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 30, y: 40, pressure: 0.7 },
    ],
    simulatePressure: false,
  };
}

function snapshot(
  activePageNumber: number,
  pages: Record<number, SceneElement[]>,
): SpreadSnapshot {
  return { activePageNumber, pages };
}

describe("SpreadHistory", () => {
  it("undoes and redoes a cross-page transfer as one atomic action", () => {
    const history = new SpreadHistory();
    const before = snapshot(1, { 1: [stroke("a")], 2: [] });
    const after = snapshot(2, { 1: [], 2: [stroke("a")] });

    history.push(before);
    const undone = history.undo(after);

    expect(undone).toEqual(before);
    expect(undone?.activePageNumber).toBe(1);
    expect(undone?.pages[1]).toHaveLength(1);
    expect(undone?.pages[2]).toHaveLength(0);

    const redone = history.redo(undone as SpreadSnapshot);

    expect(redone).toEqual(after);
    expect(redone?.activePageNumber).toBe(2);
    expect(redone?.pages[1]).toHaveLength(0);
    expect(redone?.pages[2]).toHaveLength(1);
  });

  it("returns null and leaves state intact when there is nothing to restore", () => {
    const history = new SpreadHistory();
    const current = snapshot(1, { 1: [], 2: [] });

    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.undo(current)).toBeNull();
    expect(history.redo(current)).toBeNull();
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
  });

  it("deep-clones snapshots so later mutations cannot rewrite history", () => {
    const history = new SpreadHistory();
    const initial = snapshot(1, { 1: [stroke("a")], 2: [] });

    history.push(initial);

    const source = initial.pages[1][0] as FreedrawElement;
    source.x = 9_999;
    source.points[0].pressure = 1;

    const undone = history.undo(snapshot(2, { 1: [], 2: [] }));
    const restored = undone?.pages[1][0] as FreedrawElement;

    expect(restored.x).toBe(10);
    expect(restored.points[0].pressure).toBe(0.5);
    expect(restored).not.toBe(source);
  });

  it("clones the redo snapshot so mutating the current state cannot corrupt it", () => {
    const history = new SpreadHistory();
    const before = snapshot(1, { 1: [stroke("a")], 2: [] });
    const after = snapshot(2, { 1: [], 2: [stroke("b")] });

    history.push(before);
    history.undo(after);

    (after.pages[2][0] as FreedrawElement).x = 9_999;
    (after.pages[2][0] as FreedrawElement).points[1].pressure = 1;

    const redone = history.redo(snapshot(1, { 1: [], 2: [] }));
    const restored = redone?.pages[2][0] as FreedrawElement;

    expect(restored.x).toBe(10);
    expect(restored.points[1].pressure).toBe(0.7);
  });

  it("clears redo on a new action and caps undo at the configured limit", () => {
    const history = new SpreadHistory();
    const empty = snapshot(1, { 1: [], 2: [] });

    history.push(empty);
    history.undo(empty);

    expect(history.canRedo).toBe(true);

    history.push(snapshot(2, { 1: [], 2: [] }));

    expect(history.canRedo).toBe(false);

    history.clear();

    const maxSnapshots = APP_DEFAULTS.history.maxSnapshots;
    for (let index = 0; index < maxSnapshots + 5; index += 1) {
      history.push(snapshot(index + 1, { 1: [], 2: [] }));
    }

    let current = snapshot(999, { 1: [], 2: [] });
    let undoCount = 0;

    while (history.canUndo) {
      const previous = history.undo(current);
      expect(previous).not.toBeNull();
      current = previous as SpreadSnapshot;
      undoCount += 1;
    }

    expect(undoCount).toBe(maxSnapshots);
    expect(current.activePageNumber).toBe(6);
  });

  it("clears both stacks", () => {
    const history = new SpreadHistory();
    const empty = snapshot(1, { 1: [], 2: [] });

    history.push(empty);
    history.undo(empty);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);

    history.clear();

    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.undo(empty)).toBeNull();
    expect(history.redo(empty)).toBeNull();
  });

  it("clones spread snapshots with numeric-equivalent string keys", () => {
    const source = {
      activePageNumber: 2,
      pages: {
        "1": [stroke("a")],
        "2": [stroke("b")],
      },
    } as unknown as SpreadSnapshot;

    const clone = cloneSpreadSnapshot(source);

    expect(Object.keys(clone.pages)).toEqual(["1", "2"]);
    expect(clone.activePageNumber).toBe(2);
    expect(clone.pages[1]).toHaveLength(1);
    expect(clone.pages[2]).toHaveLength(1);
    expect(clone.pages[1]).not.toBe(source.pages[1]);
    expect(clone.pages[1][0]).not.toBe(source.pages[1][0]);
  });

  it("falls back to JSON cloning when structuredClone is unavailable", () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "structuredClone",
    );
    if (!descriptor) {
      throw new Error("Expected a global structuredClone");
    }

    Object.defineProperty(globalThis, "structuredClone", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    try {
      const source: SceneElement[] = [stroke("fallback")];
      const clone = cloneElements(source);

      expect(clone).toEqual(source);
      expect(clone).not.toBe(source);
      expect(clone[0]).not.toBe(source[0]);

      (clone[0] as FreedrawElement).points[0].x = 99;
      expect((source[0] as FreedrawElement).points[0].x).toBe(0);
    } finally {
      Object.defineProperty(globalThis, "structuredClone", descriptor);
    }
  });
});
