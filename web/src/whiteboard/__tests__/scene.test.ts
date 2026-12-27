import { describe, expect, it } from "vitest";

import { createElementBase } from "@/whiteboard/defaults";
import { SceneDocument } from "@/whiteboard/engine/scene";
import type { PageDoc, SceneElement, ShapeElement } from "@/whiteboard/types";

function makePage(elements: SceneElement[] = []): PageDoc {
  return {
    schema: "excalibooks.page",
    version: 1,
    notebookId: "test",
    pageNumber: 1,
    size: { width: 1200, height: 1800 },
    background: "#ffffff",
    elements,
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function rect(id: string, overrides: Partial<ShapeElement> = {}): ShapeElement {
  return {
    ...createElementBase("rectangle", { x: 0, y: 0, width: 10, height: 10 }),
    type: "rectangle",
    radius: 12,
    ...overrides,
    id,
  };
}

describe("SceneDocument construction", () => {
  it("clones the incoming elements instead of aliasing them", () => {
    const source = [rect("a")];
    const scene = new SceneDocument(makePage(source));
    expect(scene.elements[0]).not.toBe(source[0]);
  });

  it("dedupes duplicate ids keeping the last (topmost) copy", () => {
    const scene = new SceneDocument(
      makePage([rect("a", { x: 1 }), rect("a", { x: 2 })]),
    );
    expect(scene.elements).toHaveLength(1);
    expect(scene.elements[0].x).toBe(2);
  });
});

describe("SceneDocument element mutations", () => {
  it("appends elements in z-order", () => {
    const scene = new SceneDocument(makePage());
    scene.add(rect("a"));
    scene.add(rect("b"));
    expect(scene.elements.map((element) => element.id)).toEqual(["a", "b"]);
  });

  it("keeps ids unique by replacing on re-add", () => {
    const scene = new SceneDocument(makePage([rect("a", { x: 1 })]));
    scene.add(rect("a", { x: 9 }));
    expect(scene.elements).toHaveLength(1);
    expect(scene.elements[0].x).toBe(9);
  });

  it("remove drops the element and its selection entry, and reports unknown ids", () => {
    const scene = new SceneDocument(makePage([rect("a"), rect("b")]));
    scene.setSelection(["a", "b"]);

    expect(scene.remove("a")).toBe(true);
    expect(scene.selection.has("a")).toBe(false);
    expect(scene.selection.has("b")).toBe(true);
    expect(scene.remove("missing")).toBe(false);
  });
});

describe("SceneDocument.replaceAll", () => {
  it("dedupes and clones, and drops selection entries that no longer exist", () => {
    const scene = new SceneDocument(makePage([rect("a"), rect("b")]));
    scene.setSelection(["a", "b"]);

    scene.replaceAll([rect("b"), rect("b"), rect("c")]);

    expect(scene.elements.map((element) => element.id)).toEqual(["b", "c"]);
    expect(scene.selection.has("a")).toBe(false);
    expect(scene.selection.has("b")).toBe(true);
  });
});

describe("SceneDocument.reorderSelected", () => {
  it("moves selected elements to the front preserving relative order", () => {
    const scene = new SceneDocument(
      makePage([rect("a"), rect("b"), rect("c"), rect("d")]),
    );
    scene.setSelection(["a", "c"]);

    expect(scene.reorderSelected(true)).toBe(true);
    expect(scene.elements.map((element) => element.id)).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
  });

  it("moves selected elements to the back preserving relative order", () => {
    const scene = new SceneDocument(
      makePage([rect("a"), rect("b"), rect("c"), rect("d")]),
    );
    scene.setSelection(["b", "d"]);

    expect(scene.reorderSelected(false)).toBe(true);
    expect(scene.elements.map((element) => element.id)).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
  });

  it("reports no change when the order is already correct", () => {
    const scene = new SceneDocument(makePage([rect("a"), rect("b")]));
    scene.setSelection(["a"]);
    expect(scene.reorderSelected(true)).toBe(true);
    expect(scene.reorderSelected(true)).toBe(false);
  });

  it("reports no change for an empty selection", () => {
    const scene = new SceneDocument(makePage([rect("a")]));
    expect(scene.reorderSelected(true)).toBe(false);
  });
});

describe("SceneDocument selection", () => {
  it("setSelection keeps only ids present in the scene", () => {
    const scene = new SceneDocument(makePage([rect("a")]));
    scene.setSelection(["a", "ghost"]);
    expect([...scene.selection]).toEqual(["a"]);
  });

  it("toggleSelection adds and removes ids", () => {
    const scene = new SceneDocument(makePage([rect("a"), rect("b")]));
    scene.toggleSelection("a");
    expect(scene.selection.has("a")).toBe(true);
    scene.toggleSelection("a");
    expect(scene.selection.has("a")).toBe(false);
    scene.toggleSelection("b");
    expect(scene.selection.has("b")).toBe(true);
  });

  it("selectAll selects every element, clearSelection empties it", () => {
    const scene = new SceneDocument(makePage([rect("a"), rect("b")]));
    scene.selectAll();
    expect(scene.selection.size).toBe(2);
    scene.clearSelection();
    expect(scene.selection.size).toBe(0);
  });

  it("selectedElements returns only selected elements in z-order", () => {
    const scene = new SceneDocument(
      makePage([rect("a"), rect("b"), rect("c")]),
    );
    scene.setSelection(["c", "a"]);
    expect(scene.selectedElements().map((element) => element.id)).toEqual([
      "a",
      "c",
    ]);
  });
});

describe("SceneDocument.snapshot", () => {
  it("returns clones that never mutate the live scene", () => {
    const scene = new SceneDocument(makePage([rect("a")]));
    const snapshot = scene.snapshot();

    snapshot[0].x = 999;
    snapshot.push(rect("b"));

    expect(scene.elements).toHaveLength(1);
    expect(scene.elements[0].x).toBe(0);
  });
});
