import { describe, expect, it } from "vitest";

import { createElementBase } from "@/whiteboard/defaults";
import { SpreadHistory, type SpreadSnapshot } from "@/whiteboard/history";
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

  it("clears redo on a new action and caps undo at 80 snapshots", () => {
    const history = new SpreadHistory();
    const empty = snapshot(1, { 1: [], 2: [] });

    history.push(empty);
    history.undo(empty);

    expect(history.canRedo).toBe(true);

    history.push(snapshot(2, { 1: [], 2: [] }));

    expect(history.canRedo).toBe(false);

    history.clear();

    for (let index = 0; index < 85; index += 1) {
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

    expect(undoCount).toBe(80);
  });
});
