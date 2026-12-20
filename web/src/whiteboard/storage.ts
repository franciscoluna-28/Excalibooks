import { type DBSchema, type IDBPDatabase, openDB } from "idb";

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

interface WhiteboardDB extends DBSchema {
  meta: { key: string; value: NotebookMeta };
  pages: { key: string; value: PageDoc };
  assets: { key: string; value: AssetRecord };
  snapshots: { key: string; value: PageSnapshot };
}

const STORES = [META_STORE, PAGE_STORE, ASSET_STORE, SNAPSHOT_STORE] as const;

let dbPromise: Promise<IDBPDatabase<WhiteboardDB>> | null = null;

function openDatabase(): Promise<IDBPDatabase<WhiteboardDB>> {
  if (!dbPromise) {
    dbPromise = openDB<WhiteboardDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        for (const store of STORES) {
          if (!db.objectStoreNames.contains(store)) {
            db.createObjectStore(store);
          }
        }
      },
    });
  }
  return dbPromise;
}

function pageKey(notebookId: string, pageNumber: number): string {
  return `${notebookId}:${pageNumber}`;
}

function isNotebook(
  value: NotebookMeta | null | undefined,
): value is NotebookMeta {
  return (
    value != null &&
    value.schema === "excalibooks.notebook" &&
    value.version === 1
  );
}

function isPage(value: PageDoc | null | undefined): value is PageDoc {
  return (
    value != null && value.schema === "excalibooks.page" && value.version === 1
  );
}

function isSnapshot(
  value: PageSnapshot | null | undefined,
): value is PageSnapshot {
  return (
    value != null &&
    value.schema === "excalibooks.snapshot" &&
    value.version === 1
  );
}

export class IndexedDbStorage implements WhiteboardStorage {
  async listNotebooks(): Promise<NotebookMeta[]> {
    const db = await openDatabase();
    const notebooks = (await db.getAll(META_STORE)).filter(isNotebook);
    notebooks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return notebooks;
  }

  async loadNotebook(notebookId: string): Promise<NotebookMeta | null> {
    const db = await openDatabase();
    const value = await db.get(META_STORE, notebookId);
    return isNotebook(value) ? value : null;
  }

  async createNotebook(meta: NotebookMeta): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(META_STORE, "readwrite");
    await tx.store.put(meta, meta.id);
    if (meta.id !== LEGACY_NOTEBOOK_KEY) {
      await tx.store.delete(LEGACY_NOTEBOOK_KEY);
    }
    await tx.done;

    await this.seedMissingPages(meta.id, meta.pageCount);
  }

  async saveNotebook(meta: NotebookMeta): Promise<void> {
    const db = await openDatabase();
    const existing = await db.get(META_STORE, meta.id);

    const tx = db.transaction(META_STORE, "readwrite");
    await tx.store.put(meta, meta.id);
    if (meta.id !== LEGACY_NOTEBOOK_KEY) {
      await tx.store.delete(LEGACY_NOTEBOOK_KEY);
    }
    await tx.done;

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

    const present = new Set<number>();
    for await (const cursor of tx.store.iterate()) {
      const page = cursor.value;
      if (isPage(page) && page.notebookId === notebookId) {
        present.add(page.pageNumber);
      }
    }

    let created = 0;
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      if (!present.has(pageNumber)) {
        await tx.store.put(
          createPageDoc(notebookId, pageNumber),
          pageKey(notebookId, pageNumber),
        );
        created++;
      }
    }

    await tx.done;
    return created;
  }

  async loadPage(
    notebookId: string,
    pageNumber: number,
  ): Promise<PageDoc | null> {
    const db = await openDatabase();
    const value = await db.get(PAGE_STORE, pageKey(notebookId, pageNumber));
    return isPage(value) ? value : null;
  }

  async savePage(page: PageDoc): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(PAGE_STORE, "readwrite");
    await tx.store.put(page, pageKey(page.notebookId, page.pageNumber));
    await tx.done;
  }

  async putAsset(id: string, blob: Blob): Promise<void> {
    const db = await openDatabase();
    const record: AssetRecord = {
      id,
      blob,
      mimeType: blob.type || "application/octet-stream",
      createdAt: new Date().toISOString(),
    };
    const tx = db.transaction(ASSET_STORE, "readwrite");
    await tx.store.put(record, id);
    await tx.done;
  }

  async getAsset(id: string): Promise<Blob | null> {
    const db = await openDatabase();
    const value = await db.get(ASSET_STORE, id);
    return value?.blob ?? null;
  }

  async getAllPagesPreview(notebookId: string): Promise<PageDoc[]> {
    const db = await openDatabase();
    const pages = await db.getAll(PAGE_STORE);
    return pages.filter(
      (page) => isPage(page) && page.notebookId === notebookId,
    );
  }

  async getPageSummaries(notebookId: string): Promise<PageSummary[]> {
    const db = await openDatabase();
    const pages = await db.getAll(PAGE_STORE);
    const summaries: PageSummary[] = [];

    for (const page of pages) {
      if (isPage(page) && page.notebookId === notebookId) {
        summaries.push({
          pageNumber: page.pageNumber,
          name: page.name,
          favorite: page.favorite === true,
          hasContent: page.elements.length > 0,
          updatedAt: page.updatedAt,
        });
      }
    }

    summaries.sort((a, b) => a.pageNumber - b.pageNumber);
    return summaries;
  }

  async savePageSnapshot(snapshot: PageSnapshot): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
    await tx.store.put(
      snapshot,
      pageKey(snapshot.notebookId, snapshot.pageNumber),
    );
    await tx.done;
  }

  async getPageSnapshot(
    notebookId: string,
    pageNumber: number,
  ): Promise<PageSnapshot | null> {
    const db = await openDatabase();
    const value = await db.get(SNAPSHOT_STORE, pageKey(notebookId, pageNumber));
    return isSnapshot(value) ? value : null;
  }
}

export const whiteboardStorage = new IndexedDbStorage();
