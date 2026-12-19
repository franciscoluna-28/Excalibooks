import { expect, test } from "@playwright/test";
import { openSidebar, waitForReady, waitUntilSaved } from "./helpers";

test("rename a page and persist after reload", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await expect(page.getByText(/Pages 1–2 of 200/)).toBeVisible();

  const title = page.getByLabel("Name for page 1");
  await title.fill("Linear algebra notes");
  await title.press("Enter");
  await waitUntilSaved(page);

  await expect(title).toHaveValue("Linear algebra notes");

  // Force a sidebar summaries refetch (goToPage bumps summariesVersion).
  await page.getByRole("button", { name: "Next spread" }).click();
  await page.getByRole("button", { name: "Previous spread" }).click();
  await openSidebar(page);
  const sidebar = page.locator('[data-slot="sidebar"]');
  await expect(
    sidebar.getByRole("button", { name: "Linear algebra notes", exact: true }),
  ).toBeVisible();

  await page.reload();
  await waitForReady(page);
  await expect(page.getByLabel("Name for page 1")).toHaveValue(
    "Linear algebra notes",
  );

  await openSidebar(page);
  await expect(
    sidebar.getByRole("button", { name: "Linear algebra notes", exact: true }),
  ).toBeVisible();
});

test("escape cancels a rename draft", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  const title = page.getByLabel("Name for page 1");
  await title.fill("Draft name");
  await title.press("Escape");

  await expect(title).toHaveValue("");
  await expect(title).toHaveAttribute("placeholder", "Page 1");
});
