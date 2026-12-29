import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import {
  APP_DEFAULTS,
  createElementBase,
  createNotebookMeta,
  createPageDoc,
} from "@/whiteboard/defaults";
import type { SceneElement } from "@/whiteboard/types";
import { createWorkspaceController } from "@/workspace/controller";
import {
  deleteWhiteboardDatabase,
  getNotebook,
  listNotebooks,
  loadPage,
  saveWorkspaceChanges,
} from "@/workspace/db";
import { selectIsSaving, selectVisiblePages } from "@/workspace/machine";

function rectangleElement(): SceneElement {
  return {
    ...createElementBase("rectangle", { x: 1, y: 2, width: 3, height: 4 }),
    type: "rectangle",
    radius: 0,
  };
}

async function waitFor(
  condition: () => boolean,
  message: string,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out: ${message}`);
}

async function readyController() {
  const controller = createWorkspaceController({ debounceMs: 5 });
  controller.actions.boot();
  await waitFor(
    () => controller.store.getState().workspace.phase === "ready",
    "workspace boot",
  );
  return controller;
}

describe("workspace controller", () => {
  beforeEach(async () => {
    await deleteWhiteboardDatabase();
  });

  it("boots into a default notebook with virtual blank pages", async () => {
    const controller = await readyController();
    const state = controller.store.getState().workspace;
    expect(state.phase).toBe("ready");
    if (state.phase !== "ready") {
      return;
    }

    expect(state.notebook.id).toBe(APP_DEFAULTS.persistence.localNotebookId);
    expect(state.notebook.title).toBe("Untitled notebook");
    expect(selectVisiblePages(state)).toEqual([1, 2]);
    expect(state.pages[1].elements).toHaveLength(0);
    expect(state.pages[2].elements).toHaveLength(0);
    expect(state.summaries).toHaveLength(APP_DEFAULTS.page.count);
    expect(await loadPage(state.notebook.id, 1)).toBeNull();
  });

  it("coalesces page edits and persists them before switching notebooks", async () => {
    const controller = await readyController();
    const initial = controller.store.getState().workspace;
    if (initial.phase !== "ready") {
      throw new Error("Expected ready workspace");
    }
    const originalId = initial.notebook.id;

    const element = rectangleElement();
    controller.actions.commitPage(1, [element]);
    expect(selectIsSaving(controller.store.getState().workspace)).toBe(true);

    controller.actions.createNotebook("Second");
    await waitFor(() => {
      const state = controller.store.getState().workspace;
      return (
        state.phase === "ready" &&
        state.notebook.id !== originalId &&
        state.transition === null
      );
    }, "new notebook");

    const saved = await loadPage(originalId, 1);
    expect(saved?.elements).toEqual([element]);
    expect((await listNotebooks()).map((row) => row.id)).toHaveLength(2);
  });

  it("keeps a failed write pending until an explicit retry succeeds", async () => {
    let shouldFail = true;
    const controller = createWorkspaceController({
      debounceMs: 1000,
      repository: {
        saveWorkspaceChanges: async (changes) => {
          if (shouldFail) {
            shouldFail = false;
            throw new Error("quota exceeded");
          }
          const { saveWorkspaceChanges } = await import("@/workspace/db");
          return saveWorkspaceChanges(changes);
        },
      },
    });
    controller.actions.boot();
    await waitFor(
      () => controller.store.getState().workspace.phase === "ready",
      "workspace boot",
    );
    const ready = controller.store.getState().workspace;
    if (ready.phase !== "ready") {
      return;
    }
    const notebookId = ready.notebook.id;

    controller.actions.commitPage(1, [rectangleElement()]);
    await expect(controller.actions.retrySaves()).resolves.toBe(false);
    const failed = controller.store.getState().workspace;
    expect(failed.phase === "ready" && failed.saveStatus).toBe("error");

    await expect(controller.actions.retrySaves()).resolves.toBe(true);
    const retried = controller.store.getState().workspace;
    expect(retried.phase === "ready" && retried.saveStatus).toBe("idle");
    expect((await loadPage(notebookId, 1))?.elements).toHaveLength(1);
  });

  it("persists metadata for pages outside the loaded spread", async () => {
    const controller = await readyController();
    const ready = controller.store.getState().workspace;
    if (ready.phase !== "ready") {
      return;
    }
    const notebookId = ready.notebook.id;

    controller.actions.toggleFavorite(5, true);
    await waitFor(
      () => selectIsSaving(controller.store.getState().workspace),
      "pending favorite save",
    );
    await controller.actions.retrySaves();

    const page = await loadPage(notebookId, 5);
    expect(page?.favorite).toBe(true);
    const state = controller.store.getState().workspace;
    if (state.phase === "ready") {
      expect(state.summaries[4].favorite).toBe(true);
    }
  });

  it("undo and redo update the document and schedule a save", async () => {
    const controller = await readyController();
    const ready = controller.store.getState().workspace;
    if (ready.phase !== "ready") {
      return;
    }
    const notebookId = ready.notebook.id;

    controller.actions.commitPage(1, [rectangleElement()]);
    controller.actions.commitPage(1, []);
    controller.actions.undo();

    const afterUndo = controller.store.getState().workspace;
    expect(
      afterUndo.phase === "ready" && afterUndo.pages[1].elements,
    ).toHaveLength(1);

    controller.actions.redo();
    const afterRedo = controller.store.getState().workspace;
    expect(
      afterRedo.phase === "ready" && afterRedo.pages[1].elements,
    ).toHaveLength(0);

    await controller.actions.retrySaves();
    expect((await loadPage(notebookId, 1))?.elements).toHaveLength(0);
  });

  it("deletes a page, shifts later pages, and reloads the adjusted spread", async () => {
    const notebook = createNotebookMeta({
      id: "delete-page-book",
      pageCount: 4,
      spreadIndex: 1,
      activePageNumber: 3,
    });
    const second = createPageDoc("delete-page-book", 2, { name: "Second" });
    const third = createPageDoc("delete-page-book", 3, { name: "Third" });
    third.elements.push(rectangleElement());
    await saveWorkspaceChanges({
      notebooks: [notebook],
      pages: [second, third],
    });

    const controller = await readyController();
    const before = controller.store.getState().workspace;
    expect(before.phase === "ready" && before.activePageNumber).toBe(3);

    controller.actions.deletePage(2);
    await waitFor(() => {
      const state = controller.store.getState().workspace;
      return (
        state.phase === "ready" &&
        state.transition === null &&
        state.notebook.pageCount === 3
      );
    }, "page deletion");

    const after = controller.store.getState().workspace;
    if (after.phase !== "ready") {
      return;
    }
    expect(after.activePageNumber).toBe(2);
    expect(after.pages[1].name).toBeUndefined();
    expect(after.pages[1].elements).toHaveLength(0);
    expect(after.pages[2].name).toBe("Third");
    expect(after.pages[2].elements).toHaveLength(1);
    expect(after.summaries).toHaveLength(3);
    expect(after.summaries[1].name).toBe("Third");
    expect(await loadPage("delete-page-book", 1)).toBeNull();
    expect((await loadPage("delete-page-book", 2))?.name).toBe("Third");
  });

  it("refuses to delete the active notebook", async () => {
    const controller = await readyController();
    const ready = controller.store.getState().workspace;
    if (ready.phase !== "ready") {
      return;
    }
    const notebookId = ready.notebook.id;

    controller.actions.deleteNotebook(notebookId);
    expect(controller.store.getState().workspace.phase).toBe("ready");
    expect(await getNotebook(notebookId)).not.toBeNull();
  });

  it("loads virtual blank pages into a freshly created notebook", async () => {
    await saveWorkspaceChanges({
      notebooks: [
        {
          ...(await import("@/whiteboard/defaults")).createNotebookMeta({
            id: "stored-book",
            pageCount: 3,
          }),
        },
      ],
    });

    const controller = await readyController();
    const ready = controller.store.getState().workspace;
    expect(ready.phase === "ready" && ready.notebook.id).toBe("stored-book");
  });
});
