import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  clearAssetUrls,
  getCachedAssetUrl,
  loadAssetUrl,
  putAssetUrl,
} from "@/whiteboard/assets";
import { whiteboardStorage } from "@/whiteboard/storage";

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

async function deleteRawAsset(assetId: string): Promise<void> {
  const database = await openRawDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction("assets", "readwrite");
    transaction.objectStore("assets").delete(assetId);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Could not delete test asset"));
  });
  database.close();
}

function assetId(): string {
  return `asset-${crypto.randomUUID()}`;
}

describe("asset URL cache", () => {
  beforeEach(() => {
    clearAssetUrls();
  });

  afterEach(() => {
    clearAssetUrls();
  });

  it("memoizes the object URL for an asset id", async () => {
    const id = assetId();
    const first = putAssetUrl(
      id,
      new Blob(["first bytes"], { type: "text/plain" }),
    );
    const second = putAssetUrl(
      id,
      new Blob(["different bytes"], { type: "text/plain" }),
    );

    expect(first).toMatch(/^blob:/);
    expect(second).toBe(first);
    expect(getCachedAssetUrl(id)).toBe(first);
    expect(await (await fetch(first)).text()).toBe("first bytes");
  });

  it("returns null for assets that are not cached", () => {
    expect(getCachedAssetUrl("never-cached")).toBeNull();
  });

  it("loads and caches an asset from storage once", async () => {
    const id = assetId();
    await whiteboardStorage.putAsset(
      id,
      new Blob(["stored bytes"], { type: "text/plain" }),
    );

    const url = await loadAssetUrl(whiteboardStorage, id);

    expect(url).toMatch(/^blob:/);
    expect(getCachedAssetUrl(id)).toBe(url);
    expect(await (await fetch(url as string)).text()).toBe("stored bytes");

    await deleteRawAsset(id);
    expect(await whiteboardStorage.getAsset(id)).toBeNull();

    expect(await loadAssetUrl(whiteboardStorage, id)).toBe(url);
  });

  it("returns null for a missing asset without caching it", async () => {
    const id = assetId();

    expect(await loadAssetUrl(whiteboardStorage, id)).toBeNull();
    expect(getCachedAssetUrl(id)).toBeNull();
  });

  it("revokes every cached object URL when cleared", async () => {
    const firstId = assetId();
    const secondId = assetId();
    const first = putAssetUrl(
      firstId,
      new Blob(["first"], { type: "text/plain" }),
    );
    const second = putAssetUrl(
      secondId,
      new Blob(["second"], { type: "text/plain" }),
    );

    expect(await (await fetch(first)).text()).toBe("first");
    expect(await (await fetch(second)).text()).toBe("second");

    clearAssetUrls();

    expect(getCachedAssetUrl(firstId)).toBeNull();
    expect(getCachedAssetUrl(secondId)).toBeNull();
    await expect(fetch(first)).rejects.toThrow();
    await expect(fetch(second)).rejects.toThrow();
  });
});
