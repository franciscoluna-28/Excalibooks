import type {
  AssetRecord,
  NotebookMeta,
  PageDoc,
  WhiteboardStorage,
} from "./types";

const DB_NAME = "excalibooks-whiteboard";
const DB_VERSION = 1;
const META_STORE = "meta";
const PAGE_STORE = "pages";
const ASSET_STORE = "assets";
const NOTEBOOK_KEY = "notebook";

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
  async loadNotebook(): Promise<NotebookMeta | null> {
    const db = await openDatabase();
    const tx = db.transaction(META_STORE, "readonly");
    const value = await requestToPromise(
      tx.objectStore(META_STORE).get(NOTEBOOK_KEY),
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
    const tx = db.transaction(META_STORE, "readwrite");
    await requestToPromise(tx.objectStore(META_STORE).put(meta, NOTEBOOK_KEY));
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
}

export const whiteboardStorage = new IndexedDbStorage();
