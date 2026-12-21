import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import {
  APP_DEFAULTS,
  createElementBase,
  createNotebookMeta,
} from "@/whiteboard/defaults";
import { IndexedDbStorage } from "@/whiteboard/storage";
import {
  createCommander,
  createWhiteboardStore,
  type WhiteboardStore,
} from "@/whiteboard/store";
import type { SceneElement } from "@/whiteboard/types";

function rectangleElement(): SceneElement {
  return {
    ...createElementBase("rectangle", { x: 1, y: 2, width: 3, height: 4 }),
    type: "rectangle",
    radius: 0,
  };
}

const DB_NAME = "excalibooks-whiteboard";
const STORES = ["meta", "pages", "assets", "snapshots"] as const;

function openRawDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const store of STORES) {
        if (!database.objectStoreNames.contains(store)) {
          database.createObjectStore(store);
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open test database"));
  });
}

async function clearDatabase(): Promise<void> {
  const database = await openRawDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORES, "readwrite");
    for (const store of STORES) {
      transaction.objectStore(store).clear();
    }
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Could not clear test database"));
  });
  database.close();
}

/** Lets fire-and-forget IndexedDB writes (flushed saves) settle. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

/** Waits out the page-save debounce (`APP_DEFAULTS.persistence.saveDebounceMs`). */
function waitForDebouncedSave(): Promise<void> {
  return new Promise((resolve) =>
    setTimeout(resolve, APP_DEFAULTS.persistence.saveDebounceMs + 100),
  );
}

function newStore(): { store: WhiteboardStore; storage: IndexedDbStorage } {
  const storage = new IndexedDbStorage();
  return { store: createWhiteboardStore(storage), storage };
}

describe("whiteboard store", () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  describe("init", () => {
    it("creates the fixed-id default notebook on first run", async () => {
      const { store, storage } = newStore();
      await store.getState().init();

      const { meta, notebooks, pages, status } = store.getState();
      expect(status).toBe("saved");
      expect(meta?.id).toBe(APP_DEFAULTS.persistence.localNotebookId);
      expect(meta?.title).toBe("Untitled notebook");
      expect(meta?.pageCount).toBe(APP_DEFAULTS.page.count);
      expect(notebooks).toHaveLength(1);
      expect(pages[1]).toBeDefined();
      expect(pages[2]).toBeDefined();
      expect(await storage.getPageSummaries(meta?.id ?? "")).toHaveLength(
        APP_DEFAULTS.page.count,
      );
    });

    it("restores the persisted spread and active page", async () => {
      const storage = new IndexedDbStorage();
      await storage.saveNotebook(
        createNotebookMeta({ spreadIndex: 2, activePageNumber: 5 }),
      );
      const store = createWhiteboardStore(storage);
      await store.getState().init();

      const { meta, pages, activePageNumber } = store.getState();
      expect(activePageNumber).toBe(5);
      expect(meta?.spreadIndex).toBe(2);
      expect(pages[5]).toBeDefined();
      expect(pages[6]).toBeDefined();
      expect(pages[1]).toBeUndefined();
    });

    it("opens the most recently updated notebook", async () => {
      const storage = new IndexedDbStorage();
      await storage.saveNotebook(
        createNotebookMeta({
          id: "older",
          pageCount: 1,
          updatedAt: "2026-01-01T00:00:00.000Z",
        }),
      );
      await storage.saveNotebook(
        createNotebookMeta({
          id: "newer",
          pageCount: 1,
          updatedAt: "2026-06-01T00:00:00.000Z",
        }),
      );
      const store = createWhiteboardStore(storage);
      await store.getState().init();

      expect(store.getState().meta?.id).toBe("newer");
      expect(store.getState().notebooks.map((row) => row.id)).toEqual([
        "newer",
        "older",
      ]);
    });

    it("only initializes once", async () => {
      const { store } = newStore();
      await Promise.all([store.getState().init(), store.getState().init()]);
      await store.getState().init();

      expect(store.getState().notebooks).toHaveLength(1);
    });
  });

  describe("createNotebook", () => {
    it("creates a uniquely keyed notebook, seeds it, and switches to it", async () => {
      const { store, storage } = newStore();
      await store.getState().init();
      const defaultId = store.getState().meta?.id;

      await store.getState().createNotebook();

      const { meta, notebooks, activePageNumber } = store.getState();
      expect(meta?.id).not.toBe(defaultId);
      expect(meta?.id).not.toBe(APP_DEFAULTS.persistence.localNotebookId);
      expect(meta?.title).toBe("Untitled notebook");
      expect(activePageNumber).toBe(1);
      expect(notebooks).toHaveLength(2);
      expect(await storage.getPageSummaries(meta?.id ?? "")).toHaveLength(
        APP_DEFAULTS.page.count,
      );
      // The original notebook is untouched, not overwritten.
      expect(await storage.loadNotebook(defaultId ?? "")).not.toBeNull();
    });

    it("uses a provided title and falls back to the default for blank input", async () => {
      const { store } = newStore();
      await store.getState().init();

      await store.getState().createNotebook("  Roadmap  ");
      expect(store.getState().meta?.title).toBe("Roadmap");

      await store.getState().createNotebook("   ");
      expect(store.getState().meta?.title).toBe("Untitled notebook");
    });
  });

  describe("switchNotebook", () => {
    it("restores the target notebook's saved position", async () => {
      const { store } = newStore();
      await store.getState().init();
      await store.getState().goToPage(7);
      expect(store.getState().activePageNumber).toBe(7);

      await store.getState().createNotebook();
      expect(store.getState().activePageNumber).toBe(1);

      await store
        .getState()
        .switchNotebook(APP_DEFAULTS.persistence.localNotebookId);
      const { meta, pages, activePageNumber } = store.getState();
      expect(activePageNumber).toBe(7);
      expect(meta?.spreadIndex).toBe(3);
      expect(pages[7]).toBeDefined();
      expect(pages[8]).toBeDefined();
    });

    it("flushes pending debounced page saves before switching", async () => {
      const { store, storage } = newStore();
      await store.getState().init();
      store.getState().commitPage(1, [rectangleElement()], "create");

      await store.getState().createNotebook();
      await settle();

      const flushed = await storage.loadPage(
        APP_DEFAULTS.persistence.localNotebookId,
        1,
      );
      expect(flushed?.elements).toHaveLength(1);
    });

    it("ignores stale switches when requests race", async () => {
      const { store } = newStore();
      await store.getState().init();
      await store.getState().createNotebook();
      await store.getState().createNotebook();
      const openId = store.getState().meta?.id ?? "";
      const otherId =
        store.getState().notebooks.find((row) => row.id !== openId)?.id ?? "";

      // Both target closed notebooks, so neither hits the already-open guard.
      const first = store.getState().switchNotebook(otherId);
      const second = store
        .getState()
        .switchNotebook(APP_DEFAULTS.persistence.localNotebookId);
      await Promise.all([first, second]);

      expect(store.getState().meta?.id).toBe(
        APP_DEFAULTS.persistence.localNotebookId,
      );
    });

    it("is a no-op when the notebook is already open", async () => {
      const { store } = newStore();
      await store.getState().init();
      const updatedAt = store.getState().meta?.updatedAt;

      await store
        .getState()
        .switchNotebook(APP_DEFAULTS.persistence.localNotebookId);

      expect(store.getState().meta?.updatedAt).toBe(updatedAt);
      expect(store.getState().status).toBe("saved");
    });
  });

  describe("renameNotebook", () => {
    it("trims the title and persists it", async () => {
      const { store, storage } = newStore();
      await store.getState().init();

      store
        .getState()
        .renameNotebook(
          APP_DEFAULTS.persistence.localNotebookId,
          "  My book  ",
        );
      await settle();

      expect(store.getState().meta?.title).toBe("My book");
      expect(store.getState().notebooks[0]?.title).toBe("My book");
      const persisted = await storage.loadNotebook(
        APP_DEFAULTS.persistence.localNotebookId,
      );
      expect(persisted?.title).toBe("My book");
    });

    it("falls back to the default title for blank input", async () => {
      const { store } = newStore();
      await store.getState().init();

      store
        .getState()
        .renameNotebook(APP_DEFAULTS.persistence.localNotebookId, "   \t ");

      expect(store.getState().meta?.title).toBe("Untitled notebook");
    });

    it("skips the write when the title is unchanged", async () => {
      const { store } = newStore();
      await store.getState().init();
      store.getState().renameNotebook("local-notebook", "Keeper");
      const updatedAt = store.getState().meta?.updatedAt;

      store.getState().renameNotebook("local-notebook", "Keeper  ");

      expect(store.getState().meta?.updatedAt).toBe(updatedAt);
    });

    it("renames a background notebook without touching the open one", async () => {
      const { store, storage } = newStore();
      await store.getState().init();
      await store.getState().createNotebook();

      store.getState().renameNotebook("local-notebook", "Renamed");
      await settle();

      expect(store.getState().meta?.title).toBe("Untitled notebook");
      const listed = store
        .getState()
        .notebooks.find((row) => row.id === "local-notebook");
      expect(listed?.title).toBe("Renamed");
      const persisted = await storage.loadNotebook("local-notebook");
      expect(persisted?.title).toBe("Renamed");
    });
  });

  describe("page actions", () => {
    it("goToPage persists the position", async () => {
      const { store, storage } = newStore();
      await store.getState().init();
      const version = store.getState().summariesVersion;

      await store.getState().goToPage(5);

      expect(store.getState().activePageNumber).toBe(5);
      expect(store.getState().meta?.spreadIndex).toBe(2);
      expect(store.getState().status).toBe("saved");
      expect(store.getState().summariesVersion).toBeGreaterThan(version);
      const persisted = await storage.loadNotebook(
        APP_DEFAULTS.persistence.localNotebookId,
      );
      expect(persisted?.activePageNumber).toBe(5);
      expect(persisted?.spreadIndex).toBe(2);
    });

    it("activatePage updates state and persists the meta", async () => {
      const { store, storage } = newStore();
      await store.getState().init();

      store.getState().activatePage(2);
      await settle();

      expect(store.getState().activePageNumber).toBe(2);
      const persisted = await storage.loadNotebook(
        APP_DEFAULTS.persistence.localNotebookId,
      );
      expect(persisted?.activePageNumber).toBe(2);
    });

    it("renamePage updates the page and bumps the summaries version", async () => {
      const { store, storage } = newStore();
      await store.getState().init();
      const version = store.getState().summariesVersion;

      store.getState().renamePage(1, "  Sketch  ");
      await waitForDebouncedSave();

      expect(store.getState().pages[1]?.name).toBe("Sketch");
      expect(store.getState().summariesVersion).toBe(version + 1);
      const persisted = await storage.loadPage(
        APP_DEFAULTS.persistence.localNotebookId,
        1,
      );
      expect(persisted?.name).toBe("Sketch");
    });

    it("toggleFavorite marks and persists the favorite flag", async () => {
      const { store, storage } = newStore();
      await store.getState().init();

      store.getState().toggleFavorite(2, true);
      await waitForDebouncedSave();

      expect(store.getState().pages[2]?.favorite).toBe(true);
      const persisted = await storage.loadPage(
        APP_DEFAULTS.persistence.localNotebookId,
        2,
      );
      expect(persisted?.favorite).toBe(true);
    });
  });

  describe("commander", () => {
    it("exposes thunks that read fresh state on every call", async () => {
      const { store, storage } = newStore();
      const commander = createCommander(store);
      await commander.init();

      commander.renameNotebook("local-notebook", "Via commander");
      expect(store.getState().meta?.title).toBe("Via commander");

      await commander.createNotebook();
      expect(store.getState().meta?.title).toBe("Untitled notebook");
      expect(store.getState().notebooks).toHaveLength(2);
      expect((await storage.loadNotebook("local-notebook"))?.title).toBe(
        "Via commander",
      );
    });
  });
});
