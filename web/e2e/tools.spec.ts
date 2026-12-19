import { expect, test } from "@playwright/test";
import { waitForReady } from "./helpers";

const TOOLS = ["Pencil", "Eraser", "Pan", "Select"] as const;

test("toolbar switches tools and exposes aria-pressed state", async ({
  page,
}) => {
  await page.goto("/");
  await waitForReady(page);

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
