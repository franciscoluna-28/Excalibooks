import { expect, test } from "@playwright/test";

import {
  pageCanvas,
  readPageElements,
  waitForReady,
  waitWhileSaving,
} from "./helpers";

type StoredText = {
  type: string;
  text?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
};

function pageGeometry(box: {
  x: number;
  y: number;
  width: number;
  height: number;
}) {
  const scale = Math.min((box.width - 48) / 1200, (box.height - 48) / 1800);
  return {
    scale,
    originX: box.x + (box.width - 1200 * scale) / 2,
    originY: box.y + (box.height - 1800 * scale) / 2,
  };
}

test("long text stays visible while editing and wraps on the page", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);
  await page.getByRole("button", { name: "Text" }).click();

  const canvas = pageCanvas(page, 1);
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("Canvas for page 1 has no bounding box");
  }
  await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.15);

  const editor = page.locator("textarea");
  const sample =
    "A longer sample sentence for checking text wrapping and the live editing preview. ".repeat(
      6,
    );
  await page.keyboard.type(sample);
  await expect(editor).toHaveValue(sample);
  await expect
    .poll(() =>
      editor.evaluate((element) => getComputedStyle(element).whiteSpace),
    )
    .toBe("pre-wrap");

  const editorSize = await editor.evaluate((element) => {
    const textarea = element as HTMLTextAreaElement;
    const style = getComputedStyle(textarea);
    return {
      width: textarea.clientWidth,
      height: textarea.clientHeight,
      scrollHeight: textarea.scrollHeight,
      lineHeight: Number.parseFloat(style.lineHeight),
      fontSize: Number.parseFloat(style.fontSize),
    };
  });
  expect(editorSize.fontSize).toBe(20);
  expect(editorSize.height).toBeGreaterThan(editorSize.lineHeight * 2);
  expect(editorSize.scrollHeight).toBeLessThanOrEqual(editorSize.height + 2);

  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
  await expect(editor).toHaveCount(0);
  await waitWhileSaving(page);

  const elements = (await readPageElements(page, 1)) as StoredText[];
  const textElement = elements.find((element) => element.type === "text");
  expect(textElement?.text).toBe(sample);
  expect(textElement?.width).toBeLessThanOrEqual(800);
  expect(textElement?.height).toBeGreaterThan(25);
  expect(textElement?.width).toBeCloseTo(editorSize.width, 0);
  expect(textElement?.height).toBeCloseTo(editorSize.height - 2, 0);
});

test("resizes text by dragging a corner handle", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await page.getByRole("button", { name: "Text" }).click();

  const canvas = pageCanvas(page, 1);
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("Canvas for page 1 has no bounding box");
  }
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.keyboard.type("Resize me");
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
  await waitWhileSaving(page);

  await page.getByRole("button", { name: "Select" }).click();
  const before = (await readPageElements(page, 1)) as StoredText[];
  const original = before.find((element) => element.type === "text");
  if (!original) {
    throw new Error("No text element found in page");
  }

  const { scale, originX, originY } = pageGeometry(box);
  const corner = {
    x: originX + (original.x + original.width) * scale + 4,
    y: originY + (original.y + original.height) * scale + 4,
  };
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 45, corner.y + 35, { steps: 8 });
  await page.mouse.up();
  await waitWhileSaving(page);

  const enlarged = ((await readPageElements(page, 1)) as StoredText[]).find(
    (element) => element.type === "text",
  );
  if (!enlarged) {
    throw new Error("No text element found after enlarging");
  }
  expect(enlarged.fontSize).toBeGreaterThan(original.fontSize);
  expect(enlarged.width).toBeGreaterThan(original.width);
  expect(enlarged.height).toBeGreaterThan(original.height);

  const shrinkCorner = {
    x: originX + (enlarged.x + enlarged.width) * scale + 4,
    y: originY + (enlarged.y + enlarged.height) * scale + 4,
  };
  const target = {
    x: originX + (enlarged.x + enlarged.width * 0.55) * scale,
    y: originY + (enlarged.y + enlarged.height * 0.55) * scale,
  };
  await page.mouse.move(shrinkCorner.x, shrinkCorner.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 8 });
  await page.mouse.up();
  await waitWhileSaving(page);

  const reduced = ((await readPageElements(page, 1)) as StoredText[]).find(
    (element) => element.type === "text",
  );
  if (!reduced) {
    throw new Error("No text element found after reducing");
  }
  expect(reduced.fontSize).toBeLessThan(enlarged.fontSize);
  expect(reduced.width).toBeLessThan(enlarged.width);
});
