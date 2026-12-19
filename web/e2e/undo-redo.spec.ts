import { expect, test } from "@playwright/test";
import {
  drawStroke,
  pageElementCount,
  waitForElementCount,
  waitForReady,
  waitUntilSaved,
} from "./helpers";

test("undo removes a stroke and redo restores it", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  await drawStroke(page, 1);
  await waitUntilSaved(page);
  await waitForElementCount(page, 1, 1);

  await page.getByRole("button", { name: "Undo" }).click();
  await waitUntilSaved(page);
  await waitForElementCount(page, 1, 0);

  await page.getByRole("button", { name: "Redo" }).click();
  await waitUntilSaved(page);
  await waitForElementCount(page, 1, 1);
});

test("keyboard undo and redo (Ctrl+Z / Ctrl+Shift+Z)", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  await drawStroke(page, 1);
  await waitUntilSaved(page);
  await waitForElementCount(page, 1, 1);

  await page.keyboard.press("Control+z");
  await waitUntilSaved(page);
  await waitForElementCount(page, 1, 0);

  await page.keyboard.press("Control+Shift+z");
  await waitUntilSaved(page);
  await waitForElementCount(page, 1, 1);
  expect(await pageElementCount(page, 1)).toBe(1);
});
