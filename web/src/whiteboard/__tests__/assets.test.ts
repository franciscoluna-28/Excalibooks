import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  clearAssetUrls,
  getCachedAssetUrl,
  loadAssetUrl,
  putAssetUrl,
} from "@/whiteboard/assets";
import { deleteWhiteboardDatabase, getAsset, saveAsset } from "@/workspace/db";

describe("asset URL cache", () => {
  beforeEach(async () => {
    clearAssetUrls();
    await deleteWhiteboardDatabase();
  });

  afterEach(() => {
    clearAssetUrls();
  });

  it("memoizes the object URL for an asset id", async () => {
    const id = crypto.randomUUID();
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

  it("loads and caches an asset through its notebook", async () => {
    const id = crypto.randomUUID();
    await saveAsset(
      "notebook",
      id,
      new Blob(["stored bytes"], { type: "text/plain" }),
    );

    const url = await loadAssetUrl("notebook", id);

    expect(url).toMatch(/^blob:/);
    expect(getCachedAssetUrl(id)).toBe(url);
    expect(await (await fetch(url as string)).text()).toBe("stored bytes");

    expect(await getAsset("other-notebook", id)).toBeNull();
  });

  it("returns null for a missing asset without caching it", async () => {
    expect(await loadAssetUrl("notebook", "missing")).toBeNull();
    expect(getCachedAssetUrl("missing")).toBeNull();
  });

  it("revokes every cached object URL when cleared", async () => {
    const first = putAssetUrl(
      crypto.randomUUID(),
      new Blob(["first"], { type: "text/plain" }),
    );
    const second = putAssetUrl(
      crypto.randomUUID(),
      new Blob(["second"], { type: "text/plain" }),
    );

    expect(await (await fetch(first)).text()).toBe("first");
    expect(await (await fetch(second)).text()).toBe("second");

    clearAssetUrls();

    await expect(fetch(first)).rejects.toThrow();
    await expect(fetch(second)).rejects.toThrow();
  });
});
