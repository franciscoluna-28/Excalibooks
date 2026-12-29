import { useSelector } from "@xstate/react";
import { toast } from "sonner";
import { createActor, type SnapshotFrom } from "xstate";

import { putAssetUrl } from "@/whiteboard/assets";
import {
  APP_DEFAULTS,
  makeId,
  nowIso,
  spreadPageNumbers,
} from "@/whiteboard/defaults";
import type { WhiteboardEngine } from "@/whiteboard/engine";
import {
  cloneElements,
  SpreadHistory,
  type SpreadSnapshot,
} from "@/whiteboard/history";
import type {
  ElementTransferRequest,
  PageDoc,
  SceneElement,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";

import { type WhiteboardDatabase, workspaceDb } from "./db";
import {
  createWorkspaceMachine,
  resolveTransferTarget,
  type WorkspaceEvent,
} from "./machine";
import { createWorkspacePersistence } from "./persistence";

export {
  type SaveStatus,
  selectCurrentNotebookId,
  selectHasNext,
  selectHasPrevious,
  selectHasSaveError,
  selectIsSaving,
  selectVisiblePages,
  type WorkspaceContext,
  type WorkspaceEvent,
} from "./machine";

interface WorkspaceOptions {
  database?: WhiteboardDatabase;
  debounceMs?: number;
}

export type WorkspaceSnapshot = SnapshotFrom<
  ReturnType<typeof createWorkspaceMachine>
>;

const editorKey = (notebookId: string, pageNumber: number) =>
  `${notebookId}:${pageNumber}`;

function snapshotSpread(
  pages: Record<number, PageDoc>,
  activePageNumber: number,
  pageNumbers: readonly number[],
): SpreadSnapshot {
  return {
    activePageNumber,
    pages: Object.fromEntries(
      pageNumbers.flatMap((pageNumber) => {
        const page = pages[pageNumber];
        return page ? [[pageNumber, cloneElements(page.elements)]] : [];
      }),
    ),
  };
}

function pagesFromSnapshot(
  pages: Record<number, PageDoc>,
  snapshot: SpreadSnapshot,
  at: string,
): Record<number, PageDoc> {
  const next = { ...pages };
  for (const [key, elements] of Object.entries(snapshot.pages)) {
    const pageNumber = Number(key);
    const current = next[pageNumber];
    if (current && elements) {
      next[pageNumber] = {
        ...current,
        elements: cloneElements(elements),
        updatedAt: at,
      };
    }
  }
  return next;
}

function imageDimensions(
  url: string,
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () =>
      resolve({
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
      });
    image.onerror = () => reject(new Error("Could not read image"));
    image.src = url;
  });
}

/**
 * Workspace facade used by the UI.
 *
 * The XState actor owns state transitions and modal/loading states. This factory
 * attaches the imperative pieces the machine cannot own directly: page engine
 * registry, spread undo/redo history, thumbnail capture, and browser lifecycle
 * flushing. Components call these methods instead of dispatching machine events.
 */
export function createWorkspace(options: WorkspaceOptions = {}) {
  const database = options.database ?? workspaceDb;
  const history = new SpreadHistory();
  const editors = new Map<string, WhiteboardEngine>();
  let lastCapture: {
    notebookId: string;
    pageNumber: number;
    updatedAt: string;
  } | null = null;
  let sendEvent: (event: WorkspaceEvent) => void = () => {};
  let visibilityListener: (() => void) | null = null;
  let pageHideListener: (() => void) | null = null;
  let captureTimer: ReturnType<typeof setInterval> | null = null;

  const notify = (message: string) => {
    if (typeof window !== "undefined") {
      toast.error(message);
    }
  };

  const persistence = createWorkspacePersistence({
    saveChanges: (changes) => database.saveWorkspaceChanges(changes),
    debounceMs: options.debounceMs ?? APP_DEFAULTS.persistence.saveDebounceMs,
    onStatus: (status) => {
      sendEvent({
        type: "SAVE_STATUS",
        status:
          status === "saving"
            ? "saving"
            : status === "error"
              ? "error"
              : "idle",
      });
    },
  });

  const machine = createWorkspaceMachine({
    database,
    persistence,
    onStructureChange: () => {
      history.clear();
      lastCapture = null;
    },
    notify,
  });
  const actor = createActor(machine);
  sendEvent = (event) => actor.send(event);
  actor.start();

  const editableContext = () => {
    const snapshot = actor.getSnapshot();
    return snapshot.matches({ ready: "idle" }) ? snapshot.context : null;
  };

  const captureSnapshot = async () => {
    if (
      typeof document === "undefined" ||
      document.visibilityState === "hidden"
    ) {
      return;
    }
    const context = editableContext();
    if (!context?.notebook) {
      return;
    }
    const pageNumber = context.activePageNumber;
    const page = context.pages[pageNumber];
    const notebookId = context.notebook.id;
    const engine = editors.get(editorKey(notebookId, pageNumber));
    if (!page || !engine) {
      return;
    }
    if (
      lastCapture?.notebookId === notebookId &&
      lastCapture.pageNumber === pageNumber &&
      lastCapture.updatedAt === page.updatedAt
    ) {
      return;
    }
    try {
      const svg = engine.captureThumbnail();
      await database.saveSnapshot({
        schema: "excalibooks.snapshot",
        version: 1,
        notebookId,
        pageNumber,
        svg,
        sourceUpdatedAt: page.updatedAt,
        createdAt: nowIso(),
      });
      lastCapture = { notebookId, pageNumber, updatedAt: page.updatedAt };
      actor.send({
        type: "SNAPSHOT_CAPTURED",
        notebookId,
        pageNumber,
        svg,
      });
    } catch {}
  };

  const attachLifecycle = () => {
    if (typeof window === "undefined" || captureTimer) {
      return;
    }
    visibilityListener = () => {
      if (document.visibilityState === "hidden") {
        void persistence.flush();
      }
    };
    pageHideListener = () => void persistence.flush();
    document.addEventListener("visibilitychange", visibilityListener);
    window.addEventListener("pagehide", pageHideListener);
    captureTimer = setInterval(() => void captureSnapshot(), 5000);
  };

  attachLifecycle();

  const workspace = {
    actor,
    boot: () => actor.send({ type: "BOOT" }),
    openNotebook: (notebookId: string) =>
      actor.send({ type: "OPEN_NOTEBOOK", notebookId }),
    goToPage: (pageNumber: number) =>
      actor.send({ type: "OPEN_PAGE", pageNumber }),
    moveSpread: (delta: number) => {
      const context = editableContext();
      if (!context?.notebook) {
        return;
      }
      const lastSpread = Math.max(
        0,
        Math.ceil(context.notebook.pageCount / 2) - 1,
      );
      const next = Math.min(
        lastSpread,
        Math.max(0, context.notebook.spreadIndex + delta),
      );
      if (next !== context.notebook.spreadIndex) {
        workspace.goToPage(next * 2 + 1);
      }
    },
    createNotebook: (title?: string) =>
      actor.send({ type: "CREATE_NOTEBOOK", title }),
    deleteNotebook: (notebookId: string) =>
      actor.send({ type: "DELETE_NOTEBOOK", notebookId }),
    renameNotebook: (notebookId: string, title: string) =>
      actor.send({ type: "RENAME_NOTEBOOK", notebookId, title }),
    setTool: (tool: Tool) => actor.send({ type: "TOOL_CHANGED", tool }),
    activatePage: (pageNumber: number) =>
      actor.send({ type: "ACTIVATE_PAGE", pageNumber }),
    commitPage: (pageNumber: number, elements: SceneElement[]) => {
      const context = editableContext();
      if (!context?.notebook || !context.pages[pageNumber]) {
        return;
      }
      history.push(
        snapshotSpread(
          context.pages,
          context.activePageNumber,
          spreadPageNumbers(context.notebook),
        ),
      );
      actor.send({ type: "COMMIT_PAGE", pageNumber, elements });
    },
    renamePage: (pageNumber: number, name: string) =>
      actor.send({ type: "RENAME_PAGE", pageNumber, name }),
    deletePage: (pageNumber: number) =>
      actor.send({ type: "DELETE_PAGE", pageNumber }),
    toggleFavorite: (pageNumber: number, favorite: boolean) => {
      const context = editableContext();
      if (context?.notebook) {
        actor.send({
          type: "TOGGLE_FAVORITE",
          notebookId: context.notebook.id,
          pageNumber,
          favorite,
        });
      }
    },
    setTransferHover: (
      sourcePageNumber: number,
      direction: TransferDirection | null,
    ) => actor.send({ type: "TRANSFER_HOVER", sourcePageNumber, direction }),
    requestTransfer: (
      sourcePageNumber: number,
      request: ElementTransferRequest,
    ) => {
      const context = editableContext();
      const notebook = context?.notebook;
      if (!context || !notebook || request.elements.length === 0) {
        return false;
      }
      const target = resolveTransferTarget(
        notebook,
        sourcePageNumber,
        request.direction,
      );
      if (
        target === null ||
        !context.pages[sourcePageNumber] ||
        !context.pages[target]
      ) {
        return false;
      }
      history.push(
        snapshotSpread(
          context.pages,
          context.activePageNumber,
          spreadPageNumbers(notebook),
        ),
      );
      actor.send({
        type: "TRANSFER",
        sourcePageNumber,
        direction: request.direction,
        elements: request.elements,
      });
      return true;
    },
    undo: () => updateHistory("undo"),
    redo: () => updateHistory("redo"),
    insertImage: async (file: File) => {
      const context = editableContext();
      const notebook = context?.notebook;
      if (!context || !notebook) {
        return;
      }
      const notebookId = notebook.id;
      const pageNumber = context.activePageNumber;
      const key = editorKey(notebookId, pageNumber);
      const engine = editors.get(key);
      if (!engine) {
        return;
      }
      const stillCurrent = () => {
        const current = editableContext();
        return (
          current?.notebook?.id === notebookId &&
          current.activePageNumber === pageNumber &&
          editors.get(key) === engine
        );
      };
      const assetId = makeId();
      await database.saveAsset(notebookId, assetId, file);
      if (!stillCurrent()) {
        return;
      }
      const url = putAssetUrl(assetId, file);
      const dimensions = await imageDimensions(url);
      if (!stillCurrent()) {
        return;
      }
      await engine.insertImage({
        assetId,
        url,
        width: dimensions.width,
        height: dimensions.height,
      });
    },
    retrySaves: () => persistence.flush(),
    registerEditor: (
      notebookId: string,
      pageNumber: number,
      engine: WhiteboardEngine,
    ) => {
      const key = editorKey(notebookId, pageNumber);
      editors.set(key, engine);
      return () => {
        if (editors.get(key) === engine) {
          editors.delete(key);
        }
      };
    },
    withActiveEditor: (action: (engine: WhiteboardEngine) => void) => {
      const context = editableContext();
      if (!context?.notebook) {
        return;
      }
      const engine = editors.get(
        editorKey(context.notebook.id, context.activePageNumber),
      );
      if (engine) {
        action(engine);
      }
    },
    destroy: () => {
      actor.stop();
      if (typeof document !== "undefined" && visibilityListener) {
        document.removeEventListener("visibilitychange", visibilityListener);
      }
      if (typeof window !== "undefined" && pageHideListener) {
        window.removeEventListener("pagehide", pageHideListener);
      }
      if (captureTimer) {
        clearInterval(captureTimer);
      }
      editors.clear();
    },
  };

  function updateHistory(direction: "undo" | "redo") {
    const context = editableContext();
    if (!context?.notebook) {
      return;
    }
    const current = snapshotSpread(
      context.pages,
      context.activePageNumber,
      spreadPageNumbers(context.notebook),
    );
    const target = history[direction](current);
    if (!target) {
      return;
    }
    actor.send({
      type: "RESTORE_PAGES",
      pages: pagesFromSnapshot(context.pages, target, nowIso()),
      activePageNumber: target.activePageNumber,
    });
  }

  return workspace;
}

/** Global workspace facade and selector hook for React components. */
export const workspace = createWorkspace();

export function useWorkspaceState<T>(
  selector: (snapshot: WorkspaceSnapshot) => T,
): T {
  return useSelector(workspace.actor, selector);
}
