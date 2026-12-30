import { expect, test } from "@playwright/test";
import { waitForReady, waitWhileSaving } from "./helpers";

test("next and previous spread update the page range label", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);

  const previous = page.getByRole("button", { name: "Previous spread" });
  const next = page.getByRole("button", { name: "Next spread" });

  await expect(page.getByText(/Pages 1–2 of 200/)).toBeVisible();
  await expect(previous).toBeDisabled();

  await next.click();
  await expect(page.getByText(/Pages 3–4 of 200/)).toBeVisible();
  await expect(previous).toBeEnabled();
  await expect(page.getByLabel("Name for page 3")).toBeVisible();
  await expect(page.getByLabel("Name for page 4")).toBeVisible();

  await next.click();
  await expect(page.getByText(/Pages 5–6 of 200/)).toBeVisible();

  await previous.click();
  await expect(page.getByText(/Pages 3–4 of 200/)).toBeVisible();

  await previous.click();
  await expect(page.getByText(/Pages 1–2 of 200/)).toBeVisible();
  await expect(previous).toBeDisabled();
});

test("spread navigation persists across reload", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await expect(page.getByText(/Pages 1–2 of 200/)).toBeVisible();

  await page.getByRole("button", { name: "Next spread" }).click();
  await expect(page.getByText(/Pages 3–4 of 200/)).toBeVisible();
  await waitWhileSaving(page);

  await page.reload();
  await waitForReady(page);
  await expect(page.getByText(/Pages 3–4 of 200/)).toBeVisible();
});
