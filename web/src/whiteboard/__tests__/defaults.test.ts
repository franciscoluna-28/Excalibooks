import { describe, expect, it } from "vitest";

import {
  createElementBase,
  createNotebookMeta,
  createPageDoc,
  getPageLabel,
  normalizePageName,
  PAGE_COUNT,
  PAGE_SIZE,
} from "@/whiteboard/defaults";
import type { SceneElement } from "@/whiteboard/types";

describe("whiteboard defaults and naming", () => {
  it("normalizes page names and falls back to the page number", () => {
    expect(normalizePageName("  Chapter 1  ")).toBe("Chapter 1");
    expect(normalizePageName("\n\t ")).toBeUndefined();
    expect(normalizePageName(undefined)).toBeUndefined();
    expect(normalizePageName(null)).toBeUndefined();

    expect(getPageLabel({ pageNumber: 7 })).toBe("Page 7");
    expect(getPageLabel({ pageNumber: 7, name: "  Intro  " })).toBe("Intro");
    expect(getPageLabel({ pageNumber: 7, name: "   " })).toBe("Page 7");
  });

  it("creates independent factory state and expected notebook defaults", () => {
    const meta = createNotebookMeta();

    expect(meta.schema).toBe("excalibooks.notebook");
    expect(meta.version).toBe(1);
    expect(meta.pageCount).toBe(PAGE_COUNT);
    expect(meta.pageSize).toEqual(PAGE_SIZE);
    expect(meta.spreadIndex).toBe(0);
    expect(meta.activePageNumber).toBe(1);

    const firstPage = createPageDoc("book", 1);
    const secondPage = createPageDoc("book", 2);

    expect(firstPage.elements).not.toBe(secondPage.elements);
    const rectangle: SceneElement = {
      ...createElementBase("rectangle"),
      type: "rectangle",
      radius: 0,
    };
    firstPage.elements.push(rectangle);
    expect(secondPage.elements).toHaveLength(0);

    const firstElement = createElementBase("ellipse");
    const secondElement = createElementBase("ellipse");

    expect(firstElement.id).not.toBe(secondElement.id);
    expect(firstElement.seed).toBeGreaterThanOrEqual(0);
    expect(firstElement.seed).toBeLessThan(2_147_483_647);
  });
});
