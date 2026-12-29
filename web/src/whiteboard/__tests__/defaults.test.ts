import { describe, expect, it } from "vitest";

import {
  APP_DEFAULTS,
  createElementBase,
  createNotebookMeta,
  createPageDoc,
  getPageLabel,
  isTool,
  loadPersistedTool,
  makeId,
  normalizePageName,
  nowIso,
  savePersistedTool,
  TOOL_STORAGE_KEY,
  toolToElementType,
} from "@/whiteboard/defaults";
import type { ElementType, SceneElement, Tool } from "@/whiteboard/types";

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
    expect(meta.id).toBe(APP_DEFAULTS.persistence.localNotebookId);
    expect(meta.title).toBe("Untitled notebook");
    expect(meta.pageCount).toBe(APP_DEFAULTS.page.count);
    expect(meta.pageSize).toEqual(APP_DEFAULTS.page.size);
    expect(meta.spreadIndex).toBe(0);
    expect(meta.activePageNumber).toBe(1);
    expect("pagesSeeded" in meta).toBe(false);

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
    expect(firstElement.seed).toBeLessThan(APP_DEFAULTS.element.maxSeed);
  });

  it("applies notebook and page overrides over defaults", () => {
    const pageSize = { width: 800, height: 1000 };
    const meta = createNotebookMeta({
      id: "custom-notebook",
      title: "Custom",
      pageCount: 10,
      pageSize,
      spreadIndex: 3,
      activePageNumber: 6,
    });

    expect(meta.id).toBe("custom-notebook");
    expect(meta.title).toBe("Custom");
    expect(meta.pageCount).toBe(10);
    expect(meta.pageSize).toBe(pageSize);
    expect(meta.spreadIndex).toBe(3);
    expect(meta.activePageNumber).toBe(6);

    const elements: SceneElement[] = [];
    const page = createPageDoc("custom-notebook", 6, {
      name: "Notes",
      elements,
      background: "#fafafa",
    });

    expect(page.notebookId).toBe("custom-notebook");
    expect(page.pageNumber).toBe(6);
    expect(page.name).toBe("Notes");
    expect(page.elements).toBe(elements);
    expect(page.background).toBe("#fafafa");
    expect(page.size).toEqual(APP_DEFAULTS.page.size);
  });

  it("exposes the grouped behavioral defaults", () => {
    expect(APP_DEFAULTS.page.background).toBe("#ffffff");
    expect(APP_DEFAULTS.page.nameMaxLength).toBe(120);
    expect(APP_DEFAULTS.element.ink).toBe("#1e1e1e");
    expect(APP_DEFAULTS.element.font).toEqual({
      family: "Virgil",
      size: 20,
      lineHeight: 1.25,
    });
    expect(APP_DEFAULTS.element.strokeDash).toEqual({
      dashed: [10, 8],
      dotted: [2, 5],
    });
    expect(APP_DEFAULTS.transformer.borderDash).toEqual([8, 4]);
    expect(APP_DEFAULTS.persistence.saveDebounceMs).toBe(500);
    expect(APP_DEFAULTS.notebook.saveDebounceMs).toBe(900);
    expect(APP_DEFAULTS.uploads.maxConcurrent).toBe(10);
    expect(APP_DEFAULTS.history.maxSnapshots).toBe(80);
  });

  it("copies page size into documents instead of sharing the defaults object", () => {
    const meta = createNotebookMeta();
    const page = createPageDoc("book", 1);

    expect(meta.pageSize).not.toBe(APP_DEFAULTS.page.size);
    expect(page.size).not.toBe(APP_DEFAULTS.page.size);

    meta.pageSize.width = 1;
    page.size.height = 2;

    expect(APP_DEFAULTS.page.size).toEqual({ width: 1200, height: 1800 });
  });

  it("creates element bases with shared styles and override support", () => {
    const element = createElementBase("rectangle", {
      x: 12,
      y: 34,
      width: 56,
      height: 78,
      strokeColor: "#ff0000",
      backgroundColor: "#00ff00",
      fillStyle: "solid",
      strokeStyle: "dashed",
      strokeWidth: 4,
      roughness: 2,
      opacity: 0.5,
      angle: Math.PI / 4,
    });

    expect(element.type).toBe("rectangle");
    expect(element).toMatchObject({
      x: 12,
      y: 34,
      width: 56,
      height: 78,
      strokeColor: "#ff0000",
      backgroundColor: "#00ff00",
      fillStyle: "solid",
      strokeStyle: "dashed",
      strokeWidth: 4,
      roughness: 2,
      opacity: 0.5,
      angle: Math.PI / 4,
    });
    expect(element.createdAt).toBe(element.updatedAt);
  });

  it("maps drawing tools to element types and rejects non-drawing tools", () => {
    const cases: Array<[Tool, ElementType | null]> = [
      ["rectangle", "rectangle"],
      ["diamond", "diamond"],
      ["ellipse", "ellipse"],
      ["line", "line"],
      ["arrow", "arrow"],
      ["freedraw", "freedraw"],
      ["text", "text"],
      ["select", null],
      ["hand", null],
      ["image", null],
      ["eraser", null],
    ];

    for (const [tool, expected] of cases) {
      expect(toolToElementType(tool)).toBe(expected);
    }
  });

  it("generates unique ids with the platform UUID when available", () => {
    const first = makeId();
    const second = makeId();

    expect(first).not.toBe(second);
    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it("falls back to a time-and-random id when crypto.randomUUID is missing", () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    if (!descriptor) {
      throw new Error("Expected a global crypto object");
    }

    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: {},
    });

    try {
      const first = makeId();
      const second = makeId();

      expect(first).toMatch(/^id-/);
      expect(second).toMatch(/^id-/);
      expect(first).not.toBe(second);
    } finally {
      Object.defineProperty(globalThis, "crypto", descriptor);
    }
  });

  it("returns a parseable ISO timestamp", () => {
    const iso = nowIso();

    expect(new Date(iso).toISOString()).toBe(iso);
  });
});

describe("persisted tool", () => {
  function memoryStorage(
    initial: Record<string, string> = {},
  ): Map<string, string> {
    return new Map(Object.entries(initial));
  }

  function asToolStorage(map: Map<string, string>) {
    return {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };
  }

  it("recognizes valid tools only", () => {
    expect(isTool("freedraw")).toBe(true);
    expect(isTool("eraser")).toBe(true);
    expect(isTool("select")).toBe(true);
    expect(isTool("pencil")).toBe(false);
    expect(isTool("")).toBe(false);
    expect(isTool(null)).toBe(false);
    expect(isTool(42)).toBe(false);
  });

  it("saves and loads the selected tool", () => {
    const map = memoryStorage();
    const storage = asToolStorage(map);

    savePersistedTool(storage, "eraser");

    expect(map.get(TOOL_STORAGE_KEY)).toBe("eraser");
    expect(loadPersistedTool(storage)).toBe("eraser");
  });

  it("falls back to the default when missing or invalid", () => {
    expect(loadPersistedTool(asToolStorage(memoryStorage()))).toBe(
      APP_DEFAULTS.defaultTool,
    );
    expect(
      loadPersistedTool(
        asToolStorage(memoryStorage({ [TOOL_STORAGE_KEY]: "not-a-tool" })),
      ),
    ).toBe(APP_DEFAULTS.defaultTool);
    expect(loadPersistedTool(null)).toBe(APP_DEFAULTS.defaultTool);
    expect(loadPersistedTool(undefined, "hand")).toBe("hand");
  });

  it("ignores storage that throws", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };

    expect(loadPersistedTool(throwing)).toBe(APP_DEFAULTS.defaultTool);
    expect(() => savePersistedTool(throwing, "hand")).not.toThrow();
  });

  it("round-trips every toolbar tool", () => {
    const tools: Tool[] = [
      "freedraw",
      "eraser",
      "hand",
      "select",
      "rectangle",
      "diamond",
      "ellipse",
      "line",
      "arrow",
      "text",
      "image",
    ];

    for (const tool of tools) {
      const map = memoryStorage();
      const storage = asToolStorage(map);
      savePersistedTool(storage, tool);
      expect(loadPersistedTool(storage)).toBe(tool);
    }
  });
});
