import { expect, test } from "@playwright/test";
import {
  drawStroke,
  pageElementCount,
  waitForElementCount,
  waitForReady,
  waitUntilSaved,
} from "./helpers";

test("pencil stroke saves locally and survives reload", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  await expect.poll(() => pageElementCount(page, 1)).toBe(0);

  await drawStroke(page, 1);

  await expect(page.getByText("Saving…")).toBeVisible();
  await waitUntilSaved(page);
  await waitForElementCount(page, 1, 1);

  await page.reload();
  await waitForReady(page);

  await waitForElementCount(page, 1, 1);
  const elements = await pageElementCount(page, 1);
  expect(elements).toBe(1);
});
