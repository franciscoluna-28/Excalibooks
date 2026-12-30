import { expect, test } from "@playwright/test";
import { waitForReady } from "./helpers";

const TOOLS = [
  "Select",
  "Pan",
  "Rectangle",
  "Diamond",
  "Ellipse",
  "Arrow",
  "Pencil",
  "Text",
  "Eraser",
] as const;

test("toolbar switches tools and exposes aria-pressed state", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);
  await expect(page.getByRole("button", { name: "Line" })).toHaveCount(0);

  await expect(page.getByRole("button", { name: "Pencil" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  for (const tool of TOOLS) {
    const button = page.getByRole("button", { name: tool });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");

    for (const other of TOOLS) {
      if (other === tool) continue;
      await expect(page.getByRole("button", { name: other })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    }
  }
});

test("selected tool persists across reload", async ({ page }) => {
  await page.goto("/");
  await waitForReady(page);

  await page.getByRole("button", { name: "Eraser" }).click();
  await expect(page.getByRole("button", { name: "Eraser" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.reload();
  await waitForReady(page);

  await expect(page.getByRole("button", { name: "Eraser" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "Pencil" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("falls back to Pencil when no tool is stored", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.removeItem("excalibooks.tool");
  });
  await page.goto("/");
  await waitForReady(page);

  await expect(page.getByRole("button", { name: "Pencil" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("ignores an invalid stored tool value", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem("excalibooks.tool", "not-a-real-tool");
  });
  await page.goto("/");
  await waitForReady(page);

  await expect(page.getByRole("button", { name: "Pencil" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
