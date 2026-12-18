import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import {
  createElementBase,
  createNotebookMeta,
  createPageDoc,
} from "@/whiteboard/defaults";
import { whiteboardStorage } from "@/whiteboard/storage";
import type {
  AssetRecord,
  NotebookMeta,
  PageDoc,
  SceneElement,
} from "@/whiteboard/types";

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

async function writeRaw(
  store: "meta" | "pages" | "assets" | "snapshots",
  value: unknown,
  key: IDBValidKey,
): Promise<void> {
  const database = await openRawDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(store, "readwrite");
    transaction.objectStore(store).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Could not write test record"));
  });
  database.close();
}

async function readRaw(
  store: "meta" | "pages" | "assets" | "snapshots",
  key: IDBValidKey,
): Promise<unknown> {
  const database = await openRawDatabase();
  const value = await new Promise<unknown>((resolve, reject) => {
    const transaction = database.transaction(store, "readonly");
    const request = transaction.objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not read test record"));
  });
  database.close();
  return value;
}

function rectangleElement(): SceneElement {
  return {
    ...createElementBase("rectangle", { x: 1, y: 2, width: 3, height: 4 }),
    type: "rectangle",
    radius: 0,
  };
}

describe("IndexedDbStorage", () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  it("persists notebooks and pages with key isolation", async () => {
    const notebook = createNotebookMeta({
      id: "storage-test",
      title: "Storage test",
    });
    const firstPage = createPageDoc(notebook.id, 1, { name: "Intro" });
    const secondPage = createPageDoc(notebook.id, 2);

    firstPage.elements.push(rectangleElement());

    await whiteboardStorage.saveNotebook(notebook);
    await whiteboardStorage.savePage(firstPage);
    await whiteboardStorage.savePage(secondPage);

    expect(await whiteboardStorage.loadNotebook(notebook.id)).toEqual(notebook);

    const loadedFirst = await whiteboardStorage.loadPage(notebook.id, 1);
    const loadedSecond = await whiteboardStorage.loadPage(notebook.id, 2);

    expect(loadedFirst?.name).toBe("Intro");
    expect(loadedFirst?.elements).toHaveLength(1);
    expect(loadedFirst?.elements[0].type).toBe("rectangle");
    expect(loadedSecond?.elements).toHaveLength(0);
    expect(await whiteboardStorage.loadPage(notebook.id, 3)).not.toBeNull();
    expect(
      (await whiteboardStorage.loadPage(notebook.id, 3))?.elements,
    ).toHaveLength(0);
    expect(
      await whiteboardStorage.getAllPagesPreview(notebook.id),
    ).toHaveLength(200);
  });

  it("isolates pages from different notebooks at the same page number", async () => {
    const first = createPageDoc("notebook-a", 1, { name: "A" });
    const second = createPageDoc("notebook-b", 1, { name: "B" });

    first.elements.push(rectangleElement());

    await whiteboardStorage.savePage(first);
    await whiteboardStorage.savePage(second);

    const loadedFirst = await whiteboardStorage.loadPage("notebook-a", 1);
    const loadedSecond = await whiteboardStorage.loadPage("notebook-b", 1);

    expect(loadedFirst?.name).toBe("A");
    expect(loadedFirst?.elements).toHaveLength(1);
    expect(loadedSecond?.name).toBe("B");
    expect(loadedSecond?.elements).toHaveLength(0);
  });

  it("overwrites existing notebook and page records", async () => {
    const notebook = createNotebookMeta({ title: "First" });
    const page = createPageDoc(notebook.id, 1, { name: "Draft" });

    await whiteboardStorage.saveNotebook(notebook);
    await whiteboardStorage.savePage(page);

    const renamedNotebook: NotebookMeta = {
      ...notebook,
      title: "Second",
    };
    const renamedPage: PageDoc = {
      ...page,
      name: "Final",
    };
    renamedPage.elements = [rectangleElement()];

    await whiteboardStorage.saveNotebook(renamedNotebook);
    await whiteboardStorage.savePage(renamedPage);

    expect((await whiteboardStorage.loadNotebook(notebook.id))?.title).toBe(
      "Second",
    );
    const loadedPage = await whiteboardStorage.loadPage(notebook.id, 1);
    expect(loadedPage?.name).toBe("Final");
    expect(loadedPage?.elements).toHaveLength(1);
  });

  it("returns null when no notebook has been stored", async () => {
    expect(await whiteboardStorage.loadNotebook("missing-notebook")).toBeNull();
  });

  it("seeds all pages when creating a notebook and tops up existing ones", async () => {
    const notebook = createNotebookMeta({ id: "seed-test", pageCount: 5 });

    await whiteboardStorage.saveNotebook(notebook);
    expect(
      await whiteboardStorage.getAllPagesPreview(notebook.id),
    ).toHaveLength(5);

    const partial = createPageDoc(notebook.id, 2, { name: "Kept" });
    partial.elements.push(rectangleElement());
    await whiteboardStorage.savePage(partial);

    const created = await whiteboardStorage.seedMissingPages(notebook.id, 5);
    expect(created).toBe(0);

    const createdMore = await whiteboardStorage.seedMissingPages(
      notebook.id,
      8,
    );
    expect(createdMore).toBe(3);

    const kept = await whiteboardStorage.loadPage(notebook.id, 2);
    expect(kept?.name).toBe("Kept");
    expect(kept?.elements).toHaveLength(1);
    expect(await whiteboardStorage.loadPage(notebook.id, 8)).not.toBeNull();
    expect(await whiteboardStorage.loadPage(notebook.id, 9)).toBeNull();
  });

  it("returns lightweight page summaries without elements", async () => {
    const notebook = createNotebookMeta({ id: "summary-test", pageCount: 3 });
    await whiteboardStorage.saveNotebook(notebook);

    const page = createPageDoc(notebook.id, 2, {
      name: "Notes",
      favorite: true,
    });
    page.elements.push(rectangleElement());
    await whiteboardStorage.savePage(page);

    const summaries = await whiteboardStorage.getPageSummaries(notebook.id);

    expect(summaries).toHaveLength(3);
    expect(summaries.map((row) => row.pageNumber)).toEqual([1, 2, 3]);
    expect(summaries[1]).toMatchObject({
      pageNumber: 2,
      name: "Notes",
      favorite: true,
      hasContent: true,
    });
    expect(summaries[0]).toMatchObject({
      pageNumber: 1,
      favorite: false,
      hasContent: false,
    });
    expect(summaries[0]).not.toHaveProperty("elements");
  });

  it("persists and loads page snapshots", async () => {
    const notebook = createNotebookMeta({ id: "snapshot-test", pageCount: 2 });
    await whiteboardStorage.saveNotebook(notebook);

    expect(await whiteboardStorage.getPageSnapshot(notebook.id, 1)).toBeNull();

    const snapshot = {
      schema: "excalibooks.snapshot" as const,
      version: 1 as const,
      notebookId: notebook.id,
      pageNumber: 1,
      svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      sourceUpdatedAt: "2026-01-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:01.000Z",
    };
    await whiteboardStorage.savePageSnapshot(snapshot);

    const loaded = await whiteboardStorage.getPageSnapshot(notebook.id, 1);
    expect(loaded).toEqual(snapshot);
    expect(await whiteboardStorage.getPageSnapshot(notebook.id, 2)).toBeNull();

    await whiteboardStorage.savePageSnapshot({
      ...snapshot,
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>',
      sourceUpdatedAt: "2026-01-02T00:00:00.000Z",
    });
    const updated = await whiteboardStorage.getPageSnapshot(notebook.id, 1);
    expect(updated?.sourceUpdatedAt).toBe("2026-01-02T00:00:00.000Z");
    expect(updated?.svg).toContain("rect");
  });

  it("round-trips a raster thumbnail data URL snapshot", async () => {
    const notebook = createNotebookMeta({
      id: "raster-snapshot-test",
      pageCount: 1,
    });
    await whiteboardStorage.saveNotebook(notebook);

    // Typical captureThumbnail output: data:image/png;base64,...
    const png = `data:image/png;base64,${"A".repeat(4096)}=`;
    const snapshot = {
      schema: "excalibooks.snapshot" as const,
      version: 1 as const,
      notebookId: notebook.id,
      pageNumber: 1,
      svg: png,
      sourceUpdatedAt: "2026-12-17T00:00:00.000Z",
      createdAt: "2026-12-17T00:00:01.000Z",
    };

    await whiteboardStorage.savePageSnapshot(snapshot);
    const loaded = await whiteboardStorage.getPageSnapshot(notebook.id, 1);

    expect(loaded?.svg.startsWith("data:image/png;base64,")).toBe(true);
    expect(loaded?.svg).toBe(png);
    expect(loaded?.svg.length).toBe(png.length);
  });

  it("persists assets and rejects unsupported schema versions", async () => {
    const bytes = new Uint8Array([1, 2, 3, 255]);
    await whiteboardStorage.putAsset(
      "asset-1",
      new Blob([bytes], { type: "image/png" }),
    );

    const asset = await whiteboardStorage.getAsset("asset-1");

    expect(asset).not.toBeNull();
    expect(asset?.type).toBe("image/png");
    expect(new Uint8Array(await (asset as Blob).arrayBuffer())).toEqual(bytes);
    expect(await whiteboardStorage.getAsset("missing")).toBeNull();

    await writeRaw(
      "meta",
      {
        schema: "excalibooks.notebook",
        version: 2,
      } as unknown as NotebookMeta,
      "bad-book",
    );
    await writeRaw(
      "pages",
      {
        schema: "excalibooks.page",
        version: 2,
      } as unknown as PageDoc,
      "bad-book:1",
    );

    expect(await whiteboardStorage.loadNotebook("bad-book")).toBeNull();
    expect(await whiteboardStorage.listNotebooks()).toHaveLength(0);
    expect(await whiteboardStorage.loadPage("bad-book", 1)).toBeNull();
  });

  it("isolates notebook metadata by id", async () => {
    const first = createNotebookMeta({
      id: "meta-a",
      title: "A",
      pageCount: 1,
    });
    const second = createNotebookMeta({
      id: "meta-b",
      title: "B",
      pageCount: 1,
    });

    await whiteboardStorage.saveNotebook(first);
    await whiteboardStorage.saveNotebook(second);

    expect((await whiteboardStorage.loadNotebook("meta-a"))?.title).toBe("A");
    expect((await whiteboardStorage.loadNotebook("meta-b"))?.title).toBe("B");
    expect(await whiteboardStorage.loadNotebook("meta-c")).toBeNull();
  });

  it("lists notebooks newest first and skips invalid records", async () => {
    const older = createNotebookMeta({
      id: "older",
      pageCount: 1,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    const newer = createNotebookMeta({
      id: "newer",
      pageCount: 1,
      updatedAt: "2026-06-01T00:00:00.000Z",
    });

    await whiteboardStorage.saveNotebook(older);
    await whiteboardStorage.saveNotebook(newer);
    await writeRaw(
      "meta",
      { schema: "excalibooks.notebook", version: 2 },
      "invalid",
    );

    const listed = await whiteboardStorage.listNotebooks();
    expect(listed.map((notebook) => notebook.id)).toEqual(["newer", "older"]);
  });

  it("re-keys legacy single-notebook records on save", async () => {
    const legacy = createNotebookMeta({ title: "Legacy", pageCount: 1 });
    await writeRaw("meta", legacy, "notebook");

    const listed = await whiteboardStorage.listNotebooks();
    expect(listed.map((notebook) => notebook.id)).toEqual([legacy.id]);

    await whiteboardStorage.saveNotebook({ ...legacy, pagesSeeded: true });

    expect(await readRaw("meta", "notebook")).toBeUndefined();
    expect((await whiteboardStorage.loadNotebook(legacy.id))?.title).toBe(
      "Legacy",
    );
  });

  it("records an asset MIME fallback when the blob has no type", async () => {
    const bytes = new Uint8Array([9, 8, 7]);
    const blob = new Blob([bytes]);

    await whiteboardStorage.putAsset("asset-without-type", blob);

    const record = (await readRaw(
      "assets",
      "asset-without-type",
    )) as AssetRecord;

    expect(record.id).toBe("asset-without-type");
    expect(record.mimeType).toBe("application/octet-stream");
    expect(record.blob.type).toBe("");
    expect(new Uint8Array(await record.blob.arrayBuffer())).toEqual(bytes);
    expect(new Date(record.createdAt).toISOString()).toBe(record.createdAt);
  });
});
