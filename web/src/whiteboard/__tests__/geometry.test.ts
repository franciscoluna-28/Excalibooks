import { describe, expect, it } from "vitest";

import { createElementBase, PAGE_SIZE } from "@/whiteboard/defaults";
import {
  clampElementsToPage,
  clampElementToPage,
  getElementAABB,
  getElementsAABB,
  hitElement,
} from "@/whiteboard/geometry";
import type { ShapeElement } from "@/whiteboard/types";

function rectangle(overrides: Partial<ShapeElement> = {}): ShapeElement {
  return {
    ...createElementBase("rectangle", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    }),
    type: "rectangle",
    radius: 0,
    ...overrides,
  };
}

describe("page geometry boundaries", () => {
  it("clamps a rotated element inside the page without changing its size", () => {
    const element = rectangle({
      x: -20,
      y: -10,
      width: 120,
      height: 40,
      angle: Math.PI / 6,
    });
    const before = getElementAABB(element);

    clampElementToPage(element, PAGE_SIZE);
    const after = getElementAABB(element);

    expect(after.x).toBeGreaterThanOrEqual(-1e-9);
    expect(after.y).toBeGreaterThanOrEqual(-1e-9);
    expect(after.x + after.width).toBeLessThanOrEqual(PAGE_SIZE.width + 1e-9);
    expect(after.y + after.height).toBeLessThanOrEqual(PAGE_SIZE.height + 1e-9);
    expect(after.width).toBeCloseTo(before.width, 8);
    expect(after.height).toBeCloseTo(before.height, 8);
  });

  it("clamps a transferred group without collapsing its relative spacing", () => {
    const first = rectangle({ x: -50, y: 100, width: 100, height: 100 });
    const second = rectangle({ x: 100, y: 100, width: 100, height: 100 });

    clampElementsToPage([first, second], PAGE_SIZE);

    expect(first.x).toBe(0);
    expect(second.x - first.x).toBe(150);
    expect(second.y - first.y).toBe(0);

    const hugeFirst = rectangle({ x: -100, y: 0, width: 800, height: 100 });
    const hugeSecond = rectangle({ x: 900, y: 0, width: 800, height: 100 });

    clampElementsToPage([hugeFirst, hugeSecond], PAGE_SIZE);
    const box = getElementsAABB([hugeFirst, hugeSecond]);

    expect(box).not.toBeNull();
    expect((box?.x ?? 0) + (box?.width ?? 0) / 2).toBeCloseTo(
      PAGE_SIZE.width / 2,
      8,
    );
    expect(hugeSecond.x - hugeFirst.x).toBe(1000);
  });

  it("hit-tests rotated elements in local space", () => {
    const element = rectangle({
      x: 100,
      y: 100,
      width: 100,
      height: 20,
      angle: Math.PI / 2,
    });

    expect(hitElement(element, { x: 150, y: 150 })).toBe(true);
    expect(hitElement(element, { x: 190, y: 110 })).toBe(false);
  });
});
