import type {
  ElementBase,
  ElementType,
  FreedrawPoint,
  LinearElement,
  PageSize,
  Point,
  Rect,
  SceneElement,
  ShapeElement,
} from "./types";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function degToRad(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function radToDeg(radians: number): number {
  return (radians * 180) / Math.PI;
}

export function rotatePoint(point: Point, center: Point, angle: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

export function getElementCenter(element: ElementBase): Point {
  return {
    x: element.x + element.width / 2,
    y: element.y + element.height / 2,
  };
}

export function getElementAABB(element: ElementBase): Rect {
  if (!element.angle) {
    return {
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
    };
  }

  const center = getElementCenter(element);
  const corners = [
    { x: element.x, y: element.y },
    { x: element.x + element.width, y: element.y },
    { x: element.x + element.width, y: element.y + element.height },
    { x: element.x, y: element.y + element.height },
  ].map((point) => rotatePoint(point, center, element.angle));

  const minX = Math.min(...corners.map((point) => point.x));
  const minY = Math.min(...corners.map((point) => point.y));
  const maxX = Math.max(...corners.map((point) => point.x));
  const maxY = Math.max(...corners.map((point) => point.y));

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function getElementsAABB(
  elements: readonly SceneElement[],
): Rect | null {
  if (elements.length === 0) {
    return null;
  }
  const boxes = elements.map(getElementAABB);
  const minX = Math.min(...boxes.map((box) => box.x));
  const minY = Math.min(...boxes.map((box) => box.y));
  const maxX = Math.max(...boxes.map((box) => box.x + box.width));
  const maxY = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export function rectify(x1: number, y1: number, x2: number, y2: number): Rect {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function getLocalPoint(element: ElementBase, point: Point): Point {
  const center = getElementCenter(element);
  const rotated = element.angle
    ? rotatePoint(point, center, -element.angle)
    : point;
  return { x: rotated.x - element.x, y: rotated.y - element.y };
}

function pointInRect(point: Point, width: number, height: number, pad = 0) {
  return (
    point.x >= -pad &&
    point.y >= -pad &&
    point.x <= width + pad &&
    point.y <= height + pad
  );
}

function pointInDiamond(point: Point, width: number, height: number, pad = 0) {
  const cx = width / 2;
  const cy = height / 2;
  return (
    Math.abs(point.x - cx) / (cx + pad) + Math.abs(point.y - cy) / (cy + pad) <=
    1
  );
}

function pointInEllipse(point: Point, width: number, height: number, pad = 0) {
  const rx = width / 2 + pad;
  const ry = height / 2 + pad;
  if (rx <= 0 || ry <= 0) {
    return false;
  }
  const dx = point.x - width / 2;
  const dy = point.y - height / 2;
  return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1;
}

export function distanceToSegment(
  point: Point,
  start: Point,
  end: Point,
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }
  const t = clamp(
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared,
    0,
    1,
  );
  const px = start.x + t * dx;
  const py = start.y + t * dy;
  return Math.hypot(point.x - px, point.y - py);
}

export function pointNearPolyline(
  point: Point,
  points: readonly Point[],
  tolerance: number,
): boolean {
  if (points.length === 0) {
    return false;
  }
  if (points.length === 1) {
    return (
      Math.hypot(point.x - points[0].x, point.y - points[0].y) <= tolerance
    );
  }
  for (let index = 1; index < points.length; index += 1) {
    if (
      distanceToSegment(point, points[index - 1], points[index]) <= tolerance
    ) {
      return true;
    }
  }
  return false;
}

export function hitElement(
  element: SceneElement,
  point: Point,
  tolerance = 6,
): boolean {
  const local = getLocalPoint(element, point);
  const pad = tolerance / 2;

  switch (element.type) {
    case "rectangle":
      return pointInRect(local, element.width, element.height, pad);
    case "diamond":
      return pointInDiamond(local, element.width, element.height, pad);
    case "ellipse":
      return pointInEllipse(local, element.width, element.height, pad);
    case "text":
    case "image":
      return pointInRect(local, element.width, element.height, pad);
    case "line":
    case "arrow":
      return pointNearPolyline(
        local,
        element.points,
        Math.max(tolerance, element.strokeWidth * 2 + 3),
      );
    case "freedraw":
      return pointNearPolyline(
        local,
        element.points,
        Math.max(tolerance, element.strokeWidth * 2 + 3),
      );
    default:
      return false;
  }
}

export interface PointBounds extends Rect {
  points: Point[];
}

export const MIN_ELEMENT_DIMENSION = 1;

export function boundsFromPoints(
  points: readonly Point[],
  minimumSize = MIN_ELEMENT_DIMENSION,
): PointBounds {
  if (points.length === 0) {
    return { x: 0, y: 0, width: minimumSize, height: minimumSize, points: [] };
  }
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(minimumSize, Math.max(...xs) - minX);
  const height = Math.max(minimumSize, Math.max(...ys) - minY);
  return {
    x: minX,
    y: minY,
    width,
    height,
    points: points.map((point) => ({ x: point.x - minX, y: point.y - minY })),
  };
}

export function clampPointToPage(point: Point, pageSize: PageSize): Point {
  return {
    x: clamp(point.x, 0, pageSize.width),
    y: clamp(point.y, 0, pageSize.height),
  };
}

export function clampElementToPage(
  element: ElementBase,
  pageSize: PageSize,
): void {
  const box = getElementAABB(element);
  let dx = 0;
  let dy = 0;

  if (box.width <= pageSize.width) {
    if (box.x < 0) {
      dx = -box.x;
    } else if (box.x + box.width > pageSize.width) {
      dx = pageSize.width - (box.x + box.width);
    }
  } else {
    dx = pageSize.width / 2 - (box.x + box.width / 2);
  }

  if (box.height <= pageSize.height) {
    if (box.y < 0) {
      dy = -box.y;
    } else if (box.y + box.height > pageSize.height) {
      dy = pageSize.height - (box.y + box.height);
    }
  } else {
    dy = pageSize.height / 2 - (box.y + box.height / 2);
  }

  element.x += dx;
  element.y += dy;
}

export function clampElementsToPage(
  elements: SceneElement[],
  pageSize: PageSize,
): void {
  const box = getElementsAABB(elements);
  if (!box) {
    return;
  }

  let dx = 0;
  let dy = 0;

  if (box.width <= pageSize.width) {
    if (box.x < 0) {
      dx = -box.x;
    } else if (box.x + box.width > pageSize.width) {
      dx = pageSize.width - (box.x + box.width);
    }
  } else {
    dx = pageSize.width / 2 - (box.x + box.width / 2);
  }

  if (box.height <= pageSize.height) {
    if (box.y < 0) {
      dy = -box.y;
    } else if (box.y + box.height > pageSize.height) {
      dy = pageSize.height - (box.y + box.height);
    }
  } else {
    dy = pageSize.height / 2 - (box.y + box.height / 2);
  }

  if (dx === 0 && dy === 0) {
    return;
  }

  for (const element of elements) {
    element.x += dx;
    element.y += dy;
  }
}

export function isLinearElement(
  element: SceneElement,
): element is LinearElement {
  return element.type === "line" || element.type === "arrow";
}

export function isShapeElement(element: SceneElement): element is ShapeElement {
  return (
    element.type === "rectangle" ||
    element.type === "diamond" ||
    element.type === "ellipse"
  );
}

export function isFreedrawPoints(
  points: Point[] | FreedrawPoint[],
): points is FreedrawPoint[] {
  return points.length > 0 && "pressure" in points[0];
}

export function matchesTool(elementType: ElementType, tool: string): boolean {
  return elementType === tool;
}
