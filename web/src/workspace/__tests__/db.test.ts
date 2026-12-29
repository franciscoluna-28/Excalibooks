import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import {
  createElementBase,
  createNotebookMeta,
  createPageDoc,
} from "@/whiteboard/defaults";
import type {
  NotebookMeta,
  PageSnapshot,
  SceneElement,
} from "@/whiteboard/types";
import { WHITEBOARD_DB_NAME, workspaceDb } from "@/workspace/db";

const V2_STORES = ["meta", "pages", "assets", "snapshots"] as const;

function imageElement(assetId: string): SceneElement {
  return {
    ...createElementBase("image", { x: 1, y: 2, width: 3, height: 4 }),
    type: "image",
    assetId,
    naturalWidth: 3,
    naturalHeight: 4,
  };
}

function rectangleElement(): SceneElement {
  return {
    ...createElementBase("rectangle", { x: 1, y: 2, width: 3, height: 4 }),
    type: "rectangle",
    radius: 0,
  };
}

function openV2(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WHITEBOARD_DB_NAME, 2);
    request.onupgradeneeded = () => {
      for (const store of V2_STORES) {
        if (!request.result.objectStoreNames.contains(store)) {
          request.result.createObjectStore(store);
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open v2 fixture"));
  });
}

async function putV2(
  store: (typeof V2_STORES)[number],
  key: IDBValidKey,
  value: unknown,
): Promise<void> {
  const database = await openV2();
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(store, "readwrite");
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("Could not write v2 fixture"));
  });
  database.close();
}

async function inspectV3(): Promise<{
  version: number;
  stores: string[];
}> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WHITEBOARD_DB_NAME);
    request.onsuccess = () => {
      const database = request.result;
      const stores = [...database.objectStoreNames];
      const version = database.version;
      database.close();
      resolve({ version, stores });
    };
    request.onerror = () =>
      reject(request.error ?? new Error("Could not inspect v3 database"));
  });
}

describe("workspace database", () => {
  beforeEach(async () => {
    await workspaceDb.deleteDatabase();
  });

  it("migrates v2 notebooks, meaningful pages, snapshots, and owned assets", async () => {
    const legacy: NotebookMeta & { pagesSeeded: true } = {
      ...createNotebookMeta({
        id: "legacy-book",
        title: "Legacy",
        pageCount: 3,
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
      pagesSeeded: true,
    };
    const kept: NotebookMeta & { pagesSeeded: true } = {
      ...createNotebookMeta({
        id: "kept-book",
        title: "Kept",
        pageCount: 2,
        updatedAt: "2026-02-01T00:00:00.000Z",
      }),
      pagesSeeded: true,
    };
    const legacyPage = createPageDoc("legacy-book", 1, {
      name: "Cover",
    });
    legacyPage.elements.push(rectangleElement(), imageElement("shared"));
    const blankSeed = createPageDoc("legacy-book", 2);
    const favoritePage = createPageDoc("legacy-book", 3, {
      favorite: true,
    });
    const keptPage = createPageDoc("kept-book", 1);
    keptPage.elements.push(imageElement("shared"), imageElement("exclusive"));
    const snapshot: PageSnapshot = {
      schema: "excalibooks.snapshot",
      version: 1,
      notebookId: "legacy-book",
      pageNumber: 1,
      svg: "<svg />",
      sourceUpdatedAt: legacyPage.updatedAt,
      createdAt: legacyPage.updatedAt,
    };

    await putV2("meta", "notebook", legacy);
    await putV2("meta", "kept-book", kept);
    await putV2("pages", "legacy-book:1", legacyPage);
    await putV2("pages", "legacy-book:2", blankSeed);
    await putV2("pages", "legacy-book:3", favoritePage);
    await putV2("pages", "kept-book:1", keptPage);
    await putV2("snapshots", "legacy-book:1", snapshot);
    await putV2("assets", "shared", {
      id: "shared",
      blob: new Blob(["shared"]),
      mimeType: "",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await putV2("assets", "exclusive", {
      id: "exclusive",
      blob: new Blob(["exclusive"]),
      mimeType: "image/png",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await putV2("assets", "orphan", {
      id: "orphan",
      blob: new Blob(["orphan"]),
      mimeType: "",
      createdAt: "2026-01-01T00:00:00.000Z",
    });

    const notebooks = await workspaceDb.listNotebooks();
    expect(notebooks.map((notebook) => notebook.id)).toEqual([
      "kept-book",
      "legacy-book",
    ]);
    expect(notebooks.every((notebook) => !("pagesSeeded" in notebook))).toBe(
      true,
    );

    const migratedLegacy = await workspaceDb.getNotebook("legacy-book");
    expect(migratedLegacy?.title).toBe("Legacy");

    const page1 = await workspaceDb.loadPage("legacy-book", 1);
    expect(page1?.name).toBe("Cover");
    expect(page1?.elements).toHaveLength(2);
    expect(await workspaceDb.loadPage("legacy-book", 2)).toBeNull();

    const summaries = await workspaceDb.loadPageSummaries(
      migratedLegacy as NonNullable<typeof migratedLegacy>,
    );
    expect(summaries).toHaveLength(3);
    expect(summaries[0]).toMatchObject({
      pageNumber: 1,
      name: "Cover",
      hasContent: true,
    });
    expect(summaries[1]).toMatchObject({
      pageNumber: 2,
      favorite: false,
      hasContent: false,
    });
    expect(summaries[2]).toMatchObject({
      pageNumber: 3,
      favorite: true,
    });

    expect(await workspaceDb.loadSnapshots("legacy-book", 3)).toEqual({
      1: "<svg />",
    });
    expect(await workspaceDb.getAsset("legacy-book", "shared")).not.toBeNull();
    expect(await workspaceDb.getAsset("kept-book", "shared")).not.toBeNull();
    expect(await workspaceDb.getAsset("kept-book", "exclusive")).not.toBeNull();
    expect(await workspaceDb.getAsset("legacy-book", "exclusive")).toBeNull();
    expect(await workspaceDb.getAsset("legacy-book", "orphan")).toBeNull();

    const info = await inspectV3();
    expect(info.version).toBe(3);
    expect(info.stores.sort()).toEqual([
      "notebookAssets",
      "notebooks",
      "pageDocs",
      "pageSnapshots",
    ]);
  });

  it("keeps missing pages virtual and reads without writing", async () => {
    const notebook = createNotebookMeta({
      id: "virtual",
      pageCount: 4,
    });
    await workspaceDb.saveWorkspaceChanges({ notebooks: [notebook] });

    const spread = await workspaceDb.loadSpread(notebook);
    expect(spread[1].elements).toHaveLength(0);
    expect(spread[2].elements).toHaveLength(0);
    expect(await workspaceDb.loadPage("virtual", 1)).toBeNull();

    const summaries = await workspaceDb.loadPageSummaries(notebook);
    expect(summaries).toHaveLength(4);
    expect(summaries.every((row) => row.updatedAt === "")).toBe(true);
  });

  it("deletes a page, shifts later records, and keeps shared assets", async () => {
    const notebook = createNotebookMeta({
      id: "page-delete-book",
      pageCount: 4,
    });
    const page1 = createPageDoc("page-delete-book", 1, { name: "First" });
    const page2 = createPageDoc("page-delete-book", 2, { name: "Second" });
    page2.elements.push(imageElement("exclusive"), imageElement("shared"));
    const page3 = createPageDoc("page-delete-book", 3, { name: "Third" });
    page3.elements.push(imageElement("shared"));
    const snapshot2: PageSnapshot = {
      schema: "excalibooks.snapshot",
      version: 1,
      notebookId: "page-delete-book",
      pageNumber: 2,
      svg: '<svg data-page="2" />',
      sourceUpdatedAt: page2.updatedAt,
      createdAt: page2.updatedAt,
    };
    const snapshot3: PageSnapshot = {
      ...snapshot2,
      pageNumber: 3,
      svg: '<svg data-page="3" />',
    };

    await workspaceDb.saveWorkspaceChanges({
      notebooks: [notebook],
      pages: [page1, page2, page3],
    });
    await workspaceDb.saveAsset(
      "page-delete-book",
      "exclusive",
      new Blob(["one"]),
    );
    await workspaceDb.saveAsset(
      "page-delete-book",
      "shared",
      new Blob(["shared"]),
    );
    await workspaceDb.saveSnapshot(snapshot2);
    await workspaceDb.saveSnapshot(snapshot3);

    const updated = {
      ...notebook,
      pageCount: 3,
      activePageNumber: 1,
      spreadIndex: 0,
    };
    await workspaceDb.deletePage(notebook.id, 2, updated);

    expect((await workspaceDb.getNotebook(notebook.id))?.pageCount).toBe(3);
    expect((await workspaceDb.loadPage(notebook.id, 1))?.name).toBe("First");
    expect((await workspaceDb.loadPage(notebook.id, 2))?.name).toBe("Third");
    expect(await workspaceDb.loadPage(notebook.id, 3)).toBeNull();
    expect(await workspaceDb.loadSnapshots(notebook.id, 3)).toEqual({
      2: snapshot3.svg,
    });
    expect(await workspaceDb.getAsset(notebook.id, "exclusive")).toBeNull();
    expect(await workspaceDb.getAsset(notebook.id, "shared")).not.toBeNull();
    const summaries = await workspaceDb.loadPageSummaries(updated);
    expect(summaries.map((row) => row.name)).toEqual([
      "First",
      "Third",
      undefined,
    ]);
  });

  it("deletes only records owned by a notebook", async () => {
    const removed = createNotebookMeta({
      id: "remove-book",
      pageCount: 1,
    });
    const kept = createNotebookMeta({
      id: "kept-book",
      pageCount: 1,
    });
    const removedPage = createPageDoc("remove-book", 1);
    removedPage.elements.push(imageElement("asset"));
    const keptPage = createPageDoc("kept-book", 1);
    keptPage.elements.push(imageElement("asset"));
    const snapshot: PageSnapshot = {
      schema: "excalibooks.snapshot",
      version: 1,
      notebookId: "remove-book",
      pageNumber: 1,
      svg: "<svg />",
      sourceUpdatedAt: removedPage.updatedAt,
      createdAt: removedPage.updatedAt,
    };

    await workspaceDb.saveWorkspaceChanges({
      notebooks: [removed, kept],
      pages: [removedPage, keptPage],
    });
    await workspaceDb.saveSnapshot(snapshot);
    await workspaceDb.saveAsset("remove-book", "asset", new Blob(["removed"]));
    await workspaceDb.saveAsset("kept-book", "asset", new Blob(["kept"]));

    await workspaceDb.deleteNotebook("remove-book");

    expect(await workspaceDb.getNotebook("remove-book")).toBeNull();
    expect(await workspaceDb.loadPage("remove-book", 1)).toBeNull();
    expect(await workspaceDb.loadSnapshots("remove-book", 1)).toEqual({});
    expect(await workspaceDb.getAsset("remove-book", "asset")).toBeNull();
    expect(await workspaceDb.getNotebook("kept-book")).not.toBeNull();
    expect(await workspaceDb.loadPage("kept-book", 1)).not.toBeNull();
    expect(await workspaceDb.getAsset("kept-book", "asset")).not.toBeNull();
  });
});
