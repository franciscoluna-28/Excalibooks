import { expect, test } from "@playwright/test";
import {
  openNotebookActions,
  openNotebookSwitcher,
  openSidebar,
  waitForReady,
  waitUntilSaved,
} from "./helpers";

test("notebook menu renames through a modal and persists", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);

  await openNotebookActions(page, "Untitled notebook");
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Rename notebook")).toBeVisible();
  await dialog.getByLabel("Notebook title").fill("History");
  await dialog.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(dialog).toBeHidden();

  await waitUntilSaved(page);
  await expect(
    page.getByRole("button", { name: "Switch notebook: History", exact: true }),
  ).toBeVisible();

  await page.reload();
  await waitForReady(page);
  await openSidebar(page);
  await expect(
    page.getByRole("button", { name: "Switch notebook: History", exact: true }),
  ).toBeVisible();
});

test("notebook menu confirms deletion with an alert dialog", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);

  await openNotebookSwitcher(page);
  await page
    .getByRole("menuitem", { name: "New notebook", exact: true })
    .click();
  const createDialog = page.getByRole("dialog");
  await createDialog.getByPlaceholder("Untitled notebook").fill("Second");
  await createDialog.getByRole("button", { name: "Create" }).click();
  await expect(
    page.getByRole("button", { name: "Switch notebook: Second", exact: true }),
  ).toBeVisible();

  await openNotebookActions(page, "Untitled notebook");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();

  const alert = page.getByRole("alertdialog");
  await expect(alert).toBeVisible();
  await expect(alert.getByText(/Delete Untitled notebook\?/)).toBeVisible();
  await alert.getByRole("button", { name: "Cancel" }).click();
  await expect(alert).toBeHidden();
  await openNotebookSwitcher(page);
  await expect(
    page.getByRole("menuitem", { name: "Untitled notebook", exact: true }),
  ).toBeVisible();

  await openNotebookActions(page, "Untitled notebook");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Delete notebook" }).click();
  await expect(alert).toBeHidden();
  await openNotebookSwitcher(page);
  await expect(
    page.getByRole("menuitem", { name: "Untitled notebook", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("menuitem", { name: "Second", exact: true }),
  ).toBeVisible();
});

test("switching notebooks restores each notebook's selected page", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);
  const sidebar = page.locator('[data-slot="sidebar"]');

  await sidebar.getByRole("button", { name: "Page 5", exact: true }).click();
  await expect(page.getByText(/Pages 5–6 of 200/)).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 5", exact: true }),
  ).toHaveAttribute("data-active", "");

  await openNotebookSwitcher(page);
  await page
    .getByRole("menuitem", { name: "New notebook", exact: true })
    .click();
  const createDialog = page.getByRole("dialog");
  await createDialog.getByPlaceholder("Untitled notebook").fill("Second");
  await createDialog.getByRole("button", { name: "Create" }).click();
  await expect(
    page.getByRole("button", { name: "Switch notebook: Second", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Pages 1–2 of 200/)).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 1", exact: true }),
  ).toHaveAttribute("data-active", "");

  await sidebar.getByRole("button", { name: "Page 3", exact: true }).click();
  await expect(page.getByText(/Pages 3–4 of 200/)).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 3", exact: true }),
  ).toHaveAttribute("data-active", "");

  await openNotebookSwitcher(page);
  await page
    .getByRole("menuitem", { name: "Untitled notebook", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Switch notebook: Untitled notebook",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(/Pages 5–6 of 200/)).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 5", exact: true }),
  ).toHaveAttribute("data-active", "");
  await expect(page.getByLabel("Name for page 5")).toBeVisible();

  await openNotebookSwitcher(page);
  await page.getByRole("menuitem", { name: "Second", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Switch notebook: Second", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Pages 3–4 of 200/)).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Page 3", exact: true }),
  ).toHaveAttribute("data-active", "");
  await expect(page.getByLabel("Name for page 3")).toBeVisible();
});

test("pages can be favorited but not deleted", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);

  const deletePage = page.getByRole("button", {
    name: "Delete page 1",
    exact: true,
  });
  await expect(deletePage).toHaveCount(0);

  const star = page.getByRole("button", {
    name: "Star page 1",
    exact: true,
  });
  await star.hover();
  await star.click();
  await expect(
    page.getByRole("button", { name: "Unstar page 1", exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Pages 1–2 of 200/)).toBeVisible();
});
