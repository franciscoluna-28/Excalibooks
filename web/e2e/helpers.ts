import { expect, type Locator, type Page } from "@playwright/test";

const DB_NAME = "excalibooks-whiteboard";
const NOTEBOOK_ID = "local-notebook";

export async function waitForReady(page: Page) {
  await expect(page.getByText("Saved locally")).toBeVisible({
    timeout: 30_000,
  });
}

export function sidebarTrigger(page: Page): Locator {
  return page.locator('[data-slot="sidebar-trigger"]');
}

export async function openSidebar(page: Page) {
  const sidebar = page.locator('[data-slot="sidebar"]');
  if ((await sidebar.getAttribute("data-state")) === "expanded") {
    return;
  }
  await sidebarTrigger(page).click();
  await expect(sidebar).toHaveAttribute("data-state", "expanded");
}

export async function closeSidebar(page: Page) {
  const sidebar = page.locator('[data-slot="sidebar"]');
  if ((await sidebar.getAttribute("data-state")) === "collapsed") {
    return;
  }
  await sidebarTrigger(page).click();
  await expect(sidebar).toHaveAttribute("data-state", "collapsed");
}

export function pageCanvas(page: Page, pageNumber: number): Locator {
  return page
    .getByLabel(`Name for page ${pageNumber}`)
    .locator("..")
    .locator(".whiteboard-page");
}

export async function drawStroke(page: Page, pageNumber = 1) {
  const canvas = pageCanvas(page, pageNumber);
  await expect(canvas).toBeVisible();
  await expect(canvas.locator(".konvajs-content")).toBeAttached();
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error(`Canvas for page ${pageNumber} has no bounding box`);
  }
  const startX = box.x + box.width * 0.25;
  const startY = box.y + box.height * 0.3;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + box.width * 0.3, startY + box.height * 0.2, {
    steps: 12,
  });
  await page.mouse.move(startX + box.width * 0.5, startY + box.height * 0.1, {
    steps: 12,
  });
  await page.mouse.up();
}

export async function waitUntilSaved(page: Page) {
  await expect(page.getByText("Saved locally")).toBeVisible({
    timeout: 15_000,
  });
}

export async function waitWhileSaving(page: Page) {
  const saving = page.getByText("Saving…");
  if (await saving.isVisible().catch(() => false)) {
    await expect(saving).toBeHidden({ timeout: 15_000 });
  }
  await waitUntilSaved(page);
}

export async function openNotebookSwitcher(page: Page) {
  const trigger = page.getByRole("button", { name: /^Switch notebook:/ });
  await expect(trigger).toBeVisible();
  const menu = page.getByRole("menu").first();
  if (!(await menu.isVisible().catch(() => false))) {
    await trigger.click();
  }
  await expect(menu).toBeVisible();
}

export async function openNotebookActions(page: Page, title: string) {
  await openNotebookSwitcher(page);
  const trigger = page.getByRole("menuitem", {
    name: `Notebook ${title} actions`,
    exact: true,
  });
  await expect(trigger).toBeVisible();
  await trigger.click();
  await expect(
    page.getByRole("menuitem", { name: "Rename", exact: true }),
  ).toBeVisible();
}

export async function readPageElements(
  page: Page,
  pageNumber: number,
): Promise<unknown[]> {
  return page.evaluate(
    async ({ dbName, notebookId, pn }) => {
      const db: IDBDatabase = await new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
          reject(request.error ?? new Error("open failed"));
      });
      try {
        const record: { elements?: unknown[] } | undefined = await new Promise(
          (resolve, reject) => {
            const tx = db.transaction("pageDocs", "readonly");
            const get = tx.objectStore("pageDocs").get([notebookId, pn]);
            get.onsuccess = () => resolve(get.result as never);
            get.onerror = () => reject(get.error ?? new Error("get failed"));
          },
        );
        return record?.elements ?? [];
      } finally {
        db.close();
      }
    },
    { dbName: DB_NAME, notebookId: NOTEBOOK_ID, pn: pageNumber },
  );
}

export async function pageElementCount(
  page: Page,
  pageNumber: number,
): Promise<number> {
  return (await readPageElements(page, pageNumber)).length;
}

export async function waitForElementCount(
  page: Page,
  pageNumber: number,
  expected: number,
  timeout = 15_000,
) {
  await expect
    .poll(async () => pageElementCount(page, pageNumber), { timeout })
    .toBe(expected);
}
