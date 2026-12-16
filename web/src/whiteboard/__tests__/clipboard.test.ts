import { beforeEach, describe, expect, it } from "vitest";

import {
  clearClipboard,
  copyElements,
  hasClipboard,
  preparePaste,
  readClipboard,
} from "@/whiteboard/clipboard";
import { APP_DEFAULTS, createElementBase } from "@/whiteboard/defaults";
import type { ShapeElement } from "@/whiteboard/types";

function rect(id: string, x = 10, y = 20): ShapeElement {
  return {
    ...createElementBase("rectangle", { id, x, y, width: 30, height: 40 }),
    type: "rectangle",
    radius: 0,
  };
}

const PAGE = APP_DEFAULTS.page.size;

beforeEach(() => {
  clearClipboard();
});

describe("clipboard", () => {
  it("starts empty", () => {
    expect(hasClipboard()).toBe(false);
    expect(readClipboard()).toBeNull();
  });

  it("stores a deep copy that later mutations cannot reach", () => {
    const source = [rect("a")];
    copyElements(source);

    source[0].x = 999;

    const stored = readClipboard();
    expect(stored).toHaveLength(1);
    expect(stored?.[0].x).toBe(10);
  });

  it("keeps the existing clipboard when copying nothing", () => {
    copyElements([rect("a")]);
    copyElements([]);

    expect(hasClipboard()).toBe(true);
    expect(readClipboard()?.[0].id).toBe("a");
  });

  it("stays empty when copying nothing into an empty clipboard", () => {
    copyElements([]);

    expect(hasClipboard()).toBe(false);
  });

  it("returns independent copies from readClipboard", () => {
    copyElements([rect("a")]);

    const first = readClipboard();
    if (first) {
      first[0].x = 123;
    }

    expect(readClipboard()?.[0].x).toBe(10);
  });

  it("regenerates ids while preserving z-order", () => {
    const pasted = preparePaste([rect("a"), rect("b")], null, PAGE);

    expect(pasted).toHaveLength(2);
    expect(pasted[0].id).not.toBe("a");
    expect(pasted[1].id).not.toBe("b");
    expect(pasted[0].id).not.toBe(pasted[1].id);
    expect(pasted.map((element) => element.type)).toEqual([
      "rectangle",
      "rectangle",
    ]);
  });

  it("places the top-left corner on the given point", () => {
    const [pasted] = preparePaste(
      [rect("a", 10, 20)],
      { x: 200, y: 150 },
      PAGE,
    );

    expect(pasted.x).toBe(200);
    expect(pasted.y).toBe(150);
  });

  it("offsets from the original position when no point is given", () => {
    const [pasted] = preparePaste([rect("a", 10, 20)], null, PAGE);

    expect(pasted.x).toBe(20);
    expect(pasted.y).toBe(30);
  });

  it("clamps pasted elements onto the page", () => {
    const [pasted] = preparePaste(
      [rect("a", 10, 20)],
      { x: PAGE.width + 500, y: PAGE.height + 500 },
      PAGE,
    );

    expect(pasted.x).toBeLessThanOrEqual(PAGE.width);
    expect(pasted.y).toBeLessThanOrEqual(PAGE.height);
  });

  it("returns nothing for an empty paste", () => {
    expect(preparePaste([], null, PAGE)).toEqual([]);
  });
});
