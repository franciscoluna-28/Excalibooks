import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  APP_DEFAULTS,
  createElementBase,
  createNotebookMeta,
  createPageDoc,
} from "@/whiteboard/defaults";
import type { SceneElement } from "@/whiteboard/types";
import { workspaceDb } from "@/workspace/db";
import { selectIsSaving, selectVisiblePages } from "@/workspace/machine";
import { createWorkspace } from "@/workspace/workspace";

const workspaces: Array<ReturnType<typeof createWorkspace>> = [];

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

function isReadyIdle(app: ReturnType<typeof createWorkspace>) {
  return app.actor.getSnapshot().matches({ ready: "idle" });
}

async function readyWorkspace() {
  const app = createWorkspace({ database: workspaceDb, debounceMs: 5 });
  workspaces.push(app);
  app.boot();
  await waitFor(() => isReadyIdle(app), "workspace boot");
  return app;
}

describe("workspace", () => {
  beforeEach(async () => {
    await workspaceDb.deleteDatabase();
  });

  afterEach(() => {
    for (const app of workspaces.splice(0)) {
      app.destroy();
    }
    vi.restoreAllMocks();
  });

  it("boots into a default notebook with virtual blank pages", async () => {
    const app = await readyWorkspace();
    const snapshot = app.actor.getSnapshot();
    const context = snapshot.context;

    expect(context.notebook?.id).toBe(APP_DEFAULTS.persistence.localNotebookId);
    expect(context.notebook?.title).toBe("Untitled notebook");
    expect(selectVisiblePages(context)).toEqual([1, 2]);
    expect(context.pages[1].elements).toHaveLength(0);
    expect(context.pages[2].elements).toHaveLength(0);
    expect(context.summaries).toHaveLength(APP_DEFAULTS.page.count);
    expect(
      await workspaceDb.loadPage(context.notebook?.id ?? "", 1),
    ).toBeNull();
  });

  it("coalesces page edits and persists them before switching notebooks", async () => {
    const app = await readyWorkspace();
    const originalId = app.actor.getSnapshot().context.notebook?.id ?? "";

    const element = rectangleElement();
    app.commitPage(1, [element]);
    expect(selectIsSaving(app.actor.getSnapshot().context)).toBe(true);

    app.createNotebook("Second");
    await waitFor(() => {
      const snapshot = app.actor.getSnapshot();
      return (
        snapshot.matches({ ready: "idle" }) &&
        snapshot.context.notebook?.id !== originalId
      );
    }, "new notebook");

    const saved = await workspaceDb.loadPage(originalId, 1);
    expect(saved?.elements).toEqual([element]);
    expect(
      (await workspaceDb.listNotebooks()).map((row) => row.id),
    ).toHaveLength(2);
  });

  it("keeps a failed write pending until an explicit retry succeeds", async () => {
    let shouldFail = true;
    const original = workspaceDb.saveWorkspaceChanges.bind(workspaceDb);
    vi.spyOn(workspaceDb, "saveWorkspaceChanges").mockImplementation(
      async (changes) => {
        if (shouldFail) {
          shouldFail = false;
          throw new Error("quota exceeded");
        }
        return original(changes);
      },
    );

    const app = await readyWorkspace();
    const notebookId = app.actor.getSnapshot().context.notebook?.id ?? "";

    app.commitPage(1, [rectangleElement()]);
    await expect(app.retrySaves()).resolves.toBe(false);
    expect(app.actor.getSnapshot().context.saveStatus).toBe("error");

    await expect(app.retrySaves()).resolves.toBe(true);
    expect(app.actor.getSnapshot().context.saveStatus).toBe("idle");
    expect((await workspaceDb.loadPage(notebookId, 1))?.elements).toHaveLength(
      1,
    );
  });

  it("persists metadata for pages outside the loaded spread", async () => {
    const app = await readyWorkspace();
    const notebookId = app.actor.getSnapshot().context.notebook?.id ?? "";

    app.toggleFavorite(5, true);
    await waitFor(
      () => selectIsSaving(app.actor.getSnapshot().context),
      "pending favorite save",
    );
    await app.retrySaves();

    expect((await workspaceDb.loadPage(notebookId, 5))?.favorite).toBe(true);
    expect(app.actor.getSnapshot().context.summaries[4].favorite).toBe(true);
  });

  it("undo and redo update the document and schedule a save", async () => {
    const app = await readyWorkspace();
    const notebookId = app.actor.getSnapshot().context.notebook?.id ?? "";

    app.commitPage(1, [rectangleElement()]);
    app.commitPage(1, []);
    app.undo();
    expect(app.actor.getSnapshot().context.pages[1].elements).toHaveLength(1);

    app.redo();
    expect(app.actor.getSnapshot().context.pages[1].elements).toHaveLength(0);

    await app.retrySaves();
    expect((await workspaceDb.loadPage(notebookId, 1))?.elements).toHaveLength(
      0,
    );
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
    await workspaceDb.saveWorkspaceChanges({
      notebooks: [notebook],
      pages: [second, third],
    });

    const app = await readyWorkspace();
    expect(app.actor.getSnapshot().context.activePageNumber).toBe(3);

    app.deletePage(2);
    await waitFor(() => {
      const snapshot = app.actor.getSnapshot();
      return (
        snapshot.matches({ ready: "idle" }) &&
        snapshot.context.notebook?.pageCount === 3
      );
    }, "page deletion");

    const context = app.actor.getSnapshot().context;
    expect(context.activePageNumber).toBe(2);
    expect(context.pages[1].name).toBeUndefined();
    expect(context.pages[1].elements).toHaveLength(0);
    expect(context.pages[2].name).toBe("Third");
    expect(context.pages[2].elements).toHaveLength(1);
    expect(context.summaries).toHaveLength(3);
    expect(context.summaries[1].name).toBe("Third");
    expect(await workspaceDb.loadPage("delete-page-book", 1)).toBeNull();
    expect((await workspaceDb.loadPage("delete-page-book", 2))?.name).toBe(
      "Third",
    );
  });

  it("refuses to delete the active notebook", async () => {
    const app = await readyWorkspace();
    const notebookId = app.actor.getSnapshot().context.notebook?.id ?? "";

    app.deleteNotebook(notebookId);
    expect(app.actor.getSnapshot().matches({ ready: "idle" })).toBe(true);
    expect(await workspaceDb.getNotebook(notebookId)).not.toBeNull();
  });

  it("loads virtual blank pages into a freshly created notebook", async () => {
    await workspaceDb.saveWorkspaceChanges({
      notebooks: [
        createNotebookMeta({
          id: "stored-book",
          pageCount: 3,
        }),
      ],
    });

    const app = await readyWorkspace();
    expect(app.actor.getSnapshot().context.notebook?.id).toBe("stored-book");
  });
});
