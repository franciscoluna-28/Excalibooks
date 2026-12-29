import { describe, expect, it } from "vitest";

import {
  createElementBase,
  createNotebookMeta,
  createPageDoc,
} from "@/whiteboard/defaults";
import type { SceneElement } from "@/whiteboard/types";
import { reduce, type WorkspaceState } from "@/workspace/machine";

function rectangle(): SceneElement {
  return {
    ...createElementBase("rectangle", { x: 1, y: 2, width: 3, height: 4 }),
    type: "rectangle",
    radius: 0,
  };
}

function readyState(): WorkspaceState {
  const notebook = createNotebookMeta({ id: "book", pageCount: 4 });
  return {
    phase: "ready",
    notebooks: [notebook],
    notebook,
    pages: {
      1: createPageDoc("book", 1),
      2: createPageDoc("book", 2),
    },
    summaries: [
      { pageNumber: 1, favorite: false, hasContent: false, updatedAt: "" },
      { pageNumber: 2, favorite: false, hasContent: false, updatedAt: "" },
      { pageNumber: 3, favorite: false, hasContent: false, updatedAt: "" },
      { pageNumber: 4, favorite: false, hasContent: false, updatedAt: "" },
    ],
    thumbnails: {},
    activePageNumber: 1,
    tool: "freedraw",
    transferTargetPage: null,
    saveStatus: "idle",
    transition: null,
    revisions: {},
  };
}

describe("workspace reducer", () => {
  it("boots only from idle or failed", () => {
    const idle: WorkspaceState = { phase: "idle" };
    const first = reduce(idle, { type: "boot" });
    expect(first.state).toEqual({ phase: "booting" });
    expect(first.effects).toEqual([{ type: "boot" }]);

    const second = reduce(first.state, { type: "boot" });
    expect(second.state).toBe(first.state);
    expect(second.effects).toEqual([]);
  });

  it("locks structural transitions until the active one resolves", () => {
    const state = readyState();
    const opening = reduce(
      state,
      { type: "open-notebook-requested", notebookId: "other" },
      "2026-01-01T00:00:00.000Z",
    );
    expect(opening.state.phase === "ready" && opening.state.transition).toEqual(
      { type: "open-notebook", notebookId: "other" },
    );

    const blocked = reduce(opening.state, {
      type: "create-notebook-requested",
      title: "Ignored",
    });
    expect(blocked.state).toBe(opening.state);
    expect(blocked.effects).toEqual([]);

    const failed = reduce(opening.state, {
      type: "transition-failed",
      error: "nope",
    });
    expect(
      failed.state.phase === "ready" && failed.state.transition,
    ).toBeNull();
  });

  it("commits a page, updates its summary, and emits one save effect", () => {
    const state = readyState();
    const result = reduce(
      state,
      {
        type: "commit-page",
        pageNumber: 1,
        elements: [rectangle()],
      },
      "2026-01-01T00:00:00.000Z",
    );
    expect(result.state.phase).toBe("ready");
    if (result.state.phase === "ready") {
      expect(result.state.pages[1].updatedAt).toBe("2026-01-01T00:00:00.000Z");
      expect(result.state.summaries[0].hasContent).toBe(true);
      expect(result.state.revisions[1]).toBeUndefined();
    }
    expect(result.effects).toEqual([
      {
        type: "save-changes",
        pages: [result.state.phase === "ready" && result.state.pages[1]],
      },
    ]);
  });
});
