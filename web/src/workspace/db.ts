import {
  type DBSchema,
  deleteDB,
  type IDBPDatabase,
  openDB,
  unwrap,
} from "idb";
import { createPageDoc, spreadPageNumbers } from "@/whiteboard/defaults";
import { dedupeElementsById, getPageContentText } from "@/whiteboard/elements";
import type {
  AssetRecord,
  NotebookMeta,
  PageDoc,
  PageSnapshot,
  PageSummary,
} from "@/whiteboard/types";

export const WHITEBOARD_DB_NAME = "excalibooks-whiteboard";
const DB_VERSION = 3;
const THUMBNAIL_LIMIT = 60;

const NOTEBOOKS = "notebooks";
const PAGES = "pageDocs";
const SNAPSHOTS = "pageSnapshots";
const ASSETS = "notebookAssets";
const LEGACY_STORES = ["meta", "pages", "assets", "snapshots"] as const;
const LEGACY_NOTEBOOK_KEY = "notebook";

type PageKey = [notebookId: string, pageNumber: number];
type AssetKey = [notebookId: string, assetId: string];

interface WhiteboardDB extends DBSchema {
  notebooks: { key: string; value: NotebookMeta };
  pageDocs: { key: PageKey; value: PageDoc };
  pageSnapshots: { key: PageKey; value: PageSnapshot };
  notebookAssets: { key: AssetKey; value: AssetRecord };
}

interface LegacyRead {
  keys: IDBValidKey[];
  values: unknown[];
}

function isNotebook(value: unknown): value is NotebookMeta {
  const candidate = value as Partial<NotebookMeta> | null;
  return (
    candidate != null &&
    candidate.schema === "excalibooks.notebook" &&
    candidate.version === 1 &&
    typeof candidate.id === "string" &&
    typeof candidate.title === "string" &&
    typeof candidate.pageCount === "number" &&
    typeof candidate.spreadIndex === "number" &&
    typeof candidate.activePageNumber === "number"
  );
}

function isPage(value: unknown): value is PageDoc {
  const candidate = value as Partial<PageDoc> | null;
  return (
    candidate != null &&
    candidate.schema === "excalibooks.page" &&
    candidate.version === 1 &&
    typeof candidate.notebookId === "string" &&
    typeof candidate.pageNumber === "number" &&
    Array.isArray(candidate.elements)
  );
}

function isSnapshot(value: unknown): value is PageSnapshot {
  const candidate = value as Partial<PageSnapshot> | null;
  return (
    candidate != null &&
    candidate.schema === "excalibooks.snapshot" &&
    candidate.version === 1 &&
    typeof candidate.notebookId === "string" &&
    typeof candidate.pageNumber === "number" &&
    typeof candidate.svg === "string"
  );
}

function normalizeNotebook(notebook: NotebookMeta): NotebookMeta {
  const { pagesSeeded: _pagesSeeded, ...clean } = notebook as NotebookMeta & {
    pagesSeeded?: true;
  };
  return clean;
}

function createV3Stores(db: IDBPDatabase<WhiteboardDB>): void {
  if (!db.objectStoreNames.contains(NOTEBOOKS)) {
    db.createObjectStore(NOTEBOOKS, { keyPath: "id" });
  }
  if (!db.objectStoreNames.contains(PAGES)) {
    db.createObjectStore(PAGES, { keyPath: ["notebookId", "pageNumber"] });
  }
  if (!db.objectStoreNames.contains(SNAPSHOTS)) {
    db.createObjectStore(SNAPSHOTS, {
      keyPath: ["notebookId", "pageNumber"],
    });
  }
  if (!db.objectStoreNames.contains(ASSETS)) {
    db.createObjectStore(ASSETS, { keyPath: ["notebookId", "id"] });
  }
}

function completeLegacyMigration(
  rawTx: IDBTransaction,
  reads: Record<string, LegacyRead>,
): void {
  try {
    const notebooks = new Map<string, NotebookMeta>();
    const metaPairs = reads.meta
      ? reads.meta.keys.map(
          (key, index) => [key, reads.meta.values[index]] as const,
        )
      : [];

    for (const [key, value] of metaPairs) {
      if (key !== LEGACY_NOTEBOOK_KEY && isNotebook(value)) {
        notebooks.set(value.id, normalizeNotebook(value));
      }
    }
    for (const [key, value] of metaPairs) {
      if (key === LEGACY_NOTEBOOK_KEY && isNotebook(value)) {
        if (!notebooks.has(value.id)) {
          notebooks.set(value.id, normalizeNotebook(value));
        }
      }
    }

    const notebookIds = new Set(notebooks.keys());
    const pages: PageDoc[] = [];
    const assetOwners = new Map<string, Set<string>>();

    for (const value of reads.pages?.values ?? []) {
      if (!isPage(value) || !notebookIds.has(value.notebookId)) {
        continue;
      }
      pages.push(value);
      for (const element of value.elements) {
        if (element.type !== "image") {
          continue;
        }
        const owners = assetOwners.get(element.assetId) ?? new Set<string>();
        owners.add(value.notebookId);
        assetOwners.set(element.assetId, owners);
      }
    }

    const persistedPages = pages.filter(
      (page) =>
        page.elements.length > 0 ||
        Boolean(page.name) ||
        page.favorite === true,
    );
    const snapshots = (reads.snapshots?.values ?? []).filter(
      (value): value is PageSnapshot =>
        isSnapshot(value) && notebookIds.has(value.notebookId),
    );

    const assetsById = new Map<string, AssetRecord>();
    for (const value of reads.assets?.values ?? []) {
      const asset = value as Partial<AssetRecord> | null;
      if (
        !asset ||
        typeof asset.id !== "string" ||
        !(asset.blob instanceof Blob)
      ) {
        continue;
      }
      assetsById.set(asset.id, {
        notebookId: "",
        id: asset.id,
        blob: asset.blob,
        mimeType:
          typeof asset.mimeType === "string"
            ? asset.mimeType
            : asset.blob.type || "application/octet-stream",
        createdAt:
          typeof asset.createdAt === "string"
            ? asset.createdAt
            : new Date().toISOString(),
      });
    }

    for (const notebook of notebooks.values()) {
      rawTx.objectStore(NOTEBOOKS).put(notebook);
    }
    for (const page of persistedPages) {
      rawTx.objectStore(PAGES).put(page);
    }
    for (const snapshot of snapshots) {
      rawTx.objectStore(SNAPSHOTS).put(snapshot);
    }
    for (const [assetId, owners] of assetOwners) {
      const asset = assetsById.get(assetId);
      if (!asset) {
        continue;
      }
      for (const notebookId of owners) {
        rawTx.objectStore(ASSETS).put({ ...asset, notebookId });
      }
    }

    for (const storeName of LEGACY_STORES) {
      if (rawTx.db.objectStoreNames.contains(storeName)) {
        rawTx.db.deleteObjectStore(storeName);
      }
    }
  } catch (error) {
    rawTx.abort();
    throw error;
  }
}

function migrateLegacyStores(rawTx: IDBTransaction): void {
  const existing = LEGACY_STORES.filter((name) =>
    rawTx.db.objectStoreNames.contains(name),
  );
  if (existing.length === 0) {
    return;
  }

  const reads: Record<string, LegacyRead> = {};
  let pending = existing.length * 2;

  const completeWhenReady = () => {
    if (pending === 0) {
      completeLegacyMigration(rawTx, reads);
    }
  };

  for (const name of existing) {
    const read: LegacyRead = { keys: [], values: [] };
    reads[name] = read;
    const store = rawTx.objectStore(name);

    const keysRequest = store.getAllKeys();
    keysRequest.onsuccess = () => {
      read.keys = keysRequest.result;
      pending -= 1;
      completeWhenReady();
    };
    keysRequest.onerror = () => rawTx.abort();

    const valuesRequest = store.getAll();
    valuesRequest.onsuccess = () => {
      read.values = valuesRequest.result;
      pending -= 1;
      completeWhenReady();
    };
    valuesRequest.onerror = () => rawTx.abort();
  }
}

function pageRange(notebookId: string): IDBKeyRange {
  return IDBKeyRange.bound(
    [notebookId, 0],
    [notebookId, Number.MAX_SAFE_INTEGER],
  );
}

function assetRange(notebookId: string): IDBKeyRange {
  return IDBKeyRange.bound([notebookId, ""], [notebookId, "\uffff"]);
}

function normalizeLoadedPage(
  notebook: NotebookMeta,
  pageNumber: number,
  page: PageDoc | undefined,
): PageDoc {
  const doc = page ?? createPageDoc(notebook.id, pageNumber);
  const elements = dedupeElementsById(doc.elements);
  return elements.length === doc.elements.length ? doc : { ...doc, elements };
}

/**
 * Typed IndexedDB repository for the whiteboard.
 *
 * Version 3 stores records under compound notebook/page keys and scopes assets
 * by notebook. Normal reads trust the DBSchema types; runtime validation is
 * limited to the version-2 migration where old records are untrusted.
 */
export class WhiteboardDatabase {
  private dbPromise: Promise<IDBPDatabase<WhiteboardDB>> | null = null;

  private openDatabase(): Promise<IDBPDatabase<WhiteboardDB>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<WhiteboardDB>(WHITEBOARD_DB_NAME, DB_VERSION, {
        upgrade(db, oldVersion, _newVersion, transaction) {
          createV3Stores(db);
          if (oldVersion > 0 && oldVersion < DB_VERSION) {
            migrateLegacyStores(unwrap(transaction));
          }
        },
      }).catch((error: unknown) => {
        this.dbPromise = null;
        throw error;
      });
    }
    return this.dbPromise;
  }

  async close(): Promise<void> {
    const pending = this.dbPromise;
    this.dbPromise = null;
    if (!pending) {
      return;
    }
    try {
      (await pending).close();
    } catch {}
  }

  async deleteDatabase(): Promise<void> {
    await this.close();
    await deleteDB(WHITEBOARD_DB_NAME);
  }

  async listNotebooks(): Promise<NotebookMeta[]> {
    const db = await this.openDatabase();
    const notebooks = await db.getAll(NOTEBOOKS);
    notebooks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return notebooks;
  }

  async getNotebook(notebookId: string): Promise<NotebookMeta | null> {
    const db = await this.openDatabase();
    return (await db.get(NOTEBOOKS, notebookId)) ?? null;
  }

  async createNotebookRecord(notebook: NotebookMeta): Promise<void> {
    const db = await this.openDatabase();
    await db.put(NOTEBOOKS, notebook);
  }

  async saveWorkspaceChanges(changes: {
    notebooks?: readonly NotebookMeta[];
    pages?: readonly PageDoc[];
  }): Promise<void> {
    const db = await this.openDatabase();
    const tx = db.transaction([NOTEBOOKS, PAGES], "readwrite");
    await Promise.all([
      ...(changes.notebooks ?? []).map((notebook) =>
        tx.objectStore(NOTEBOOKS).put(notebook),
      ),
      ...(changes.pages ?? []).map((page) => tx.objectStore(PAGES).put(page)),
    ]);
    await tx.done;
  }

  async loadPage(
    notebookId: string,
    pageNumber: number,
  ): Promise<PageDoc | null> {
    const db = await this.openDatabase();
    return (await db.get(PAGES, [notebookId, pageNumber])) ?? null;
  }

  async loadSpread(notebook: NotebookMeta): Promise<Record<number, PageDoc>> {
    const db = await this.openDatabase();
    const pageNumbers = spreadPageNumbers(notebook);
    const tx = db.transaction(PAGES, "readonly");
    const values = await Promise.all(
      pageNumbers.map((pageNumber) => tx.store.get([notebook.id, pageNumber])),
    );
    await tx.done;
    return Object.fromEntries(
      pageNumbers.map((pageNumber, index) => [
        pageNumber,
        normalizeLoadedPage(notebook, pageNumber, values[index]),
      ]),
    );
  }

  async loadPageSummaries(notebook: NotebookMeta): Promise<PageSummary[]> {
    const db = await this.openDatabase();
    const pages = await db.getAll(PAGES, pageRange(notebook.id));
    const byPage = new Map<number, PageDoc>();
    for (const page of pages) {
      if (page.notebookId === notebook.id) {
        byPage.set(page.pageNumber, page);
      }
    }

    return Array.from({ length: notebook.pageCount }, (_, index) => {
      const pageNumber = index + 1;
      const page = byPage.get(pageNumber);
      if (!page) {
        return {
          pageNumber,
          favorite: false,
          hasContent: false,
          contentText: "",
          updatedAt: "",
        };
      }
      return {
        pageNumber,
        name: page.name,
        favorite: page.favorite === true,
        hasContent: page.elements.length > 0,
        contentText: getPageContentText(page.elements),
        updatedAt: page.updatedAt,
      };
    });
  }

  async loadSnapshots(
    notebookId: string,
    pageCount: number,
  ): Promise<Record<number, string>> {
    const db = await this.openDatabase();
    const count = Math.min(pageCount, THUMBNAIL_LIMIT);
    const tx = db.transaction(SNAPSHOTS, "readonly");
    const pageNumbers = Array.from({ length: count }, (_, index) => index + 1);
    const values = await Promise.all(
      pageNumbers.map((pageNumber) => tx.store.get([notebookId, pageNumber])),
    );
    await tx.done;

    const thumbnails: Record<number, string> = {};
    for (let index = 0; index < values.length; index += 1) {
      const snapshot = values[index];
      if (snapshot) {
        thumbnails[pageNumbers[index]] = snapshot.svg;
      }
    }
    return thumbnails;
  }

  async saveSnapshot(snapshot: PageSnapshot): Promise<void> {
    const db = await this.openDatabase();
    await db.put(SNAPSHOTS, snapshot);
  }

  async saveAsset(
    notebookId: string,
    assetId: string,
    blob: Blob,
  ): Promise<void> {
    const db = await this.openDatabase();
    await db.put(ASSETS, {
      notebookId,
      id: assetId,
      blob,
      mimeType: blob.type || "application/octet-stream",
      createdAt: new Date().toISOString(),
    });
  }

  async getAsset(notebookId: string, assetId: string): Promise<Blob | null> {
    const db = await this.openDatabase();
    const record = await db.get(ASSETS, [notebookId, assetId]);
    return record?.blob ?? null;
  }

  async deletePage(
    notebookId: string,
    pageNumber: number,
    notebook: NotebookMeta,
  ): Promise<void> {
    const db = await this.openDatabase();
    const tx = db.transaction(
      [NOTEBOOKS, PAGES, SNAPSHOTS, ASSETS],
      "readwrite",
    );
    const pageStore = tx.objectStore(PAGES);
    const snapshotStore = tx.objectStore(SNAPSHOTS);
    const assetStore = tx.objectStore(ASSETS);

    const storedPages = await pageStore.getAll(pageRange(notebookId));
    const storedSnapshots = await snapshotStore.getAll(pageRange(notebookId));

    const removedPage = storedPages.find(
      (page) => page.pageNumber === pageNumber,
    );
    const remainingPages = storedPages.flatMap((page) => {
      if (page.pageNumber === pageNumber) {
        return [];
      }
      return page.pageNumber > pageNumber
        ? [{ ...page, pageNumber: page.pageNumber - 1 }]
        : [page];
    });
    const remainingSnapshots = storedSnapshots.flatMap((snapshot) => {
      if (snapshot.pageNumber === pageNumber) {
        return [];
      }
      return snapshot.pageNumber > pageNumber
        ? [{ ...snapshot, pageNumber: snapshot.pageNumber - 1 }]
        : [snapshot];
    });

    const removedAssets = new Set(
      removedPage?.elements.flatMap((element) =>
        element.type === "image" ? [element.assetId] : [],
      ) ?? [],
    );
    for (const page of remainingPages) {
      for (const element of page.elements) {
        if (element.type === "image") {
          removedAssets.delete(element.assetId);
        }
      }
    }

    await pageStore.delete(pageRange(notebookId));
    await snapshotStore.delete(pageRange(notebookId));
    await Promise.all(remainingPages.map((page) => pageStore.put(page)));
    await Promise.all(
      remainingSnapshots.map((snapshot) => snapshotStore.put(snapshot)),
    );
    await Promise.all(
      [...removedAssets].map((assetId) =>
        assetStore.delete([notebookId, assetId]),
      ),
    );
    await tx.objectStore(NOTEBOOKS).put(notebook);
    await tx.done;
  }

  async deleteNotebook(notebookId: string): Promise<void> {
    const db = await this.openDatabase();
    const tx = db.transaction(
      [NOTEBOOKS, PAGES, SNAPSHOTS, ASSETS],
      "readwrite",
    );
    await Promise.all([
      tx.objectStore(NOTEBOOKS).delete(notebookId),
      tx.objectStore(PAGES).delete(pageRange(notebookId)),
      tx.objectStore(SNAPSHOTS).delete(pageRange(notebookId)),
      tx.objectStore(ASSETS).delete(assetRange(notebookId)),
    ]);
    await tx.done;
  }
}

export const workspaceDb = new WhiteboardDatabase();
