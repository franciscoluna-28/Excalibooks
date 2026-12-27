import { describe, expect, it } from "vitest";
import { APP_DEFAULTS } from "@/whiteboard/defaults";
import { Camera } from "@/whiteboard/engine/camera";
import type { PageSize } from "@/whiteboard/types";

const PAGE: PageSize = { width: 1200, height: 1800 };
const STAGE = { width: 800, height: 900 };

describe("Camera.fit", () => {
  it("centers the page and scales it down to fit with padding", () => {
    const camera = new Camera(PAGE);
    camera.fit(STAGE);

    const padding = APP_DEFAULTS.canvas.fitPadding;
    const expected = Math.min(
      (STAGE.width - padding * 2) / PAGE.width,
      (STAGE.height - padding * 2) / PAGE.height,
    );
    expect(camera.scale).toBeCloseTo(expected);
    expect(camera.x).toBeCloseTo((STAGE.width - PAGE.width * camera.scale) / 2);
    expect(camera.y).toBeCloseTo(
      (STAGE.height - PAGE.height * camera.scale) / 2,
    );
    expect(camera.fitScale).toBe(camera.scale);
  });

  it("never scales below the minimum fit scale", () => {
    const camera = new Camera(PAGE);
    camera.fit({ width: 10, height: 10 });
    expect(camera.scale).toBeGreaterThanOrEqual(0.02);
  });
});

describe("Camera.zoomBy", () => {
  it("keeps the page point under the pointer fixed", () => {
    const camera = new Camera(PAGE);
    camera.fit(STAGE);
    const pointer = { x: 400, y: 450 };
    const before = camera.screenToPage(pointer);

    camera.zoomBy(pointer, 2, STAGE);

    const after = camera.screenToPage(pointer);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("clamps zoom-out at the fit scale", () => {
    const camera = new Camera(PAGE);
    camera.fit(STAGE);
    camera.zoomBy({ x: 400, y: 450 }, 0.01, STAGE);
    expect(camera.scale).toBe(camera.fitScale);
  });

  it("clamps zoom-in at max zoom", () => {
    const camera = new Camera(PAGE);
    camera.fit(STAGE);
    camera.zoomBy({ x: 400, y: 450 }, 1000, STAGE);
    expect(camera.scale).toBe(APP_DEFAULTS.canvas.maxZoom);
  });
});

describe("Camera.clamp", () => {
  it("centers an axis when the scaled page is smaller than the stage", () => {
    const camera = new Camera(PAGE);
    camera.fit(STAGE);
    camera.x = -500;
    camera.y = -500;
    camera.clamp(STAGE);
    expect(camera.x).toBeCloseTo((STAGE.width - PAGE.width * camera.scale) / 2);
    expect(camera.y).toBeCloseTo(
      (STAGE.height - PAGE.height * camera.scale) / 2,
    );
  });

  it("keeps the page edge inside the stage when it is larger", () => {
    const camera = new Camera(PAGE);
    camera.scale = 1;
    camera.x = 50;
    camera.y = 50;
    camera.clamp(STAGE);
    expect(camera.x).toBe(0);
    expect(camera.y).toBe(0);
    camera.x = -5000;
    camera.clamp(STAGE);
    expect(camera.x).toBe(STAGE.width - PAGE.width);
  });
});

describe("Camera transforms", () => {
  it("round-trips screen and page points", () => {
    const camera = new Camera(PAGE);
    camera.fit(STAGE);
    camera.x = -120;
    camera.y = -340;
    camera.scale = 1.5;

    const page = camera.screenToPage({ x: 321, y: 654 });
    const screen = camera.pageToScreen(page);
    expect(screen.x).toBeCloseTo(321);
    expect(screen.y).toBeCloseTo(654);
  });

  it("reports the zoom as a rounded percentage", () => {
    const camera = new Camera(PAGE);
    camera.scale = 1.234;
    expect(camera.zoomPercent()).toBe(123);
  });
});
