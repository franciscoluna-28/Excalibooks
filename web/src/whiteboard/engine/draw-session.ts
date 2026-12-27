import { APP_DEFAULTS, createElementBase } from "../defaults";
import {
  boundsFromPoints,
  clampPointToPage,
  MIN_ELEMENT_DIMENSION,
  rectify,
} from "../geometry";
import type {
  FreedrawElement,
  FreedrawPoint,
  LinearElement,
  PageSize,
  Point,
  SceneElement,
  ShapeElement,
  Tool,
} from "../types";

const { element: elementDefaults } = APP_DEFAULTS;

const FREEDRAW_STROKE_WIDTH = 2.4;
const DEFAULT_RECT_RADIUS = 12;
const DEFAULT_PRESSURE = 0.5;
const NO_CONTACT_PRESSURE = 0;
const MIN_FREEDRAW_SAMPLES = 2;

export type DrawKind = "shape" | "linear" | "free";

export interface DrawState {
  kind: DrawKind;
  elementId: string;
  start: Point;
  last: Point;
  raw?: FreedrawPoint[];
}

export type DrawTool = Extract<
  Tool,
  "rectangle" | "diamond" | "ellipse" | "line" | "arrow" | "freedraw"
>;

export interface DrawSample {
  point: Point;
  pressure: number;
}

export interface PointerSample {
  clientX: number;
  clientY: number;
  pressure: number;
}

export function pointerPressure(
  event: Pick<PointerEvent, "pointerType" | "pressure">,
): {
  pressure: number;
  simulate: boolean;
} {
  const pointerType = event.pointerType;
  const pressure = event.pressure;
  if (pointerType === "pen" && pressure > NO_CONTACT_PRESSURE) {
    return { pressure, simulate: false };
  }
  return { pressure: DEFAULT_PRESSURE, simulate: true };
}

/**
 * Creates the element a draw session starts with, plus the initial
 * `DrawState` payload (kind and, for freedraw, the first raw sample).
 */
export function createDrawElement(
  tool: DrawTool,
  start: Point,
  pressure: { pressure: number; simulate: boolean },
): {
  element: ShapeElement | LinearElement | FreedrawElement;
  kind: DrawKind;
  raw?: FreedrawPoint[];
} {
  if (tool === "freedraw") {
    const element: FreedrawElement = {
      ...createElementBase("freedraw", {
        x: start.x,
        y: start.y,
        width: MIN_ELEMENT_DIMENSION,
        height: MIN_ELEMENT_DIMENSION,
        strokeWidth: FREEDRAW_STROKE_WIDTH,
      }),
      type: "freedraw",
      points: [{ x: 0, y: 0, pressure: pressure.pressure }],
      simulatePressure: pressure.simulate,
    };
    return {
      element,
      kind: "free",
      raw: [{ x: start.x, y: start.y, pressure: pressure.pressure }],
    };
  }

  if (tool === "line" || tool === "arrow") {
    const element: LinearElement = {
      ...createElementBase(tool, {
        x: start.x,
        y: start.y,
        width: MIN_ELEMENT_DIMENSION,
        height: MIN_ELEMENT_DIMENSION,
        strokeWidth: elementDefaults.strokeWidth,
      }),
      type: tool,
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ],
      startArrowhead: null,
      endArrowhead: tool === "arrow" ? "arrow" : null,
    };
    return { element, kind: "linear" };
  }

  const element: ShapeElement = {
    ...createElementBase(tool, {
      x: start.x,
      y: start.y,
      width: MIN_ELEMENT_DIMENSION,
      height: MIN_ELEMENT_DIMENSION,
      strokeWidth: elementDefaults.strokeWidth,
    }),
    type: tool,
    radius: DEFAULT_RECT_RADIUS,
  };
  return { element, kind: "shape" };
}

/**
 * Collects the page-space samples for one freedraw move: every coalesced
 * pointer sample (except one duplicating the event position) plus the event
 * itself, each clamped onto the page.
 */
export function collectFreedrawSamples(args: {
  /** Page point of the current event (unclamped). */
  primary: Point;
  current: PointerSample;
  coalesced: readonly PointerSample[];
  /** Stage-content rect origin in screen space. */
  origin: Point;
  toPage: (screen: Point) => Point;
  pageSize: PageSize;
}): DrawSample[] {
  const { primary, current, coalesced, origin, toPage, pageSize } = args;
  const samples = coalesced
    .filter(
      (sample) =>
        sample.clientX !== current.clientX ||
        sample.clientY !== current.clientY,
    )
    .map((sample) => ({
      point: clampPointToPage(
        toPage({ x: sample.clientX - origin.x, y: sample.clientY - origin.y }),
        pageSize,
      ),
      pressure: sample.pressure,
    }));
  samples.push({
    point: clampPointToPage(primary, pageSize),
    pressure: current.pressure,
  });
  return samples;
}

/**
 * Appends samples to a freedraw stroke: pen pressure carries forward when a
 * reading dips to zero, simulated pressure always uses the default, and the
 * element geometry is re-derived from the raw points.
 */
export function appendFreedrawSamples(
  element: FreedrawElement,
  raw: FreedrawPoint[],
  samples: readonly DrawSample[],
): void {
  let previous =
    raw.length > 0 ? raw[raw.length - 1].pressure : DEFAULT_PRESSURE;
  for (const sample of samples) {
    const pressure = element.simulatePressure
      ? DEFAULT_PRESSURE
      : sample.pressure > NO_CONTACT_PRESSURE
        ? sample.pressure
        : previous;
    raw.push({ x: sample.point.x, y: sample.point.y, pressure });
    previous = pressure;
  }
  const bounds = boundsFromPoints(raw, MIN_ELEMENT_DIMENSION);
  element.x = bounds.x;
  element.y = bounds.y;
  element.width = bounds.width;
  element.height = bounds.height;
  element.points = bounds.points.map((point, index) => ({
    ...point,
    pressure: raw[index]?.pressure ?? DEFAULT_PRESSURE,
  }));
}

export function updateLinearBounds(
  element: LinearElement,
  start: Point,
  end: Point,
): void {
  const bounds = boundsFromPoints([start, end], MIN_ELEMENT_DIMENSION);
  element.x = bounds.x;
  element.y = bounds.y;
  element.width = bounds.width;
  element.height = bounds.height;
  element.points = bounds.points;
}

export function updateShapeBounds(
  element: ShapeElement,
  start: Point,
  end: Point,
): void {
  const rect = rectify(start.x, start.y, end.x, end.y);
  element.x = rect.x;
  element.y = rect.y;
  element.width = Math.max(MIN_ELEMENT_DIMENSION, rect.width);
  element.height = Math.max(MIN_ELEMENT_DIMENSION, rect.height);
}

function distance(start: Point, end: Point): number {
  return Math.hypot(end.x - start.x, end.y - start.y);
}

/**
 * Whether a finished draw is large enough to keep: freedraw needs at least
 * two raw samples, a line/arrow at least `minSize` of drag distance, and a
 * shape at least `minSize` in one dimension.
 */
export function isDrawComplete(
  state: DrawState,
  element: SceneElement,
): boolean {
  switch (state.kind) {
    case "free":
      return (state.raw?.length ?? 0) >= MIN_FREEDRAW_SAMPLES;
    case "linear":
      return distance(state.start, state.last) >= elementDefaults.minSize;
    case "shape":
      if (
        element.type === "rectangle" ||
        element.type === "diamond" ||
        element.type === "ellipse"
      ) {
        return (
          element.width >= elementDefaults.minSize ||
          element.height >= elementDefaults.minSize
        );
      }
      return false;
  }
}
