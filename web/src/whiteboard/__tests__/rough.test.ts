import type { Drawable, OpSet, ResolvedOptions } from "roughjs/bin/core";
import { describe, expect, it } from "vitest";

import { APP_DEFAULTS, createElementBase } from "@/whiteboard/defaults";
import {
  drawRoughDrawable,
  getLinearDrawables,
  getShapeDrawable,
  type RoughContext,
} from "@/whiteboard/rough";
import type { LinearElement, ShapeElement } from "@/whiteboard/types";

interface RecordedCall {
  method: string;
  args: unknown[];
}

function recordingContext(): {
  context: RoughContext;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const record = (method: string, ...args: unknown[]) => {
    calls.push({ method, args });
  };

  return {
    calls,
    context: {
      beginPath: () => record("beginPath"),
      moveTo: (x, y) => record("moveTo", x, y),
      lineTo: (x, y) => record("lineTo", x, y),
      bezierCurveTo: (cp1x, cp1y, cp2x, cp2y, x, y) =>
        record("bezierCurveTo", cp1x, cp1y, cp2x, cp2y, x, y),
      closePath: () => record("closePath"),
      fill: () => record("fill"),
      stroke: () => record("stroke"),
      setAttr: (attr, value) => record("setAttr", attr, value),
      setLineDash: (segments) => record("setLineDash", segments),
    },
  };
}

function shape(
  type: "rectangle" | "diamond" | "ellipse",
  overrides: Partial<ShapeElement> = {},
): ShapeElement {
  return {
    ...createElementBase(type, { x: 0, y: 0, width: 100, height: 60 }),
    type,
    radius: 0,
    ...overrides,
  };
}

function linear(
  type: "line" | "arrow",
  overrides: Partial<LinearElement> = {},
): LinearElement {
  return {
    ...createElementBase(type, { x: 0, y: 0, width: 100, height: 0 }),
    type,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 40 },
    ],
    startArrowhead: null,
    endArrowhead: null,
    ...overrides,
  };
}

describe("rough shape drawables", () => {
  it("generates non-empty drawables for every shape type", () => {
    for (const type of ["rectangle", "diamond", "ellipse"] as const) {
      const drawable = getShapeDrawable(shape(type));

      expect(drawable.sets.length).toBeGreaterThan(0);
      expect(drawable.sets.some((set) => set.ops.length > 0)).toBe(true);
    }
  });

  it("caches by geometry and style but not by element id", () => {
    const first = shape("rectangle", { seed: 123, width: 120, height: 80 });
    const same = shape("rectangle", { seed: 123, width: 120, height: 80 });
    const differentSeed = shape("rectangle", {
      seed: 124,
      width: 120,
      height: 80,
    });
    const differentSize = shape("rectangle", {
      seed: 123,
      width: 121,
      height: 80,
    });

    expect(getShapeDrawable(first)).toBe(getShapeDrawable(same));
    expect(getShapeDrawable(differentSeed)).not.toBe(getShapeDrawable(first));
    expect(getShapeDrawable(differentSize)).not.toBe(getShapeDrawable(first));
  });

  it("clamps rounded radius to half the smallest side", () => {
    const zero = getShapeDrawable(shape("rectangle", { seed: 7, radius: 0 }));
    const negative = getShapeDrawable(
      shape("rectangle", { seed: 7, radius: -25 }),
    );
    const half = getShapeDrawable(shape("rectangle", { seed: 7, radius: 30 }));
    const oversized = getShapeDrawable(
      shape("rectangle", { seed: 7, radius: 10_000 }),
    );

    expect(negative.sets).toEqual(zero.sets);
    expect(oversized.sets).toEqual(half.sets);
  });
});

describe("rough linear drawables", () => {
  it("adds two arrowhead strokes only for arrows with an end arrowhead", () => {
    expect(getLinearDrawables(linear("line"))).toHaveLength(1);
    expect(
      getLinearDrawables(linear("arrow", { endArrowhead: "arrow" })),
    ).toHaveLength(3);
    expect(
      getLinearDrawables(linear("arrow", { endArrowhead: "bar" })),
    ).toHaveLength(3);
  });

  it("skips arrowheads when there are fewer than two points", () => {
    const singlePoint = linear("arrow", {
      endArrowhead: "arrow",
      points: [{ x: 0, y: 0 }],
    });

    expect(getLinearDrawables(singlePoint)).toHaveLength(1);
  });

  it("caches linear drawables by geometry and style", () => {
    const first = linear("arrow", { seed: 321, endArrowhead: "arrow" });
    const same = linear("arrow", { seed: 321, endArrowhead: "arrow" });
    const differentSeed = linear("arrow", {
      seed: 322,
      endArrowhead: "arrow",
    });

    expect(getLinearDrawables(first)).toBe(getLinearDrawables(same));
    expect(getLinearDrawables(differentSeed)).not.toBe(
      getLinearDrawables(first),
    );
  });
});

describe("drawRoughDrawable", () => {
  it("dispatches path operations and paints fill and stroke sets", () => {
    const { context, calls } = recordingContext();
    const drawable = {
      shape: "path",
      options: {
        stroke: "#111111",
        strokeWidth: 2,
        fill: "#eeeeee",
        fillWeight: 1.5,
        strokeLineDash: [4, 2],
      } as ResolvedOptions,
      sets: [
        {
          type: "fillPath",
          ops: [
            { op: "move", data: [1, 2] },
            { op: "lineTo", data: [3, 4] },
            { op: "bcurveTo", data: [5, 6, 7, 8, 9, 10] },
          ],
        },
        {
          type: "path",
          ops: [
            { op: "move", data: [11, 12] },
            { op: "lineTo", data: [13, 14] },
          ],
        },
      ] as OpSet[],
    } as Drawable;

    drawRoughDrawable(context, drawable);

    expect(calls).toEqual([
      { method: "beginPath", args: [] },
      { method: "moveTo", args: [1, 2] },
      { method: "lineTo", args: [3, 4] },
      { method: "bezierCurveTo", args: [5, 6, 7, 8, 9, 10] },
      { method: "closePath", args: [] },
      { method: "setAttr", args: ["fillStyle", "#eeeeee"] },
      { method: "fill", args: [] },
      { method: "beginPath", args: [] },
      { method: "moveTo", args: [11, 12] },
      { method: "lineTo", args: [13, 14] },
      { method: "setLineDash", args: [[]] },
      { method: "setAttr", args: ["strokeStyle", "#111111"] },
      { method: "setAttr", args: ["lineWidth", 2] },
      { method: "setAttr", args: ["lineCap", "round"] },
      { method: "setAttr", args: ["lineJoin", "round"] },
      { method: "setLineDash", args: [[4, 2]] },
      { method: "stroke", args: [] },
    ]);
  });

  it("does not paint a fill for transparent shapes", () => {
    const { context, calls } = recordingContext();
    const drawable = getShapeDrawable(
      shape("rectangle", { backgroundColor: "transparent" }),
    );

    drawRoughDrawable(context, drawable);

    expect(calls.filter((call) => call.method === "fill")).toHaveLength(0);
    expect(
      calls.filter((call) => call.method === "stroke").length,
    ).toBeGreaterThan(0);
  });

  it("paints solid fills and strokes", () => {
    const { context, calls } = recordingContext();
    const drawable = getShapeDrawable(
      shape("rectangle", {
        backgroundColor: "#ffcc00",
        fillStyle: "solid",
      }),
    );

    drawRoughDrawable(context, drawable);

    expect(calls.filter((call) => call.method === "fill")).toHaveLength(1);
    expect(
      calls.filter((call) => call.method === "stroke").length,
    ).toBeGreaterThan(0);
  });

  it("strokes hachure fills with the fill color", () => {
    const { context, calls } = recordingContext();
    const drawable = getShapeDrawable(
      shape("rectangle", {
        backgroundColor: "#ffcc00",
        fillStyle: "hachure",
      }),
    );

    drawRoughDrawable(context, drawable);

    expect(calls).toContainEqual({
      method: "setAttr",
      args: ["strokeStyle", "#ffcc00"],
    });
    expect(calls.filter((call) => call.method === "fill")).toHaveLength(0);
    expect(
      calls.filter((call) => call.method === "stroke").length,
    ).toBeGreaterThan(1);
  });

  it("applies dashed and dotted stroke patterns", () => {
    for (const [strokeStyle, expected] of [
      ["dashed", APP_DEFAULTS.element.strokeDash.dashed],
      ["dotted", APP_DEFAULTS.element.strokeDash.dotted],
    ] as const) {
      const { context, calls } = recordingContext();
      const drawable = getShapeDrawable(
        shape("rectangle", {
          backgroundColor: "transparent",
          strokeStyle,
        }),
      );

      drawRoughDrawable(context, drawable);

      expect(calls).toContainEqual({
        method: "setLineDash",
        args: [expected],
      });
    }
  });
});
