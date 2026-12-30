import { expect, test } from "@playwright/test";

import {
  drawStroke,
  pageCanvas,
  pageElementCount,
  readPageElements,
  waitForReady,
  waitWhileSaving,
} from "./helpers";

async function dispatchImagePaste(page: import("@playwright/test").Page) {
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("No 2d context");
    }
    context.fillStyle = "#3366cc";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve) => {
      canvas.toBlob((result) => {
        if (result) {
          resolve(result);
        }
      }, "image/png");
    });
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "paste.png", { type: "image/png" }));
    document.body.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

test("pasting an image inserts it on the active page", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  await dispatchImagePaste(page);
  await expect.poll(() => pageElementCount(page, 1)).toBe(1);

  const elements = (await readPageElements(page, 1)) as {
    type: string;
    width?: number;
    height?: number;
  }[];
  const image = elements.find((element) => element.type === "image");
  expect(image).toBeDefined();
  expect(image?.width).toBeGreaterThan(0);
  expect(image?.height).toBeGreaterThan(0);
  await waitWhileSaving(page);
});

test("pasting copied elements still works", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await drawStroke(page, 1);
  await waitWhileSaving(page);
  expect(await pageElementCount(page, 1)).toBe(1);

  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await page.evaluate(() => {
    document.body.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: new DataTransfer(),
        bubbles: true,
        cancelable: true,
      }),
    );
  });

  await expect.poll(() => pageElementCount(page, 1)).toBe(2);
  await waitWhileSaving(page);
});

test("pasting an image inside the text editor is ignored", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await page.getByRole("button", { name: "Text" }).click();
  const canvas = pageCanvas(page, 1);
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("Canvas for page 1 has no bounding box");
  }
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.2);
  const editor = page.locator("textarea");
  await expect(editor).toBeVisible();

  await page.evaluate(async () => {
    const canvasElement = document.createElement("canvas");
    canvasElement.width = 40;
    canvasElement.height = 40;
    const context = canvasElement.getContext("2d");
    context?.fillRect(0, 0, 40, 40);
    const blob = await new Promise<Blob>((resolve) => {
      canvasElement.toBlob((result) => {
        if (result) {
          resolve(result);
        }
      }, "image/png");
    });
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "paste.png", { type: "image/png" }));
    document.querySelector("textarea")?.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: transfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.waitForTimeout(150);

  const elements = (await readPageElements(page, 1)) as { type: string }[];
  expect(elements.some((element) => element.type === "image")).toBe(false);
});
