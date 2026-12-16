import { createPageDoc } from "./defaults";
import type {
  AssetRecord,
  NotebookMeta,
  PageDoc,
  PageSnapshot,
  PageSummary,
  WhiteboardStorage,
} from "./types";

const DB_NAME = "excalibooks-whiteboard";
const DB_VERSION = 2;
const META_STORE = "meta";
const PAGE_STORE = "pages";
const ASSET_STORE = "assets";
const SNAPSHOT_STORE = "snapshots";
const LEGACY_NOTEBOOK_KEY = "notebook";

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
      if (!db.objectStoreNames.contains(PAGE_STORE)) {
        db.createObjectStore(PAGE_STORE);
      }
      if (!db.objectStoreNames.contains(ASSET_STORE)) {
        db.createObjectStore(ASSET_STORE);
      }
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Could not open IndexedDB"));
  });

  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function pageKey(notebookId: string, pageNumber: number): string {
  return `${notebookId}:${pageNumber}`;
}

export class IndexedDbStorage implements WhiteboardStorage {
  async listNotebooks(): Promise<NotebookMeta[]> {
    const db = await openDatabase();
    const tx = db.transaction(META_STORE, "readonly");
    const store = tx.objectStore(META_STORE);
    const notebooks: NotebookMeta[] = [];

    return new Promise((resolve, reject) => {
      const request = store.openCursor();
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result;
        if (cursor) {
          const value = cursor.value as NotebookMeta;
          if (
            value &&
            value.schema === "excalibooks.notebook" &&
            value.version === 1
          ) {
            notebooks.push(value);
          }
          cursor.continue();
        } else {
          notebooks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
          resolve(notebooks);
        }
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to retrieve notebooks"));
    });
  }

  async loadNotebook(notebookId: string): Promise<NotebookMeta | null> {
    const db = await openDatabase();
    const tx = db.transaction(META_STORE, "readonly");
    const value = await requestToPromise(
      tx.objectStore(META_STORE).get(notebookId),
    );
    if (!value) {
      return null;
    }
    const meta = value as NotebookMeta;
    return meta.schema === "excalibooks.notebook" && meta.version === 1
      ? meta
      : null;
  }

  async saveNotebook(meta: NotebookMeta): Promise<void> {
    const db = await openDatabase();
    const existingTx = db.transaction(META_STORE, "readonly");
    const existing = await requestToPromise(
      existingTx.objectStore(META_STORE).get(meta.id),
    );

    const tx = db.transaction(META_STORE, "readwrite");
    const store = tx.objectStore(META_STORE);
    await requestToPromise(store.put(meta, meta.id));
    if (meta.id !== LEGACY_NOTEBOOK_KEY) {
      await requestToPromise(store.delete(LEGACY_NOTEBOOK_KEY));
    }

    if (!existing) {
      await this.seedMissingPages(meta.id, meta.pageCount);
    }
  }

  async seedMissingPages(
    notebookId: string,
    pageCount: number,
  ): Promise<number> {
    const db = await openDatabase();
    const tx = db.transaction(PAGE_STORE, "readwrite");
    const store = tx.objectStore(PAGE_STORE);

    const existingNumbers = await new Promise<number[]>((resolve, reject) => {
      const numbers: number[] = [];
      const request = store.openCursor();
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result;
        if (cursor) {
          const page = cursor.value as PageDoc;
          if (
            page.schema === "excalibooks.page" &&
            page.version === 1 &&
            page.notebookId === notebookId
          ) {
            numbers.push(page.pageNumber);
          }
          cursor.continue();
        } else {
          resolve(numbers);
        }
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to scan pages"));
    });

    const present = new Set(existingNumbers);
    let created = 0;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      if (!present.has(pageNumber)) {
        store.put(
          createPageDoc(notebookId, pageNumber),
          pageKey(notebookId, pageNumber),
        );
        created++;
      }
    }

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to seed pages"));
      tx.onabort = () => reject(tx.error ?? new Error("Failed to seed pages"));
    });

    return created;
  }

  async loadPage(
    notebookId: string,
    pageNumber: number,
  ): Promise<PageDoc | null> {
    const db = await openDatabase();
    const tx = db.transaction(PAGE_STORE, "readonly");
    const value = await requestToPromise(
      tx.objectStore(PAGE_STORE).get(pageKey(notebookId, pageNumber)),
    );
    if (!value) {
      return null;
    }
    const page = value as PageDoc;
    return page.schema === "excalibooks.page" && page.version === 1
      ? page
      : null;
  }

  async savePage(page: PageDoc): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(PAGE_STORE, "readwrite");
    await requestToPromise(
      tx
        .objectStore(PAGE_STORE)
        .put(page, pageKey(page.notebookId, page.pageNumber)),
    );
  }

  async putAsset(id: string, blob: Blob): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(ASSET_STORE, "readwrite");
    const record: AssetRecord = {
      id,
      blob,
      mimeType: blob.type || "application/octet-stream",
      createdAt: new Date().toISOString(),
    };
    await requestToPromise(tx.objectStore(ASSET_STORE).put(record, id));
  }

  async getAsset(id: string): Promise<Blob | null> {
    const db = await openDatabase();
    const tx = db.transaction(ASSET_STORE, "readonly");
    const value = await requestToPromise(tx.objectStore(ASSET_STORE).get(id));
    return (value as AssetRecord | undefined)?.blob ?? null;
  }

  async getAllPagesPreview(notebookId: string): Promise<PageDoc[]> {
    const db = await openDatabase();
    const tx = db.transaction(PAGE_STORE, "readonly");
    const store = tx.objectStore(PAGE_STORE);
    const pages: PageDoc[] = [];

    return new Promise((resolve, reject) => {
      const request = store.openCursor();
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result;
        if (cursor) {
          const page = cursor.value as PageDoc;
          if (
            page.schema === "excalibooks.page" &&
            page.version === 1 &&
            page.notebookId === notebookId
          ) {
            pages.push(page);
          }
          cursor.continue();
        } else {
          resolve(pages);
        }
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to retrieve pages"));
    });
  }

  async getPageSummaries(notebookId: string): Promise<PageSummary[]> {
    const db = await openDatabase();
    const tx = db.transaction(PAGE_STORE, "readonly");
    const store = tx.objectStore(PAGE_STORE);
    const summaries: PageSummary[] = [];

    return new Promise((resolve, reject) => {
      const request = store.openCursor();
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result;
        if (cursor) {
          const page = cursor.value as PageDoc;
          if (
            page.schema === "excalibooks.page" &&
            page.version === 1 &&
            page.notebookId === notebookId
          ) {
            summaries.push({
              pageNumber: page.pageNumber,
              name: page.name,
              favorite: page.favorite === true,
              hasContent: page.elements.length > 0,
              updatedAt: page.updatedAt,
            });
          }
          cursor.continue();
        } else {
          summaries.sort((a, b) => a.pageNumber - b.pageNumber);
          resolve(summaries);
        }
      };
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to retrieve page summaries"));
    });
  }

  async savePageSnapshot(snapshot: PageSnapshot): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
    await requestToPromise(
      tx
        .objectStore(SNAPSHOT_STORE)
        .put(snapshot, pageKey(snapshot.notebookId, snapshot.pageNumber)),
    );
  }

  async getPageSnapshot(
    notebookId: string,
    pageNumber: number,
  ): Promise<PageSnapshot | null> {
    const db = await openDatabase();
    const tx = db.transaction(SNAPSHOT_STORE, "readonly");
    const value = await requestToPromise(
      tx.objectStore(SNAPSHOT_STORE).get(pageKey(notebookId, pageNumber)),
    );
    if (!value) {
      return null;
    }
    const snapshot = value as PageSnapshot;
    return snapshot.schema === "excalibooks.snapshot" && snapshot.version === 1
      ? snapshot
      : null;
  }
}

export const whiteboardStorage = new IndexedDbStorage();
