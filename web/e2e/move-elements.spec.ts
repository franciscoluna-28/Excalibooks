import { expect, test } from "@playwright/test";

import {
  pageCanvas,
  readPageElements,
  waitForReady,
  waitWhileSaving,
} from "./helpers";

type StoredElement = {
  type: string;
  text?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize?: number;
};

function findElement(elements: StoredElement[], type: string): StoredElement {
  const element = elements.find((candidate) => candidate.type === type);
  if (!element) {
    throw new Error(`No ${type} element found in page`);
  }
  return element;
}

function pageCenterOnScreen(
  box: { x: number; y: number; width: number; height: number },
  element: StoredElement,
) {
  const scale = Math.min((box.width - 48) / 1200, (box.height - 48) / 1800);
  return {
    x:
      box.x +
      (box.width - 1200 * scale) / 2 +
      (element.x + element.width / 2) * scale,
    y:
      box.y +
      (box.height - 1800 * scale) / 2 +
      (element.y + element.height / 2) * scale,
  };
}

test("moves a selected shape by dragging its center", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  const canvas = pageCanvas(page, 1);
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("Canvas for page 1 has no bounding box");
  }

  await page.getByRole("button", { name: "Rectangle" }).click();
  const start = { x: box.x + box.width * 0.3, y: box.y + box.height * 0.25 };
  const end = { x: box.x + box.width * 0.55, y: box.y + box.height * 0.45 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  await waitWhileSaving(page);

  const before = (await readPageElements(page, 1)) as StoredElement[];
  const rectangle = findElement(before, "rectangle");

  await page.getByRole("button", { name: "Select" }).click();
  const center = pageCenterOnScreen(box, rectangle);
  await page.mouse.move(center.x, center.y);
  await expect
    .poll(() => canvas.evaluate((element) => getComputedStyle(element).cursor))
    .toBe("move");
  await page.mouse.down();
  await page.mouse.move(center.x + 60, center.y + 40, { steps: 8 });
  await page.mouse.up();
  await waitWhileSaving(page);

  const after = (await readPageElements(page, 1)) as StoredElement[];
  const movedRectangle = findElement(after, "rectangle");
  expect(movedRectangle.x).toBeGreaterThan(rectangle.x);
  expect(movedRectangle.y).toBeGreaterThan(rectangle.y);
  expect(movedRectangle.width).toBeCloseTo(rectangle.width);
  expect(movedRectangle.height).toBeCloseTo(rectangle.height);
});

test("moves text by dragging its center", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  const canvas = pageCanvas(page, 1);
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("Canvas for page 1 has no bounding box");
  }

  await page.getByRole("button", { name: "Text" }).click();
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.keyboard.type("Move this text");
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
  await waitWhileSaving(page);

  const before = (await readPageElements(page, 1)) as StoredElement[];
  const text = findElement(before, "text");
  expect(text.text).toBe("Move this text");

  await page.getByRole("button", { name: "Select" }).click();
  const center = pageCenterOnScreen(box, text);
  await page.mouse.move(center.x, center.y);
  await expect
    .poll(() => canvas.evaluate((element) => getComputedStyle(element).cursor))
    .toBe("move");
  await page.mouse.down();
  await page.mouse.move(center.x + 50, center.y + 35, { steps: 8 });
  await page.mouse.up();
  await waitWhileSaving(page);

  const after = (await readPageElements(page, 1)) as StoredElement[];
  const movedText = findElement(after, "text");
  expect(movedText.x).toBeGreaterThan(text.x);
  expect(movedText.y).toBeGreaterThan(text.y);
  expect(movedText.fontSize).toBeCloseTo(text.fontSize ?? 0);
});
