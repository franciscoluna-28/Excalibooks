import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { publishSnapshot, subscribeSnapshot } from "@/whiteboard/snapshot-bus";

const SAMPLE_PHOTO = readFileSync(
  join(__dirname, "fixtures", "sample-photo.jpg"),
);
const THUMB = `data:image/jpeg;base64,${SAMPLE_PHOTO.toString("base64")}`;

describe("snapshot-bus", () => {
  it("delivers a captured thumbnail data URL to subscribers", () => {
    const seen: Array<{ pageNumber: number; svg: string }> = [];
    const unsubscribe = subscribeSnapshot((pageNumber, svg) => {
      seen.push({ pageNumber, svg });
    });

    publishSnapshot(3, THUMB);
    expect(seen).toEqual([{ pageNumber: 3, svg: THUMB }]);
    expect(seen[0].svg.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(seen[0].svg.length).toBeGreaterThan(100_000);

    unsubscribe();
  });

  it("notifies every active subscriber and only those", () => {
    const a = vi.fn();
    const b = vi.fn();
    const unsubA = subscribeSnapshot(a);
    const unsubB = subscribeSnapshot(b);

    publishSnapshot(1, THUMB);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);

    unsubA();
    publishSnapshot(1, THUMB);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);

    unsubB();
    publishSnapshot(1, THUMB);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });

  it("stays quiet with no subscribers", () => {
    expect(() => publishSnapshot(9, THUMB)).not.toThrow();
  });

  it("keeps other listeners alive when one unsubscribes during publish", () => {
    const other = vi.fn();
    const unsubOther = subscribeSnapshot(other);
    const unsubSelf = subscribeSnapshot(() => {
      unsubSelf();
    });

    publishSnapshot(2, THUMB);
    expect(other).toHaveBeenCalledTimes(1);

    publishSnapshot(2, THUMB);
    expect(other).toHaveBeenCalledTimes(2);
    unsubOther();
  });

  it("does not let a throwing subscriber break the bus for later publishes", () => {
    const good = vi.fn();
    const bad = vi.fn(() => {
      throw new Error("boom");
    });
    const unsubGood = subscribeSnapshot(good);
    // subscribe bad first so it runs first and throws before good on publish
    const unsubBad = subscribeSnapshot(bad);

    // reorder: Set iterates insertion order, so re-subscribe good after bad
    unsubGood();
    const unsubGood2 = subscribeSnapshot(good);

    expect(() => publishSnapshot(4, THUMB)).toThrow("boom");
    unsubBad();

    publishSnapshot(4, THUMB);
    expect(good).toHaveBeenCalled();
    unsubGood2();
  });
});
