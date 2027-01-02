import { describe, expect, it, vi } from "vitest";
import { createActor } from "xstate";

import {
  createElementBase,
  createNotebookMeta,
  createPageDoc,
} from "@/whiteboard/defaults";
import type { NotebookMeta, SceneElement } from "@/whiteboard/types";
import type { WhiteboardDatabase } from "@/workspace/db";
import {
  createWorkspaceMachine,
  type WorkspaceContext,
} from "@/workspace/machine";
import type { WorkspacePersistence } from "@/workspace/persistence";

function rectangle(): SceneElement {
  return {
    ...createElementBase("rectangle", { x: 1, y: 2, width: 3, height: 4 }),
    type: "rectangle",
    radius: 0,
  };
}

function textBlock(text: string): SceneElement {
  return {
    ...createElementBase("text", { x: 1, y: 2, width: 3, height: 4 }),
    type: "text",
    text,
    fontFamily: "virgil",
    fontSize: 20,
    lineHeight: 1.25,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function waitFor(
  condition: () => boolean,
  message: string,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out: ${message}`);
}

function setup() {
  const notebook: NotebookMeta = createNotebookMeta({
    id: "book",
    pageCount: 4,
  });
  const pages = {
    1: createPageDoc("book", 1),
    2: createPageDoc("book", 2),
  };
  const summaries = [
    {
      pageNumber: 1,
      favorite: false,
      hasContent: false,
      contentText: "",
      updatedAt: "",
    },
    {
      pageNumber: 2,
      favorite: false,
      hasContent: false,
      contentText: "",
      updatedAt: "",
    },
    {
      pageNumber: 3,
      favorite: false,
      hasContent: false,
      contentText: "",
      updatedAt: "",
    },
    {
      pageNumber: 4,
      favorite: false,
      hasContent: false,
      contentText: "",
      updatedAt: "",
    },
  ];
  const deferredDelete = deferred<void>();
  const database = {
    listNotebooks: vi.fn(async () => [notebook]),
    createNotebookRecord: vi.fn(async () => {}),
    loadSpread: vi.fn(async () => pages),
    loadPageSummaries: vi.fn(async () => summaries),
    loadSnapshots: vi.fn(async () => ({})),
    deletePage: vi.fn(async () => deferredDelete.promise),
    saveWorkspaceChanges: vi.fn(async () => {}),
    loadPage: vi.fn(async () => null),
  } as unknown as WhiteboardDatabase;
  const persistence: WorkspacePersistence = {
    enqueue: vi.fn(),
    flush: vi.fn(async () => true),
  };
  const machine = createWorkspaceMachine({
    database,
    persistence,
    onStructureChange: vi.fn(),
    notify: vi.fn(),
  });
  const actor = createActor(machine).start();
  return { actor, pages, persistence, deferredDelete };
}

async function boot(actor: ReturnType<typeof createActor>) {
  actor.send({ type: "BOOT" });
  await waitFor(
    () => actor.getSnapshot().matches({ ready: "idle" }),
    "machine boot",
  );
}

describe("workspace state machine", () => {
  it("boots into ready and stores the provided context", async () => {
    const { actor } = setup();
    await boot(actor);
    const context = actor.getSnapshot().context as WorkspaceContext;
    expect(context.notebook?.id).toBe("book");
    expect(context.pages[1]).toBeDefined();
    expect(context.summaries).toHaveLength(4);
  });

  it("locks structural transitions until the active one resolves", async () => {
    const { actor, deferredDelete } = setup();
    await boot(actor);

    actor.send({ type: "DELETE_PAGE", pageNumber: 2 });
    expect(actor.getSnapshot().matches({ ready: "deletingPage" })).toBe(true);

    actor.send({ type: "OPEN_PAGE", pageNumber: 1 });
    expect(actor.getSnapshot().matches({ ready: "deletingPage" })).toBe(true);

    deferredDelete.resolve();
    await waitFor(
      () => actor.getSnapshot().matches({ ready: "idle" }),
      "delete page completion",
    );
  });

  it("commits a page, updates its summary, and enqueues a save", async () => {
    const { actor, persistence } = setup();
    await boot(actor);

    actor.send({
      type: "COMMIT_PAGE",
      pageNumber: 1,
      elements: [rectangle()],
    });

    const snapshot = actor.getSnapshot();
    expect(snapshot.matches({ ready: "idle" })).toBe(true);
    const context = snapshot.context as WorkspaceContext;
    expect(context.pages[1].elements).toHaveLength(1);
    expect(context.summaries[0].hasContent).toBe(true);
    expect(context.summaries[0].contentText).toBe("");
    expect(persistence.enqueue).toHaveBeenCalledWith({
      pages: [context.pages[1]],
    });
  });

  it("keeps committed text in the page summary for content search", async () => {
    const { actor } = setup();
    await boot(actor);

    actor.send({
      type: "COMMIT_PAGE",
      pageNumber: 1,
      elements: [rectangle(), textBlock("  First   note\nline  ")],
    });

    const context = actor.getSnapshot().context as WorkspaceContext;
    expect(context.summaries[0].contentText).toBe("First note line");
  });
});
