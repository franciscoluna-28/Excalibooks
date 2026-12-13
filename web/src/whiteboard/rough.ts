import rough from "roughjs";
import type { Drawable, OpSet, Options } from "roughjs/bin/core";

import { APP_DEFAULTS } from "./defaults";
import type {
  ElementBase,
  LinearElement,
  ShapeElement,
  StrokeStyle,
} from "./types";

export interface RoughContext {
  beginPath: () => void;
  moveTo: (x: number, y: number) => void;
  lineTo: (x: number, y: number) => void;
  bezierCurveTo: (
    cp1x: number,
    cp1y: number,
    cp2x: number,
    cp2y: number,
    x: number,
    y: number,
  ) => void;
  closePath: () => void;
  fill: () => void;
  stroke: () => void;
  setAttr: (attr: string, value: unknown) => void;
  setLineDash?: (segments: number[]) => void;
}

const generator = rough.generator();
const drawableCache = new Map<string, Drawable | Drawable[]>();

function dashFor(style: StrokeStyle): number[] | undefined {
  if (style === "dashed") {
    return [...APP_DEFAULTS.element.strokeDash.dashed];
  }
  if (style === "dotted") {
    return [...APP_DEFAULTS.element.strokeDash.dotted];
  }
  return undefined;
}

function roughOptions(element: ElementBase): Options {
  const hasFill =
    element.backgroundColor !== "transparent" &&
    element.backgroundColor !== "none";

  return {
    stroke: element.strokeColor,
    strokeWidth: element.strokeWidth,
    roughness: element.roughness,
    seed: element.seed,
    fill: hasFill ? element.backgroundColor : undefined,
    fillStyle: element.fillStyle,
    strokeLineDash: dashFor(element.strokeStyle),
    preserveVertices: false,
  };
}

function shapeKey(element: ShapeElement): string {
  return [
    "shape",
    element.type,
    element.width,
    element.height,
    element.radius,
    element.strokeColor,
    element.backgroundColor,
    element.fillStyle,
    element.strokeWidth,
    element.strokeStyle,
    element.roughness,
    element.seed,
  ].join(":");
}

function linearKey(element: LinearElement): string {
  return [
    "linear",
    element.type,
    element.strokeColor,
    element.strokeWidth,
    element.strokeStyle,
    element.roughness,
    element.seed,
    element.endArrowhead,
    element.points.map((point) => `${point.x},${point.y}`).join(" "),
  ].join(":");
}

function roundedRectPath(
  width: number,
  height: number,
  radius: number,
): string {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  return [
    `M ${r} 0`,
    `H ${width - r}`,
    `Q ${width} 0 ${width} ${r}`,
    `V ${height - r}`,
    `Q ${width} ${height} ${width - r} ${height}`,
    `H ${r}`,
    `Q 0 ${height} 0 ${height - r}`,
    `V ${r}`,
    `Q 0 0 ${r} 0`,
    "Z",
  ].join(" ");
}

function arrowHeadDrawables(element: LinearElement): Drawable[] {
  if (!element.endArrowhead || element.points.length < 2) {
    return [];
  }

  const points = element.points;
  const end = points[points.length - 1];
  const previous = points[points.length - 2];
  const angle = Math.atan2(end.y - previous.y, end.x - previous.x);
  const size = Math.max(10, element.strokeWidth * 5);
  const spread = Math.PI / 7;
  const left = {
    x: end.x - size * Math.cos(angle - spread),
    y: end.y - size * Math.sin(angle - spread),
  };
  const right = {
    x: end.x - size * Math.cos(angle + spread),
    y: end.y - size * Math.sin(angle + spread),
  };

  return [
    generator.line(end.x, end.y, left.x, left.y, roughOptions(element)),
    generator.line(end.x, end.y, right.x, right.y, roughOptions(element)),
  ];
}

export function getShapeDrawable(element: ShapeElement): Drawable {
  const key = shapeKey(element);
  const cached = drawableCache.get(key);
  if (cached && !Array.isArray(cached)) {
    return cached;
  }

  const options = roughOptions(element);
  let drawable: Drawable;

  if (element.type === "rectangle") {
    drawable = generator.path(
      roundedRectPath(element.width, element.height, element.radius),
      options,
    );
  } else if (element.type === "diamond") {
    drawable = generator.polygon(
      [
        [element.width / 2, 0],
        [element.width, element.height / 2],
        [element.width / 2, element.height],
        [0, element.height / 2],
      ],
      options,
    );
  } else {
    drawable = generator.ellipse(0, 0, element.width, element.height, options);
  }

  drawableCache.set(key, drawable);
  trimCache();
  return drawable;
}

export function getLinearDrawables(element: LinearElement): Drawable[] {
  const key = linearKey(element);
  const cached = drawableCache.get(key);
  if (Array.isArray(cached)) {
    return cached;
  }

  const drawables = [
    generator.linearPath(
      element.points.map((point) => [point.x, point.y] as [number, number]),
      roughOptions(element),
    ),
    ...arrowHeadDrawables(element),
  ];
  drawableCache.set(key, drawables);
  trimCache();
  return drawables;
}

function trimCache() {
  if (drawableCache.size > 800) {
    drawableCache.clear();
  }
}

function drawOps(ctx: RoughContext, set: OpSet, close: boolean): void {
  ctx.beginPath();
  for (const op of set.ops) {
    if (op.op === "move") {
      ctx.moveTo(op.data[0], op.data[1]);
    } else if (op.op === "lineTo") {
      ctx.lineTo(op.data[0], op.data[1]);
    } else {
      ctx.bezierCurveTo(
        op.data[0],
        op.data[1],
        op.data[2],
        op.data[3],
        op.data[4],
        op.data[5],
      );
    }
  }
  if (close) {
    ctx.closePath();
  }
}

export function drawRoughDrawable(ctx: RoughContext, drawable: Drawable): void {
  for (const set of drawable.sets) {
    drawOps(ctx, set, set.type === "fillPath");

    if (set.type === "fillPath") {
      if (!drawable.options.fill) {
        continue;
      }
      ctx.setAttr("fillStyle", drawable.options.fill);
      ctx.fill();
      continue;
    }

    ctx.setLineDash?.([]);

    if (set.type === "fillSketch") {
      if (!drawable.options.fill) {
        continue;
      }
      ctx.setAttr("strokeStyle", drawable.options.fill);
      ctx.setAttr("lineWidth", drawable.options.fillWeight);
      ctx.setAttr("lineCap", "round");
      ctx.setAttr("lineJoin", "round");
      ctx.stroke();
      continue;
    }

    ctx.setAttr("strokeStyle", drawable.options.stroke);
    ctx.setAttr("lineWidth", drawable.options.strokeWidth);
    ctx.setAttr("lineCap", "round");
    ctx.setAttr("lineJoin", "round");
    if (drawable.options.strokeLineDash && ctx.setLineDash) {
      ctx.setLineDash(drawable.options.strokeLineDash);
    }
    ctx.stroke();
  }
}
