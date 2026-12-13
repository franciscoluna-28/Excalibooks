import { describe, expect, it } from "vitest";

import { APP_DEFAULTS, createElementBase } from "@/whiteboard/defaults";
import {
  boundsFromPoints,
  clamp,
  clampElementsToPage,
  clampElementToPage,
  clampPointToPage,
  degToRad,
  distanceToSegment,
  getElementAABB,
  getElementCenter,
  getElementsAABB,
  getLocalPoint,
  hitElement,
  isFreedrawPoints,
  isLinearElement,
  isShapeElement,
  matchesTool,
  pointNearPolyline,
  radToDeg,
  rectify,
  rectsIntersect,
  rotatePoint,
} from "@/whiteboard/geometry";
import type {
  FreedrawElement,
  ImageElement,
  LinearElement,
  ShapeElement,
  TextElement,
} from "@/whiteboard/types";

const PAGE_SIZE = APP_DEFAULTS.page.size;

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

function diamond(overrides: Partial<ShapeElement> = {}): ShapeElement {
  return {
    ...createElementBase("diamond", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    }),
    type: "diamond",
    radius: 0,
    ...overrides,
  };
}

function ellipse(overrides: Partial<ShapeElement> = {}): ShapeElement {
  return {
    ...createElementBase("ellipse", {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    }),
    type: "ellipse",
    radius: 0,
    ...overrides,
  };
}

function linear(
  type: "line" | "arrow",
  overrides: Partial<LinearElement> = {},
): LinearElement {
  return {
    ...createElementBase(type, {
      x: 10,
      y: 10,
      width: 100,
      height: 0,
    }),
    type,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
    startArrowhead: null,
    endArrowhead: null,
    ...overrides,
  };
}

function freedraw(overrides: Partial<FreedrawElement> = {}): FreedrawElement {
  return {
    ...createElementBase("freedraw", {
      x: 10,
      y: 10,
      width: 100,
      height: 0,
    }),
    type: "freedraw",
    points: [
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 0, pressure: 0.5 },
    ],
    simulatePressure: false,
    ...overrides,
  };
}

function text(overrides: Partial<TextElement> = {}): TextElement {
  return {
    ...createElementBase("text", { x: 0, y: 0, width: 100, height: 50 }),
    type: "text",
    text: "Hello",
    fontFamily: "virgil",
    fontSize: 20,
    lineHeight: 1.25,
    ...overrides,
  };
}

function image(overrides: Partial<ImageElement> = {}): ImageElement {
  return {
    ...createElementBase("image", { x: 0, y: 0, width: 100, height: 50 }),
    type: "image",
    assetId: "asset-1",
    naturalWidth: 100,
    naturalHeight: 50,
    ...overrides,
  };
}

describe("geometry primitives", () => {
  it("clamps values to the inclusive range", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
  });

  it("converts degrees and radians in both directions", () => {
    expect(degToRad(180)).toBeCloseTo(Math.PI, 12);
    expect(degToRad(0)).toBe(0);
    expect(radToDeg(Math.PI / 2)).toBeCloseTo(90, 12);

    for (const degrees of [-360, -90, 0, 45, 90, 180, 360]) {
      expect(radToDeg(degToRad(degrees))).toBeCloseTo(degrees, 12);
    }
  });

  it("rotates points around a center", () => {
    const rotated = rotatePoint({ x: 10, y: 0 }, { x: 0, y: 0 }, Math.PI / 2);

    expect(rotated.x).toBeCloseTo(0, 12);
    expect(rotated.y).toBeCloseTo(10, 12);

    const unmoved = rotatePoint({ x: 4, y: 7 }, { x: 4, y: 7 }, 1.234);

    expect(unmoved.x).toBeCloseTo(4, 12);
    expect(unmoved.y).toBeCloseTo(7, 12);
  });

  it("computes the element center from position and size", () => {
    expect(
      getElementCenter(rectangle({ x: 10, y: 20, width: 100, height: 50 })),
    ).toEqual({ x: 60, y: 45 });
  });

  it("rectifies reversed and equal points", () => {
    expect(rectify(10, 20, 0, 0)).toEqual({
      x: 0,
      y: 0,
      width: 10,
      height: 20,
    });
    expect(rectify(5, 5, 5, 5)).toEqual({
      x: 5,
      y: 5,
      width: 0,
      height: 0,
    });
  });

  it("detects intersections, containment, touching edges, and separation", () => {
    const base = { x: 0, y: 0, width: 10, height: 10 };

    expect(rectsIntersect(base, { x: 5, y: 5, width: 10, height: 10 })).toBe(
      true,
    );
    expect(rectsIntersect(base, { x: 10, y: 0, width: 5, height: 5 })).toBe(
      false,
    );
    expect(rectsIntersect(base, { x: 2, y: 2, width: 3, height: 3 })).toBe(
      true,
    );
    expect(rectsIntersect(base, { x: 20, y: 20, width: 5, height: 5 })).toBe(
      false,
    );
  });

  it("transforms points into element-local space", () => {
    const element = rectangle({ x: 10, y: 20, width: 100, height: 50 });

    expect(getLocalPoint(element, { x: 30, y: 50 })).toEqual({ x: 20, y: 30 });
    expect(
      getLocalPoint({ ...element, angle: Math.PI / 2 }, { x: 60, y: 45 }),
    ).toEqual({ x: 50, y: 25 });
  });

  it("measures distance to a segment including degenerate segments", () => {
    expect(
      distanceToSegment({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 }),
    ).toBe(5);
    expect(
      distanceToSegment({ x: 5, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }),
    ).toBe(0);
    expect(
      distanceToSegment({ x: 20, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }),
    ).toBe(10);
    expect(
      distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 }),
    ).toBe(5);
  });

  it("detects points near polylines with tolerance", () => {
    expect(pointNearPolyline({ x: 0, y: 0 }, [], 5)).toBe(false);
    expect(pointNearPolyline({ x: 3, y: 4 }, [{ x: 0, y: 0 }], 5)).toBe(true);
    expect(pointNearPolyline({ x: 3, y: 4 }, [{ x: 0, y: 0 }], 4)).toBe(false);

    const line = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];

    expect(pointNearPolyline({ x: 5, y: 1 }, line, 1.5)).toBe(true);
    expect(pointNearPolyline({ x: 5, y: 2 }, line, 1.5)).toBe(false);
    expect(pointNearPolyline({ x: 12, y: 5 }, line, 1.5)).toBe(false);
  });
});

describe("element bounds", () => {
  it("returns the exact box for an unrotated element", () => {
    expect(
      getElementAABB(rectangle({ x: 12, y: 34, width: 56, height: 78 })),
    ).toEqual({ x: 12, y: 34, width: 56, height: 78 });
  });

  it("swaps width and height for a quarter-turn", () => {
    const box = getElementAABB(
      rectangle({
        x: 0,
        y: 0,
        width: 100,
        height: 40,
        angle: Math.PI / 2,
      }),
    );

    expect(box.x).toBeCloseTo(30, 10);
    expect(box.y).toBeCloseTo(-30, 10);
    expect(box.width).toBeCloseTo(40, 10);
    expect(box.height).toBeCloseTo(100, 10);
  });

  it("computes the same box for opposite quarter-turns", () => {
    const element = rectangle({
      x: 0,
      y: 0,
      width: 100,
      height: 40,
    });
    const clockwise = getElementAABB({ ...element, angle: Math.PI / 2 });
    const counterClockwise = getElementAABB({
      ...element,
      angle: -Math.PI / 2,
    });

    expect(clockwise).toEqual(counterClockwise);
  });

  it("preserves the box after a full turn", () => {
    const box = getElementAABB(
      rectangle({
        x: 10,
        y: 20,
        width: 100,
        height: 40,
        angle: Math.PI * 2,
      }),
    );

    expect(box.x).toBeCloseTo(10, 10);
    expect(box.y).toBeCloseTo(20, 10);
    expect(box.width).toBeCloseTo(100, 10);
    expect(box.height).toBeCloseTo(40, 10);
  });

  it("returns null for an empty element list", () => {
    expect(getElementsAABB([])).toBeNull();
  });

  it("unions multiple element bounds", () => {
    const box = getElementsAABB([
      rectangle({ x: 10, y: 20, width: 30, height: 40 }),
      rectangle({ x: 100, y: 5, width: 20, height: 10 }),
    ]);

    expect(box).toEqual({ x: 10, y: 5, width: 110, height: 55 });
  });
});

describe("point bounds and page clamping", () => {
  it("uses the minimum size for empty and single-point bounds", () => {
    expect(boundsFromPoints([])).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      points: [],
    });

    expect(boundsFromPoints([{ x: 5, y: 6 }], 10)).toEqual({
      x: 5,
      y: 6,
      width: 10,
      height: 10,
      points: [{ x: 0, y: 0 }],
    });
  });

  it("normalizes points relative to their minimum corner", () => {
    expect(
      boundsFromPoints([
        { x: 10, y: 20 },
        { x: 30, y: 50 },
      ]),
    ).toEqual({
      x: 10,
      y: 20,
      width: 20,
      height: 30,
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 30 },
      ],
    });

    expect(
      boundsFromPoints([
        { x: -10, y: -20 },
        { x: 10, y: 20 },
      ]),
    ).toEqual({
      x: -10,
      y: -20,
      width: 20,
      height: 40,
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 40 },
      ],
    });
  });

  it("clamps points to the page edges", () => {
    expect(clampPointToPage({ x: -5, y: 2000 }, PAGE_SIZE)).toEqual({
      x: 0,
      y: PAGE_SIZE.height,
    });
    expect(clampPointToPage({ x: 500, y: 600 }, PAGE_SIZE)).toEqual({
      x: 500,
      y: 600,
    });
    expect(
      clampPointToPage({ x: PAGE_SIZE.width + 10, y: 0 }, PAGE_SIZE),
    ).toEqual({ x: PAGE_SIZE.width, y: 0 });
  });

  it("clamps elements on every page edge", () => {
    const topLeft = rectangle({ x: -20, y: -10, width: 100, height: 100 });
    clampElementToPage(topLeft, PAGE_SIZE);
    expect(topLeft).toMatchObject({ x: 0, y: 0 });

    const bottomRight = rectangle({
      x: PAGE_SIZE.width - 50,
      y: PAGE_SIZE.height - 50,
      width: 100,
      height: 100,
    });
    clampElementToPage(bottomRight, PAGE_SIZE);
    expect(bottomRight.x).toBe(PAGE_SIZE.width - 100);
    expect(bottomRight.y).toBe(PAGE_SIZE.height - 100);

    const inside = rectangle({ x: 100, y: 100, width: 100, height: 100 });
    clampElementToPage(inside, PAGE_SIZE);
    expect(inside).toMatchObject({ x: 100, y: 100 });
  });

  it("centers oversized elements instead of pinning them to an edge", () => {
    const oversized = rectangle({
      x: 100,
      y: 100,
      width: PAGE_SIZE.width + 300,
      height: PAGE_SIZE.height + 200,
    });
    clampElementToPage(oversized, PAGE_SIZE);

    expect(oversized.x).toBe(-150);
    expect(oversized.y).toBe(-100);
    const center = getElementCenter(oversized);
    expect(center.x).toBeCloseTo(PAGE_SIZE.width / 2, 10);
    expect(center.y).toBeCloseTo(PAGE_SIZE.height / 2, 10);
  });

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

  it("centers an oversized group without collapsing its relative spacing", () => {
    const first = rectangle({ x: -100, y: 0, width: 800, height: 100 });
    const second = rectangle({ x: 900, y: 0, width: 800, height: 100 });

    clampElementsToPage([first, second], PAGE_SIZE);
    const box = getElementsAABB([first, second]);

    expect(box).not.toBeNull();
    expect((box?.x ?? 0) + (box?.width ?? 0) / 2).toBeCloseTo(
      PAGE_SIZE.width / 2,
      8,
    );
    expect(second.x - first.x).toBe(1000);
  });

  it("leaves an empty group untouched and preserves spacing in a group clamp", () => {
    expect(() => clampElementsToPage([], PAGE_SIZE)).not.toThrow();

    const inside = rectangle({ x: 100, y: 100, width: 100, height: 100 });
    clampElementsToPage([inside], PAGE_SIZE);
    expect(inside).toMatchObject({ x: 100, y: 100 });

    const first = rectangle({ x: -50, y: 100, width: 100, height: 100 });
    const second = rectangle({ x: 100, y: 100, width: 100, height: 100 });
    clampElementsToPage([first, second], PAGE_SIZE);

    expect(first.x).toBe(0);
    expect(second.x - first.x).toBe(150);
    expect(second.y - first.y).toBe(0);
  });

  it("clamps a rotated group by its visible bounds", () => {
    const first = rectangle({
      x: -40,
      y: 100,
      width: 100,
      height: 40,
      angle: Math.PI / 6,
    });
    const second = rectangle({
      x: 200,
      y: 100,
      width: 100,
      height: 40,
      angle: -Math.PI / 6,
    });

    clampElementsToPage([first, second], PAGE_SIZE);
    const box = getElementsAABB([first, second]);

    expect(box).not.toBeNull();
    expect(box?.x ?? NaN).toBeGreaterThanOrEqual(-1e-9);
    expect(box?.y ?? NaN).toBeGreaterThanOrEqual(-1e-9);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
      PAGE_SIZE.width + 1e-9,
    );
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
      PAGE_SIZE.height + 1e-9,
    );
    expect(second.x - first.x).toBe(240);
  });
});

describe("hit testing", () => {
  it("hit-tests rectangles with padding", () => {
    const element = rectangle({ x: 0, y: 0, width: 100, height: 100 });

    expect(hitElement(element, { x: 50, y: 50 })).toBe(true);
    expect(hitElement(element, { x: -2, y: -2 })).toBe(true);
    expect(hitElement(element, { x: -10, y: -10 })).toBe(false);
    expect(hitElement(element, { x: 150, y: 50 })).toBe(false);
  });

  it("hit-tests diamonds by their filled shape", () => {
    const element = diamond({ x: 0, y: 0, width: 100, height: 100 });

    expect(hitElement(element, { x: 50, y: 50 })).toBe(true);
    expect(hitElement(element, { x: 50, y: 10 })).toBe(true);
    expect(hitElement(element, { x: 5, y: 5 })).toBe(false);
    expect(hitElement(element, { x: -10, y: 50 })).toBe(false);
  });

  it("hit-tests ellipses by their filled shape", () => {
    const element = ellipse({ x: 0, y: 0, width: 100, height: 100 });

    expect(hitElement(element, { x: 50, y: 50 })).toBe(true);
    expect(hitElement(element, { x: 50, y: 5 })).toBe(true);
    expect(hitElement(element, { x: 0, y: 0 })).toBe(false);
    expect(hitElement(element, { x: 50, y: 110 })).toBe(false);
  });

  it("hit-tests text and image elements as rectangles", () => {
    expect(hitElement(text(), { x: 50, y: 25 })).toBe(true);
    expect(hitElement(text(), { x: 50, y: 80 })).toBe(false);
    expect(hitElement(image(), { x: 50, y: 25 })).toBe(true);
    expect(hitElement(image(), { x: -20, y: 25 })).toBe(false);
  });

  it("hit-tests lines, arrows, and freedraw strokes by distance", () => {
    for (const element of [linear("line"), linear("arrow"), freedraw()]) {
      expect(hitElement(element, { x: 60, y: 10 })).toBe(true);
      expect(hitElement(element, { x: 60, y: 20 })).toBe(false);
    }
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

describe("element type predicates", () => {
  it("identifies linear elements", () => {
    expect(isLinearElement(linear("line"))).toBe(true);
    expect(isLinearElement(linear("arrow"))).toBe(true);
    expect(isLinearElement(rectangle())).toBe(false);
  });

  it("identifies shape elements", () => {
    expect(isShapeElement(rectangle())).toBe(true);
    expect(isShapeElement(diamond())).toBe(true);
    expect(isShapeElement(ellipse())).toBe(true);
    expect(isShapeElement(text())).toBe(false);
  });

  it("identifies freedraw point arrays", () => {
    expect(isFreedrawPoints([])).toBe(false);
    expect(isFreedrawPoints([{ x: 0, y: 0 }])).toBe(false);
    expect(isFreedrawPoints([{ x: 0, y: 0, pressure: 0.5 }])).toBe(true);
    expect(
      isFreedrawPoints([
        { x: 0, y: 0, pressure: 0.5 },
        { x: 1, y: 1, pressure: 0.5 },
      ]),
    ).toBe(true);
  });

  it("matches tools exactly", () => {
    expect(matchesTool("rectangle", "rectangle")).toBe(true);
    expect(matchesTool("rectangle", "ellipse")).toBe(false);
    expect(matchesTool("line", "line")).toBe(true);
    expect(matchesTool("line", "arrow")).toBe(false);
  });
});
