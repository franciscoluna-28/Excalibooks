import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import {
  createElementBase,
  createNotebookMeta,
  createPageDoc,
} from "@/whiteboard/defaults";
import { whiteboardStorage } from "@/whiteboard/storage";
import type { NotebookMeta, PageDoc, SceneElement } from "@/whiteboard/types";

const DB_NAME = "excalibooks-whiteboard";
const STORES = ["meta", "pages", "assets"] as const;

function openRawDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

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
  store: "meta" | "pages",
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

    expect(await whiteboardStorage.loadNotebook()).toEqual(notebook);

    const loadedFirst = await whiteboardStorage.loadPage(notebook.id, 1);
    const loadedSecond = await whiteboardStorage.loadPage(notebook.id, 2);

    expect(loadedFirst?.name).toBe("Intro");
    expect(loadedFirst?.elements).toHaveLength(1);
    expect(loadedFirst?.elements[0].type).toBe("rectangle");
    expect(loadedSecond?.elements).toHaveLength(0);
    expect(await whiteboardStorage.loadPage(notebook.id, 3)).toBeNull();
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
      "notebook",
    );
    await writeRaw(
      "pages",
      {
        schema: "excalibooks.page",
        version: 2,
      } as unknown as PageDoc,
      "bad-book:1",
    );

    expect(await whiteboardStorage.loadNotebook()).toBeNull();
    expect(await whiteboardStorage.loadPage("bad-book", 1)).toBeNull();
  });
});
