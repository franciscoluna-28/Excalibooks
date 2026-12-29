import { expect, test } from "@playwright/test";
import {
  openNotebookActions,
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
    page.getByRole("button", { name: "History", exact: true }),
  ).toBeVisible();

  await page.reload();
  await waitForReady(page);
  await openSidebar(page);
  await expect(
    page.getByRole("button", { name: "History", exact: true }),
  ).toBeVisible();
});

test("notebook menu confirms deletion with an alert dialog", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);

  await page.getByRole("button", { name: "New notebook" }).click();
  const createDialog = page.getByRole("dialog");
  await createDialog.getByPlaceholder("Untitled notebook").fill("Second");
  await createDialog.getByRole("button", { name: "Create" }).click();
  await expect(
    page.getByRole("button", { name: "Second", exact: true }),
  ).toBeVisible();

  await openNotebookActions(page, "Untitled notebook");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();

  const alert = page.getByRole("alertdialog");
  await expect(alert).toBeVisible();
  await expect(alert.getByText(/Delete Untitled notebook\?/)).toBeVisible();
  await alert.getByRole("button", { name: "Cancel" }).click();
  await expect(alert).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Untitled notebook", exact: true }),
  ).toBeVisible();

  await openNotebookActions(page, "Untitled notebook");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Delete notebook" }).click();
  await expect(alert).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Untitled notebook", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Second", exact: true }),
  ).toBeVisible();
});

test("page trash asks for confirmation and shifts later pages", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);
  await openSidebar(page);

  const trash = page.getByRole("button", {
    name: "Delete page 1",
    exact: true,
  });
  await trash.hover();
  await trash.click();

  const alert = page.getByRole("alertdialog");
  await expect(alert).toBeVisible();
  await expect(alert.getByText(/Delete Page 1\?/)).toBeVisible();
  await alert.getByRole("button", { name: "Cancel" }).click();
  await expect(alert).toBeHidden();
  await expect(page.getByText(/Pages 1–2 of 200/)).toBeVisible();

  await trash.hover();
  await trash.click();
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "Delete page" }).click();
  await expect(alert).toBeHidden();
  await expect(page.getByText(/Pages 1–2 of 199/)).toBeVisible();

  await page.reload();
  await waitForReady(page);
  await expect(page.getByText(/Pages 1–2 of 199/)).toBeVisible();
});
