import { expect, test } from "@playwright/test";
import {
  drawStroke,
  openSidebar,
  pageCanvas,
  waitForElementCount,
  waitForReady,
  waitUntilSaved,
  waitWhileSaving,
} from "./helpers";

test("sidebar opens, navigates by page, and filters", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  const sidebar = page.locator('[data-slot="sidebar"]');
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");

  await openSidebar(page);
  const search = page.getByLabel("Search pages by title or text");
  await expect(search).toBeVisible();

  await expect(
    sidebar.getByRole("button", { name: "Page 1", exact: true }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 3", exact: true }),
  ).toBeVisible();

  await sidebar.getByRole("button", { name: "Page 5", exact: true }).click();
  await expect(page.getByText(/Pages 5–6 of 200/)).toBeVisible();
  await expect(page.getByLabel("Name for page 5")).toBeVisible();

  await search.fill("zzz-no-match");
  await expect(sidebar.getByText(/No pages match/)).toBeVisible();

  await search.fill("");
  await expect(
    sidebar.getByRole("button", { name: "Page 1", exact: true }),
  ).toBeVisible();
});

test("sidebar search matches page text as well as titles", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await page.getByRole("button", { name: "Text" }).click();

  const canvas = pageCanvas(page, 1);
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error("Canvas for page 1 has no bounding box");
  }
  await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.15);
  await page.keyboard.type("quantum pantry");
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.8);
  await waitWhileSaving(page);

  await openSidebar(page);
  const sidebar = page.locator('[data-slot="sidebar"]');
  const search = page.getByLabel("Search pages by title or text");

  await search.fill("quantum pantry");
  await expect(
    sidebar.getByRole("button", { name: "Page 1", exact: true }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 2", exact: true }),
  ).toHaveCount(0);

  await search.fill("Page 2");
  await expect(
    sidebar.getByRole("button", { name: "Page 2", exact: true }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 1", exact: true }),
  ).toHaveCount(0);
});

test("sidebar page list stays inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);

  const scrollArea = page.locator('[data-slot="scroll-area-viewport"]');
  const box = await scrollArea.boundingBox();
  if (!box) {
    throw new Error("Sidebar scroll area has no bounding box");
  }
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  await expect
    .poll(() =>
      scrollArea.evaluate(
        (element) => element.scrollHeight > element.clientHeight,
      ),
    )
    .toBe(true);
  await scrollArea.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(
    page.getByRole("button", { name: "Page 200", exact: true }),
  ).toBeVisible();
});

test("favorite star filters to favorites only", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);

  const sidebar = page.locator('[data-slot="sidebar"]');
  const starPage1 = sidebar.getByRole("button", {
    name: "Star page 1",
    exact: true,
  });
  await starPage1.hover();
  await starPage1.click();
  await waitUntilSaved(page);
  await expect(
    sidebar.getByRole("button", { name: "Unstar page 1", exact: true }),
  ).toBeVisible();

  await sidebar.getByRole("button", { name: "Favorites" }).click();
  await expect(
    sidebar.getByRole("button", { name: "Page 1", exact: true }),
  ).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 2", exact: true }),
  ).not.toBeVisible();

  await sidebar.getByRole("button", { name: "All" }).click();
  await expect(
    sidebar.getByRole("button", { name: "Page 2", exact: true }),
  ).toBeVisible();
});

test("favorite persists across reload", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);

  const sidebar = page.locator('[data-slot="sidebar"]');
  const starPage3 = sidebar.getByRole("button", {
    name: "Star page 3",
    exact: true,
  });
  await starPage3.hover();
  await starPage3.click();
  await waitUntilSaved(page);

  await page.reload();
  await waitForReady(page);
  await openSidebar(page);
  await expect(
    sidebar.getByRole("button", { name: "Unstar page 3", exact: true }),
  ).toBeVisible();
});

test("drawn content is reflected as a sidebar thumbnail entry", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);

  await drawStroke(page, 1);
  await waitUntilSaved(page);
  await waitForElementCount(page, 1, 1);

  await openSidebar(page);
  const sidebar = page.locator('[data-slot="sidebar"]');
  await expect(
    sidebar.getByRole("button", { name: "Page 1", exact: true }),
  ).toBeVisible();
});
