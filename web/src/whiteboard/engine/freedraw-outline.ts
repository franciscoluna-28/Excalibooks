import { getStroke } from "perfect-freehand";

import type { FreedrawElement, Point } from "../types";

const STROKE_SIZE_FACTOR = 4.25;
const MIN_FREEHAND_OUTLINE_SIZE = 2;
const FREEHAND_THINNING = 0.6;
const FREEHAND_SMOOTHING = 0.5;
const FREEHAND_STREAMLINE = 0.5;

function flatten(points: readonly Point[]): number[] {
  return points.flatMap((point) => [point.x, point.y]);
}

/** Perfect-freehand outline for a freedraw element as a flat `[x, y, …]` path. */
export function freedrawOutline(element: FreedrawElement): number[] {
  if (element.points.length < 2) {
    return flatten(element.points);
  }
  const outline = getStroke(
    element.points.map((point) => [point.x, point.y, point.pressure]),
    {
      size: Math.max(
        MIN_FREEHAND_OUTLINE_SIZE,
        element.strokeWidth * STROKE_SIZE_FACTOR,
      ),
      thinning: FREEHAND_THINNING,
      smoothing: FREEHAND_SMOOTHING,
      streamline: FREEHAND_STREAMLINE,
      simulatePressure: element.simulatePressure,
      last: true,
    },
  );
  return outline.flatMap((point) => [point[0], point[1]]);
}
