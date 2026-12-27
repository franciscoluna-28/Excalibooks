import { APP_DEFAULTS } from "../defaults";
import { clamp } from "../geometry";
import type { PageSize, Point } from "../types";

const { canvas: canvasDefaults } = APP_DEFAULTS;

const MIN_FIT_SCALE = 0.02;

export interface StageSize {
  width: number;
  height: number;
}

/**
 * Pure viewport camera: fit, zoom and screen↔page transforms.
 * Knows nothing about Konva — the engine applies `x/y/scale` to the stage.
 */
export class Camera {
  fitScale = 1;
  scale = 1;
  x = 0;
  y = 0;

  constructor(private readonly pageSize: PageSize) {}

  fit(stage: StageSize): void {
    const scale = Math.max(
      MIN_FIT_SCALE,
      Math.min(
        (stage.width - canvasDefaults.fitPadding * 2) / this.pageSize.width,
        (stage.height - canvasDefaults.fitPadding * 2) / this.pageSize.height,
      ),
    );
    this.fitScale = scale;
    this.scale = scale;
    this.x = (stage.width - this.pageSize.width * scale) / 2;
    this.y = (stage.height - this.pageSize.height * scale) / 2;
  }

  zoomBy(pointer: Point, factor: number, stage: StageSize): void {
    const pagePoint = this.screenToPage(pointer);
    this.scale = clamp(
      this.scale * factor,
      this.fitScale,
      canvasDefaults.maxZoom,
    );
    this.x = pointer.x - pagePoint.x * this.scale;
    this.y = pointer.y - pagePoint.y * this.scale;
    this.clamp(stage);
  }

  clamp(stage: StageSize): void {
    const scaledWidth = this.pageSize.width * this.scale;
    const scaledHeight = this.pageSize.height * this.scale;

    if (scaledWidth <= stage.width) {
      this.x = (stage.width - scaledWidth) / 2;
    } else {
      this.x = clamp(this.x, stage.width - scaledWidth, 0);
    }

    if (scaledHeight <= stage.height) {
      this.y = (stage.height - scaledHeight) / 2;
    } else {
      this.y = clamp(this.y, stage.height - scaledHeight, 0);
    }
  }

  screenToPage(point: Point): Point {
    return {
      x: (point.x - this.x) / this.scale,
      y: (point.y - this.y) / this.scale,
    };
  }

  pageToScreen(point: Point): Point {
    return {
      x: point.x * this.scale + this.x,
      y: point.y * this.scale + this.y,
    };
  }

  zoomPercent(): number {
    return Math.round(this.scale * 100);
  }
}
