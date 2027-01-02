import { describe, expect, it } from "vitest";

import { createElementBase } from "@/whiteboard/defaults";
import {
  dedupeElementsById,
  mergeTransferredElements,
  getPageContentText,
} from "@/whiteboard/elements";
import type { SceneElement, ShapeElement } from "@/whiteboard/types";

function rectangle(id: string, x: number): ShapeElement {
  return {
    ...createElementBase("rectangle", {
      id,
      x,
      y: 0,
      width: 10,
      height: 10,
    }),
    type: "rectangle",
    radius: 0,
  };
}

function textBlock(id: string, text: string): SceneElement {
  return {
    ...createElementBase("text", { id, x: 0, y: 0, width: 10, height: 10 }),
    type: "text",
    text,
    fontFamily: "virgil",
    fontSize: 20,
    lineHeight: 1.25,
  };
}

function ids(elements: readonly SceneElement[]): string[] {
  return elements.map((element) => element.id);
}

describe("element id invariants", () => {
  it("keeps the last element for each id and preserves z-order", () => {
    const first = rectangle("a", 1);
    const middle = rectangle("b", 2);
    const last = rectangle("a", 3);
    const tail = rectangle("c", 4);

    const result = dedupeElementsById([first, middle, last, tail]);

    expect(ids(result)).toEqual(["b", "a", "c"]);
    expect((result[1] as ShapeElement).x).toBe(3);
  });

  it("does not mutate the input array", () => {
    const first = rectangle("a", 1);
    const duplicate = rectangle("a", 2);

    const result = dedupeElementsById([first, duplicate]);

    expect(result).toHaveLength(1);
    expect(result[0]).toBe(duplicate);
    expect(first.x).toBe(1);
    expect(duplicate.x).toBe(2);
  });

  it("removes duplicates across multiple ids", () => {
    const result = dedupeElementsById([
      rectangle("a", 1),
      rectangle("b", 2),
      rectangle("a", 3),
      rectangle("b", 4),
      rectangle("a", 5),
    ]);

    expect(ids(result)).toEqual(["b", "a"]);
    expect((result[0] as ShapeElement).x).toBe(4);
    expect((result[1] as ShapeElement).x).toBe(5);
  });

  it("replaces target elements with the transferred version instead of duplicating", () => {
    const target = rectangle("a", 100);
    const untouched = rectangle("b", 200);
    const transferred = rectangle("a", 300);
    const added = rectangle("c", 400);

    const result = mergeTransferredElements(
      [target, untouched],
      [transferred, added],
    );

    expect(ids(result)).toEqual(["b", "a", "c"]);
    expect((result[1] as ShapeElement).x).toBe(300);
    expect(result).not.toContain(target);
  });

  it("repairs duplicate ids already present on the target page", () => {
    const oldDuplicate = rectangle("a", 1);
    const newDuplicate = rectangle("a", 2);
    const other = rectangle("b", 3);
    const transferred = rectangle("c", 4);

    const result = mergeTransferredElements(
      [oldDuplicate, newDuplicate, other],
      [transferred],
    );

    expect(ids(result)).toEqual(["a", "b", "c"]);
    expect((result[0] as ShapeElement).x).toBe(2);
  });

  it("returns a deduplicated target when nothing is transferred", () => {
    const result = mergeTransferredElements(
      [rectangle("a", 1), rectangle("a", 2)],
      [],
    );

    expect(ids(result)).toEqual(["a"]);
    expect((result[0] as ShapeElement).x).toBe(2);
  });

  it("extracts and normalizes only text element content", () => {
    const result = getPageContentText([
      rectangle("a", 1),
      textBlock("b", "  First   note\nline  "),
      textBlock("c", "Second\t note"),
      textBlock("d", "   "),
    ]);

    expect(result).toBe("First note line Second note");
  });
});
