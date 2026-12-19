import type Konva from "konva";
import { describe, expect, it, vi } from "vitest";
import { createElementBase } from "@/whiteboard/defaults";
import { pointerPressure, WhiteboardEngine } from "@/whiteboard/engine";
import type {
  FreedrawElement,
  FreedrawPoint,
  Point,
  SceneElement,
} from "@/whiteboard/types";

type FreedrawInternals = {
  startDraw(start: Point, event: Konva.KonvaEventObject<PointerEvent>): void;
  updateDraw(event: Konva.KonvaEventObject<PointerEvent>): void;
  freedrawOutline(element: FreedrawElement): number[];
  freedrawSamples(
    event: Konva.KonvaEventObject<PointerEvent>,
  ): { point: Point; pressure: number }[];
  screenToPage(point: Point): Point;
  pagePoint(): Point | null;
  renderFreedrawNode(element: FreedrawElement): void;
};

const internals = WhiteboardEngine.prototype as unknown as FreedrawInternals;

type FakeNode = {
  points: ReturnType<typeof vi.fn>;
  closed: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
  fillEnabled: ReturnType<typeof vi.fn>;
  strokeEnabled: ReturnType<typeof vi.fn>;
  strokeWidth: ReturnType<typeof vi.fn>;
  position: ReturnType<typeof vi.fn>;
  offset: ReturnType<typeof vi.fn>;
};

function fakeNode(): FakeNode {
  return {
    points: vi.fn(),
    closed: vi.fn(),
    fill: vi.fn(),
    fillEnabled: vi.fn(),
    strokeEnabled: vi.fn(),
    strokeWidth: vi.fn(),
    position: vi.fn(),
    offset: vi.fn(),
  };
}

function makeDrawContext() {
  const node = fakeNode();
  const ctx = {
    selection: new Set<string>(),
    updateTransformer: vi.fn(),
    tool: "freedraw",
    elements: [] as SceneElement[],
    drawState: null as {
      kind: string;
      elementId: string;
      start: Point;
      last: Point;
      raw?: FreedrawPoint[];
    } | null,
    nodes: new Map<string, FakeNode>(),
    layer: { batchDraw: vi.fn() },
    pointer: { x: 100, y: 100 },
    stage: {
      getPointerPosition: () => ctx.pointer,
      content: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    },
    pageSize: { width: 1200, height: 1800 },
    cameraScale: 1,
    cameraX: 0,
    cameraY: 0,
    createNode(element: SceneElement) {
      ctx.nodes.set(element.id, node);
    },
    findElement(id: string) {
      return ctx.elements.find((element) => element.id === id);
    },
    pagePoint: internals.pagePoint,
    screenToPage: internals.screenToPage,
    renderFreedrawNode: internals.renderFreedrawNode,
    freedrawOutline: internals.freedrawOutline,
    freedrawSamples: internals.freedrawSamples,
  };
  return ctx;
}

type DrawContext = ReturnType<typeof makeDrawContext>;

function pointerEvent(options?: {
  pointerType?: string;
  pressure?: number;
  clientX?: number;
  clientY?: number;
  coalesced?: PointerEvent[];
}): Konva.KonvaEventObject<PointerEvent> {
  const evt = {
    pointerType: options?.pointerType ?? "mouse",
    pressure: options?.pressure ?? 0.5,
    clientX: options?.clientX ?? 100,
    clientY: options?.clientY ?? 100,
    ...(options?.coalesced
      ? { getCoalescedEvents: () => options.coalesced as PointerEvent[] }
      : {}),
  } as unknown as PointerEvent;
  return { evt } as Konva.KonvaEventObject<PointerEvent>;
}

function rawPoints(ctx: DrawContext): FreedrawPoint[] {
  return ctx.drawState?.raw ?? [];
}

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
  return polygonArea(internals.freedrawOutline.call(null, element));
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
    const ctx = makeDrawContext();
    internals.startDraw.call(
      ctx,
      { x: 100, y: 200 },
      pointerEvent({
        pointerType: "pen",
        pressure: 0.7,
        clientX: 100,
        clientY: 200,
      }),
    );
    ctx.pointer = { x: 110, y: 200 };
    internals.updateDraw.call(
      ctx,
      pointerEvent({
        pointerType: "pen",
        pressure: 0,
        clientX: 110,
        clientY: 200,
      }),
    );

    const element = ctx.elements[0] as FreedrawElement;
    expect(element.simulatePressure).toBe(false);
    expect(rawPoints(ctx).map((point) => point.pressure)).toEqual([0.7, 0.7]);
  });

  it("appends every coalesced pointer sample, not just one per event", () => {
    const ctx = makeDrawContext();
    internals.startDraw.call(
      ctx,
      { x: 100, y: 200 },
      pointerEvent({ clientX: 100, clientY: 200 }),
    );
    ctx.pointer = { x: 110, y: 200 };

    const coalesced = [
      { pointerType: "mouse", pressure: 0.5, clientX: 102, clientY: 200 },
      { pointerType: "mouse", pressure: 0.5, clientX: 106, clientY: 200 },
      { pointerType: "mouse", pressure: 0.5, clientX: 110, clientY: 200 },
    ] as unknown as PointerEvent[];
    internals.updateDraw.call(
      ctx,
      pointerEvent({ clientX: 110, clientY: 200, coalesced }),
    );

    expect(rawPoints(ctx).map((point) => point.x)).toEqual([
      100, 102, 106, 110,
    ]);
  });

  it("clamps samples to the page while drawing", () => {
    const ctx = makeDrawContext();
    internals.startDraw.call(
      ctx,
      { x: 1150, y: 300 },
      pointerEvent({ clientX: 1150, clientY: 300 }),
    );
    ctx.pointer = { x: 1300, y: 300 };
    internals.updateDraw.call(
      ctx,
      pointerEvent({ clientX: 1300, clientY: 300 }),
    );

    const points = rawPoints(ctx);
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
