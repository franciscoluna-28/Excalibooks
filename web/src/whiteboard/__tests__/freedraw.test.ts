import { describe, expect, it } from "vitest";
import { createElementBase } from "@/whiteboard/defaults";
import { pointerPressure } from "@/whiteboard/engine";
import {
  appendFreedrawSamples,
  collectFreedrawSamples,
  createDrawElement,
} from "@/whiteboard/engine/draw-session";
import { freedrawOutline } from "@/whiteboard/engine/freedraw-outline";
import type { FreedrawElement, FreedrawPoint } from "@/whiteboard/types";

const PAGE = { width: 1200, height: 1800 };

function freedrawElement(
  overrides: Partial<FreedrawElement> & Pick<FreedrawElement, "points">,
): FreedrawElement {
  return {
    ...createElementBase("freedraw", { strokeWidth: 2.4 }),
    type: "freedraw",
    simulatePressure: false,
    ...overrides,
  };
}

function polygonArea(flat: readonly number[]): number {
  let sum = 0;
  const count = flat.length / 2;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    const x = flat[index * 2];
    const y = flat[index * 2 + 1];
    const nextX = flat[next * 2];
    const nextY = flat[next * 2 + 1];
    sum += x * nextY - nextX * y;
  }
  return Math.abs(sum / 2);
}

function outlineArea(element: FreedrawElement): number {
  return polygonArea(freedrawOutline(element));
}

describe("pointerPressure", () => {
  it("uses real pressure from a pen that reports it", () => {
    const event = { pointerType: "pen", pressure: 0.7 } as PointerEvent;
    expect(pointerPressure(event)).toEqual({ pressure: 0.7, simulate: false });
  });

  it("falls back to simulated pressure for a pen reading zero", () => {
    const event = { pointerType: "pen", pressure: 0 } as PointerEvent;
    expect(pointerPressure(event)).toEqual({ pressure: 0.5, simulate: true });
  });

  it("simulates pressure for a mouse", () => {
    const event = { pointerType: "mouse", pressure: 0.5 } as PointerEvent;
    expect(pointerPressure(event)).toEqual({ pressure: 0.5, simulate: true });
  });
});

describe("freedraw stroke while drawing", () => {
  it("keeps pen pressure mode and values stable when a zero reading arrives mid-stroke", () => {
    const start = { x: 100, y: 200 };
    const { element, raw } = createDrawElement(
      "freedraw",
      start,
      pointerPressure({ pointerType: "pen", pressure: 0.7 } as PointerEvent),
    );
    expect(element.type).toBe("freedraw");
    if (element.type !== "freedraw" || !raw) {
      throw new Error("expected a freedraw draw start");
    }
    expect(element.simulatePressure).toBe(false);

    appendFreedrawSamples(element, raw, [
      { point: { x: 110, y: 200 }, pressure: 0 },
    ]);

    expect(raw.map((point) => point.pressure)).toEqual([0.7, 0.7]);
  });

  it("appends every coalesced pointer sample, not just one per event", () => {
    const start = { x: 100, y: 200 };
    const { element, raw } = createDrawElement(
      "freedraw",
      start,
      pointerPressure({ pointerType: "mouse", pressure: 0.5 } as PointerEvent),
    );
    if (element.type !== "freedraw" || !raw) {
      throw new Error("expected a freedraw draw start");
    }

    const samples = collectFreedrawSamples({
      primary: { x: 110, y: 200 },
      current: { clientX: 110, clientY: 200, pressure: 0.5 },
      coalesced: [
        { clientX: 102, clientY: 200, pressure: 0.5 },
        { clientX: 106, clientY: 200, pressure: 0.5 },
        { clientX: 110, clientY: 200, pressure: 0.5 },
      ],
      origin: { x: 0, y: 0 },
      toPage: (point) => point,
      pageSize: PAGE,
    });
    appendFreedrawSamples(element, raw, samples);

    expect(raw.map((point) => point.x)).toEqual([100, 102, 106, 110]);
  });

  it("clamps samples to the page while drawing", () => {
    const start = { x: 1150, y: 300 };
    const { element, raw } = createDrawElement(
      "freedraw",
      start,
      pointerPressure({ pointerType: "mouse", pressure: 0.5 } as PointerEvent),
    );
    if (element.type !== "freedraw" || !raw) {
      throw new Error("expected a freedraw draw start");
    }

    const samples = collectFreedrawSamples({
      primary: { x: 1300, y: 300 },
      current: { clientX: 1300, clientY: 300, pressure: 0.5 },
      coalesced: [],
      origin: { x: 0, y: 0 },
      toPage: (point) => point,
      pageSize: PAGE,
    });
    appendFreedrawSamples(element, raw, samples);

    const points = raw;
    expect(points[points.length - 1]).toMatchObject({ x: 1200, y: 300 });
    expect(points.every((point) => point.x <= 1200)).toBe(true);
  });
});

describe("freedrawOutline width response", () => {
  it("narrows the stroke at a point whose pen pressure dips", () => {
    const path = (pressure: number): FreedrawPoint[] =>
      [100, 150, 200, 250, 300].map((x) => ({ x, y: 200, pressure }));

    const even = freedrawElement({
      points: path(0.7),
      simulatePressure: false,
    });
    const dip = freedrawElement({
      points: path(0.7).map((point, index) =>
        index === 2 ? { ...point, pressure: 0.5 } : point,
      ),
      simulatePressure: false,
    });

    const evenArea = outlineArea(even);
    const dipArea = outlineArea(dip);
    expect(dipArea).toBeLessThan(evenArea);
  });

  it("changes stroke width with point density under simulated pressure", () => {
    const dense = freedrawElement({
      simulatePressure: true,
      points: Array.from({ length: 101 }, (_, index) => ({
        x: 100 + index * 2,
        y: 200,
        pressure: 0.5,
      })),
    });
    const sparse = freedrawElement({
      simulatePressure: true,
      points: Array.from({ length: 9 }, (_, index) => ({
        x: 100 + index * 25,
        y: 200,
        pressure: 0.5,
      })),
    });

    const denseArea = outlineArea(dense);
    const sparseArea = outlineArea(sparse);
    expect(denseArea).toBeGreaterThan(sparseArea * 1.3);
  });
});
