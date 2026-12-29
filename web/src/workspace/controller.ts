import { toast } from "sonner";
import { createStore, type StoreApi } from "zustand/vanilla";

import { putAssetUrl } from "@/whiteboard/assets";
import {
  APP_DEFAULTS,
  createNotebookMeta,
  createPageDoc,
  loadPersistedTool,
  makeId,
  normalizeNotebookTitle,
  normalizePageName,
  nowIso,
  savePersistedTool,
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
  NotebookMeta,
  PageDoc,
  PageSummary,
  SceneElement,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";

import * as db from "./db";
import {
  reduce,
  resolveTransferTarget,
  type WorkspaceEffect,
  type WorkspaceEvent,
  type WorkspaceState,
} from "./machine";
import {
  createWorkspacePersistence,
  type WorkspacePersistence,
} from "./persistence";

type Repository = typeof db;
type PatchMetadataEffect = Extract<
  WorkspaceEffect,
  { type: "patch-page-metadata" }
>;
type EffectResult = WorkspaceEvent | null;
type EffectHandlers = {
  [Type in WorkspaceEffect["type"]]: (
    effect: Extract<WorkspaceEffect, { type: Type }>,
  ) => EffectResult | Promise<EffectResult>;
};

export interface WorkspaceStoreState {
  workspace: WorkspaceState;
}

export interface WorkspaceActions {
  boot(): void;
  goToPage(pageNumber: number): void;
  moveSpread(delta: number): void;
  openNotebook(notebookId: string): void;
  createNotebook(title?: string): void;
  deleteNotebook(notebookId: string): void;
  renameNotebook(notebookId: string, title: string): void;
  setTool(tool: Tool): void;
  activatePage(pageNumber: number): void;
  commitPage(pageNumber: number, elements: SceneElement[]): void;
  renamePage(pageNumber: number, name: string): void;
  deletePage(pageNumber: number): void;
  toggleFavorite(pageNumber: number, favorite: boolean): void;
  setTransferHover(
    sourcePageNumber: number,
    direction: TransferDirection | null,
  ): void;
  requestTransfer(
    sourcePageNumber: number,
    request: ElementTransferRequest,
  ): boolean;
  undo(): void;
  redo(): void;
  insertImage(file: File): Promise<void>;
  retrySaves(): Promise<boolean>;
  registerEditor(
    notebookId: string,
    pageNumber: number,
    engine: WhiteboardEngine,
  ): () => void;
  withActiveEditor(action: (engine: WhiteboardEngine) => void): void;
}

export interface WorkspaceController {
  store: StoreApi<WorkspaceStoreState>;
  actions: WorkspaceActions;
  destroy(): void;
}

interface ControllerOptions {
  repository?: Partial<Repository>;
  debounceMs?: number;
}

const editorKey = (notebookId: string, pageNumber: number) =>
  `${notebookId}:${pageNumber}`;

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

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

function applyPageMetadata(
  page: PageDoc,
  metadata: Pick<PatchMetadataEffect, "name" | "favorite" | "updatedAt">,
): PageDoc {
  const next: PageDoc = { ...page, updatedAt: metadata.updatedAt };
  if (metadata.name !== undefined) {
    const name = normalizePageName(metadata.name);
    if (name) {
      next.name = name;
    } else {
      delete next.name;
    }
  }
  if (metadata.favorite !== undefined) {
    if (metadata.favorite) {
      next.favorite = true;
    } else {
      delete next.favorite;
    }
  }
  return next;
}

export function createWorkspaceController(
  options: ControllerOptions = {},
): WorkspaceController {
  const repository: Repository = { ...db, ...options.repository };
  const store = createStore<WorkspaceStoreState>(() => ({
    workspace: { phase: "idle" },
  }));
  const history = new SpreadHistory();
  const editors = new Map<string, WhiteboardEngine>();
  let lastCapture: {
    notebookId: string;
    pageNumber: number;
    updatedAt: string;
  } | null = null;
  let persistence: WorkspacePersistence;
  let visibilityListener: (() => void) | null = null;
  let pageHideListener: (() => void) | null = null;
  let captureTimer: ReturnType<typeof setInterval> | null = null;

  const notify = (message: string) => {
    if (typeof window !== "undefined") {
      toast.error(message);
    }
  };

  const currentReady = () => {
    const workspace = store.getState().workspace;
    return workspace.phase === "ready" ? workspace : null;
  };

  const editableWorkspace = () => {
    const workspace = currentReady();
    return workspace && !workspace.transition ? workspace : null;
  };

  const loadNotebookData = async (notebook: NotebookMeta) => {
    const [pages, summaries, thumbnails] = await Promise.all([
      repository.loadSpread(notebook),
      repository.loadPageSummaries(notebook),
      repository.loadSnapshots(notebook.id, notebook.pageCount),
    ]);
    return { pages, summaries, thumbnails };
  };

  const failureEvent = (
    message: string,
    eventType: "boot-failed" | "transition-failed",
  ): WorkspaceEvent => {
    notify(message);
    return eventType === "boot-failed"
      ? { type: "boot-failed", error: message }
      : { type: "transition-failed", error: message };
  };

  const guarded = async (
    failureMessage: string,
    work: () => Promise<WorkspaceEvent>,
  ): Promise<WorkspaceEvent> => {
    if (!(await persistence.flush())) {
      return failureEvent(
        "Could not save pending changes.",
        "transition-failed",
      );
    }
    try {
      return await work();
    } catch (error) {
      return failureEvent(
        errorMessage(error, failureMessage),
        "transition-failed",
      );
    }
  };

  const performBoot = async (): Promise<WorkspaceEvent> => {
    try {
      const existing = await repository.listNotebooks();
      const notebook = existing[0] ?? createNotebookMeta();
      if (!existing[0]) {
        await repository.createNotebookRecord(notebook);
      }
      const data = await loadNotebookData(notebook);
      return {
        type: "boot-success",
        notebooks: existing.length > 0 ? existing : [notebook],
        notebook,
        ...data,
        tool:
          typeof window === "undefined"
            ? APP_DEFAULTS.defaultTool
            : loadPersistedTool(window.localStorage),
      };
    } catch (error) {
      return {
        type: "boot-failed",
        error: errorMessage(error, "Could not open the workspace."),
      };
    }
  };

  const performTransition = (
    failureMessage: string,
    work: () => Promise<{
      mode: "open-notebook" | "open-page" | "create-notebook" | "delete-page";
      notebook: NotebookMeta;
      pages: Record<number, PageDoc>;
      summaries?: PageSummary[];
      thumbnails?: Record<number, string>;
    }>,
  ) =>
    guarded(failureMessage, async () => {
      const result = await work();
      history.clear();
      lastCapture = null;
      return { type: "transition-success", ...result };
    });

  const performOpenNotebook = (notebookId: string) =>
    performTransition("Could not open notebook.", async () => {
      const notebook = await repository.getNotebook(notebookId);
      if (!notebook) {
        throw new Error(`Notebook not found: ${notebookId}`);
      }
      const data = await loadNotebookData(notebook);
      return { mode: "open-notebook", notebook, ...data };
    });

  const performOpenPage = (notebook: NotebookMeta) =>
    performTransition("Could not open page.", async () => ({
      mode: "open-page",
      notebook,
      pages: await repository.loadSpread(notebook),
    }));

  const performCreateNotebook = (title?: string) =>
    performTransition("Could not create notebook.", async () => {
      const notebook = createNotebookMeta({
        id: makeId(),
        title: normalizeNotebookTitle(title ?? ""),
      });
      await repository.createNotebookRecord(notebook);
      const data = await loadNotebookData(notebook);
      return { mode: "create-notebook", notebook, ...data };
    });

  const performDeleteNotebook = (notebookId: string) =>
    guarded("Could not delete notebook.", async () => {
      await repository.deleteNotebook(notebookId);
      return { type: "notebook-deleted", notebookId };
    });

  const performDeletePage = (
    effect: Extract<WorkspaceEffect, { type: "delete-page" }>,
  ) =>
    performTransition("Could not delete page.", async () => {
      await repository.deletePage(
        effect.notebook.id,
        effect.pageNumber,
        effect.notebook,
      );
      const data = await loadNotebookData(effect.notebook);
      return {
        mode: "delete-page",
        notebook: effect.notebook,
        ...data,
      };
    });

  const performPatchPageMetadata = async (
    effect: PatchMetadataEffect,
  ): Promise<WorkspaceEvent | null> => {
    try {
      const page =
        (await repository.loadPage(effect.notebookId, effect.pageNumber)) ??
        createPageDoc(effect.notebookId, effect.pageNumber);
      persistence.enqueue({ pages: [applyPageMetadata(page, effect)] });
      return null;
    } catch (error) {
      return {
        type: "save-failed",
        error: errorMessage(error, "Could not save page details."),
      };
    }
  };

  const captureSnapshot = async () => {
    if (
      typeof document === "undefined" ||
      document.visibilityState === "hidden"
    ) {
      return;
    }
    const workspace = editableWorkspace();
    if (!workspace) {
      return;
    }
    const pageNumber = workspace.activePageNumber;
    const page = workspace.pages[pageNumber];
    const notebookId = workspace.notebook.id;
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
      await repository.saveSnapshot({
        schema: "excalibooks.snapshot",
        version: 1,
        notebookId,
        pageNumber,
        svg,
        sourceUpdatedAt: page.updatedAt,
        createdAt: nowIso(),
      });
      lastCapture = { notebookId, pageNumber, updatedAt: page.updatedAt };
      dispatch({ type: "snapshot-captured", notebookId, pageNumber, svg });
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

  persistence = createWorkspacePersistence({
    saveChanges: (changes) => repository.saveWorkspaceChanges(changes),
    debounceMs: options.debounceMs ?? APP_DEFAULTS.persistence.saveDebounceMs,
    onStatus: (status) => {
      const event: WorkspaceEvent =
        status === "saving"
          ? { type: "save-started" }
          : status === "saved"
            ? { type: "save-succeeded" }
            : { type: "save-failed", error: "Could not save changes." };
      dispatch(event);
    },
  });

  const effectHandlers: EffectHandlers = {
    boot: () => performBoot(),
    "open-notebook": (effect) => performOpenNotebook(effect.notebookId),
    "open-page": (effect) => performOpenPage(effect.notebook),
    "create-notebook": (effect) => performCreateNotebook(effect.title),
    "delete-notebook": (effect) => performDeleteNotebook(effect.notebookId),
    "delete-page": (effect) => performDeletePage(effect),
    "save-changes": (effect) => {
      persistence.enqueue(effect);
      return null;
    },
    "patch-page-metadata": (effect) => performPatchPageMetadata(effect),
    "persist-tool": (effect) => {
      if (typeof window !== "undefined") {
        savePersistedTool(window.localStorage, effect.tool);
      }
      return null;
    },
  };

  const runEffect = (effect: WorkspaceEffect) => {
    const handler = effectHandlers[effect.type] as (
      value: WorkspaceEffect,
    ) => EffectResult | Promise<EffectResult>;
    void Promise.resolve(handler(effect))
      .then((result) => {
        if (result) {
          dispatch(result);
        }
      })
      .catch((error: unknown) => {
        notify(errorMessage(error, "Workspace operation failed."));
      });
  };

  const dispatch = (event: WorkspaceEvent): WorkspaceEffect[] => {
    const current = store.getState().workspace;
    const result = reduce(current, event);
    if (result.state !== current) {
      store.setState({ workspace: result.state });
    }
    for (const effect of result.effects) {
      runEffect(effect);
    }
    return result.effects;
  };

  const updateHistory = (direction: "undo" | "redo") => {
    const workspace = editableWorkspace();
    if (!workspace) {
      return;
    }
    const current = snapshotSpread(
      workspace.pages,
      workspace.activePageNumber,
      spreadPageNumbers(workspace.notebook),
    );
    const target = history[direction](current);
    if (!target) {
      return;
    }
    dispatch({
      type: "restore-pages",
      pages: pagesFromSnapshot(workspace.pages, target, nowIso()),
      activePageNumber: target.activePageNumber,
    });
  };

  const actions: WorkspaceActions = {
    boot: () => void dispatch({ type: "boot" }),
    goToPage: (pageNumber) => {
      const workspace = editableWorkspace();
      if (!workspace) {
        return;
      }
      const clamped = Math.min(
        workspace.notebook.pageCount,
        Math.max(1, pageNumber),
      );
      if (Math.floor((clamped - 1) / 2) === workspace.notebook.spreadIndex) {
        history.clear();
      }
      dispatch({ type: "open-page-requested", pageNumber });
    },
    moveSpread: (delta) => {
      const workspace = editableWorkspace();
      if (!workspace) {
        return;
      }
      const lastSpread = Math.max(
        0,
        Math.ceil(workspace.notebook.pageCount / 2) - 1,
      );
      const next = Math.min(
        lastSpread,
        Math.max(0, workspace.notebook.spreadIndex + delta),
      );
      if (next !== workspace.notebook.spreadIndex) {
        actions.goToPage(next * 2 + 1);
      }
    },
    openNotebook: (notebookId) =>
      void dispatch({ type: "open-notebook-requested", notebookId }),
    createNotebook: (title) =>
      void dispatch({ type: "create-notebook-requested", title }),
    deleteNotebook: (notebookId) =>
      void dispatch({ type: "delete-notebook-requested", notebookId }),
    renameNotebook: (notebookId, title) =>
      void dispatch({ type: "rename-notebook", notebookId, title }),
    setTool: (tool) => void dispatch({ type: "tool-changed", tool }),
    activatePage: (pageNumber) =>
      void dispatch({ type: "activate-page", pageNumber }),
    commitPage: (pageNumber, elements) => {
      const workspace = editableWorkspace();
      if (!workspace?.pages[pageNumber]) {
        return;
      }
      history.push(
        snapshotSpread(
          workspace.pages,
          workspace.activePageNumber,
          spreadPageNumbers(workspace.notebook),
        ),
      );
      dispatch({ type: "commit-page", pageNumber, elements });
    },
    renamePage: (pageNumber, name) =>
      void dispatch({ type: "rename-page", pageNumber, name }),
    deletePage: (pageNumber) =>
      void dispatch({ type: "delete-page-requested", pageNumber }),
    toggleFavorite: (pageNumber, favorite) => {
      const workspace = editableWorkspace();
      if (workspace) {
        dispatch({
          type: "toggle-favorite",
          notebookId: workspace.notebook.id,
          pageNumber,
          favorite,
        });
      }
    },
    setTransferHover: (sourcePageNumber, direction) =>
      void dispatch({ type: "transfer-hover", sourcePageNumber, direction }),
    requestTransfer: (sourcePageNumber, request) => {
      const workspace = editableWorkspace();
      if (!workspace || request.elements.length === 0) {
        return false;
      }
      const target = resolveTransferTarget(
        workspace.notebook,
        sourcePageNumber,
        request.direction,
      );
      if (
        target === null ||
        !workspace.pages[sourcePageNumber] ||
        !workspace.pages[target]
      ) {
        return false;
      }
      history.push(
        snapshotSpread(
          workspace.pages,
          workspace.activePageNumber,
          spreadPageNumbers(workspace.notebook),
        ),
      );
      return (
        dispatch({
          type: "transfer-requested",
          sourcePageNumber,
          direction: request.direction,
          elements: request.elements,
        }).length > 0
      );
    },
    undo: () => updateHistory("undo"),
    redo: () => updateHistory("redo"),
    insertImage: async (file) => {
      const workspace = editableWorkspace();
      if (!workspace) {
        return;
      }
      const notebookId = workspace.notebook.id;
      const pageNumber = workspace.activePageNumber;
      const key = editorKey(notebookId, pageNumber);
      const engine = editors.get(key);
      if (!engine) {
        return;
      }
      const stillCurrent = () => {
        const current = editableWorkspace();
        return (
          current !== null &&
          current.notebook.id === notebookId &&
          current.activePageNumber === pageNumber &&
          editors.get(key) === engine
        );
      };
      const assetId = makeId();
      await repository.saveAsset(notebookId, assetId, file);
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
    registerEditor: (notebookId, pageNumber, engine) => {
      const key = editorKey(notebookId, pageNumber);
      editors.set(key, engine);
      return () => {
        if (editors.get(key) === engine) {
          editors.delete(key);
        }
      };
    },
    withActiveEditor: (action) => {
      const workspace = editableWorkspace();
      if (!workspace) {
        return;
      }
      const engine = editors.get(
        editorKey(workspace.notebook.id, workspace.activePageNumber),
      );
      if (engine) {
        action(engine);
      }
    },
  };

  attachLifecycle();

  return {
    store,
    actions,
    destroy: () => {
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
}
