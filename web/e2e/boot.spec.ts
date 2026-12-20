import { expect, test } from "@playwright/test";
import { waitForReady } from "./helpers";

test("bootstraps a local notebook and renders the first spread", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);

  await expect(page.getByText(/Pages 1–2 of 200/)).toBeVisible();
  await expect(page.getByLabel("Name for page 1")).toBeVisible();
  await expect(page.getByLabel("Name for page 2")).toBeVisible();
  await expect(page.locator(".whiteboard-page")).toHaveCount(2);

  await expect(page.getByRole("button", { name: "Pencil" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "Next spread" })).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Previous spread" }),
  ).toBeDisabled();
});
