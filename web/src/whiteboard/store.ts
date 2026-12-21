import { createStore } from "zustand/vanilla";

import { putAssetUrl } from "./assets";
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
} from "./defaults";
import { dedupeElementsById, mergeTransferredElements } from "./elements";
import type { WhiteboardEngine } from "./engine";
import { clamp, clampElementsToPage } from "./geometry";
import { cloneElements, SpreadHistory, type SpreadSnapshot } from "./history";
import { publishSnapshot } from "./snapshot-bus";
import { whiteboardStorage } from "./storage";
import type {
  CommitReason,
  ElementTransferRequest,
  NotebookMeta,
  PageDoc,
  SceneElement,
  Tool,
  TransferDirection,
  WhiteboardStorage,
} from "./types";

export type SaveStatus = "loading" | "saving" | "saved" | "error";

const SNAPSHOT_INTERVAL_MS = 5000;

export interface WhiteboardState {
  /** All known notebooks, newest activity first (from `listNotebooks`). */
  notebooks: NotebookMeta[];
  /** The open notebook; `null` until `init` finishes. */
  meta: NotebookMeta | null;
  /** Page documents of the current spread, keyed by page number. */
  pages: Record<number, PageDoc>;
  activePageNumber: number;
  tool: Tool;
  status: SaveStatus;
  transferTargetPage: number | null;
  /** Bumped to make the sidebar refetch summaries. */
  summariesVersion: number;

  init: () => Promise<void>;
  createNotebook: (title?: string) => Promise<void>;
  switchNotebook: (notebookId: string) => Promise<void>;
  renameNotebook: (notebookId: string, rawTitle: string) => void;
  setTool: (tool: Tool) => void;
  goToPage: (pageNumber: number) => Promise<void>;
  moveSpread: (delta: number) => Promise<void>;
  activatePage: (pageNumber: number) => void;
  commitPage: (
    pageNumber: number,
    elements: SceneElement[],
    reason: CommitReason,
  ) => void;
  renamePage: (pageNumber: number, rawName: string) => void;
  toggleFavorite: (pageNumber: number, favorite: boolean) => void;
  setEngine: (pageNumber: number, engine: WhiteboardEngine | null) => void;
  undo: () => void;
  redo: () => void;
  setTransferHover: (
    sourcePageNumber: number,
    direction: TransferDirection | null,
  ) => void;
  requestTransfer: (
    sourcePageNumber: number,
    request: ElementTransferRequest,
  ) => boolean;
  withEngine: (action: (engine: WhiteboardEngine) => void) => void;
  insertImage: (file: File) => Promise<void>;
}

function snapshotSpread(
  pages: Record<number, PageDoc>,
  activePageNumber: number,
  pageNumbers: readonly number[],
): SpreadSnapshot {
  const snapshot: SpreadSnapshot = {
    activePageNumber,
    pages: {},
  };
  for (const pageNumber of pageNumbers) {
    const page = pages[pageNumber];
    if (page) {
      snapshot.pages[pageNumber] = cloneElements(page.elements);
    }
  }
  return snapshot;
}

async function loadSpreadPages(
  storage: WhiteboardStorage,
  meta: NotebookMeta,
): Promise<Record<number, PageDoc>> {
  const entries = await Promise.all(
    spreadPageNumbers(meta).map(async (pageNumber) => {
      const existing = await storage.loadPage(meta.id, pageNumber);
      const page = existing ?? createPageDoc(meta.id, pageNumber);
      const elements = dedupeElementsById(page.elements);
      if (elements.length === page.elements.length) {
        return [pageNumber, page] as const;
      }
      const repaired: PageDoc = {
        ...page,
        elements,
        updatedAt: nowIso(),
      };
      await storage.savePage(repaired);
      return [pageNumber, repaired] as const;
    }),
  );
  return Object.fromEntries(entries);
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
 * Builds a whiteboard store bound to `storage`.
 *
 * Reactive state lives in the store; imperative machinery that must never
 * trigger renders (engines, undo history, debounce timers, thumbnail capture)
 * lives in the factory closure and is reached from actions via `get()`.
 */
export function createWhiteboardStore(storage: WhiteboardStorage) {
  const engines = new Map<number, WhiteboardEngine>();
  const history = new SpreadHistory();
  const saveTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const pendingSaves = new Map<number, PageDoc>();
  let lastCapture: { pageNumber: number; updatedAt: string } | null = null;
  let listenersAttached = false;
  let initPromise: Promise<void> | null = null;
  let switchGeneration = 0;

  return createStore<WhiteboardState>()((set, get) => {
    const flushPendingSaves = () => {
      for (const timer of saveTimers.values()) {
        clearTimeout(timer);
      }
      saveTimers.clear();
      for (const page of pendingSaves.values()) {
        void storage.savePage(page);
      }
      pendingSaves.clear();
    };

    const scheduleSave = (page: PageDoc) => {
      const existing = saveTimers.get(page.pageNumber);
      if (existing) {
        clearTimeout(existing);
      }
      set({ status: "saving" });
      pendingSaves.set(page.pageNumber, page);
      const timer = setTimeout(() => {
        saveTimers.delete(page.pageNumber);
        pendingSaves.delete(page.pageNumber);
        void storage
          .savePage(page)
          .then(() => set({ status: "saved" }))
          .catch(() => set({ status: "error" }));
      }, APP_DEFAULTS.persistence.saveDebounceMs);
      saveTimers.set(page.pageNumber, timer);
    };

    const recordHistory = () => {
      const current = get().meta;
      if (!current) {
        return;
      }
      history.push(
        snapshotSpread(
          get().pages,
          get().activePageNumber,
          spreadPageNumbers(current),
        ),
      );
    };

    const applySpreadSnapshot = (snapshot: SpreadSnapshot) => {
      const nextPages = { ...get().pages };
      const pageNumbers = Object.keys(snapshot.pages).map(Number);
      for (const pageNumber of pageNumbers) {
        const current = nextPages[pageNumber];
        if (!current) {
          continue;
        }
        nextPages[pageNumber] = {
          ...current,
          elements: dedupeElementsById(
            cloneElements(snapshot.pages[pageNumber]),
          ),
          updatedAt: nowIso(),
        };
      }
      set({ pages: nextPages });
      for (const pageNumber of pageNumbers) {
        const page = nextPages[pageNumber];
        if (!page) {
          continue;
        }
        engines.get(pageNumber)?.replaceElements(page.elements);
        scheduleSave(page);
      }
      get().activatePage(snapshot.activePageNumber);
      set({ transferTargetPage: null });
    };

    const captureSnapshot = async () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      const currentMeta = get().meta;
      const pageNumber = get().activePageNumber;
      const page = get().pages[pageNumber];
      if (!currentMeta || !page) {
        return;
      }
      const last = lastCapture;
      if (
        last &&
        last.pageNumber === pageNumber &&
        last.updatedAt === page.updatedAt
      ) {
        return;
      }
      const engine = engines.get(pageNumber);
      if (!engine) {
        return;
      }
      try {
        const thumbnail = engine.captureThumbnail();
        await storage.savePageSnapshot({
          schema: "excalibooks.snapshot",
          version: 1,
          notebookId: currentMeta.id,
          pageNumber,
          svg: thumbnail,
          sourceUpdatedAt: page.updatedAt,
          createdAt: nowIso(),
        });
        lastCapture = { pageNumber, updatedAt: page.updatedAt };
        if (get().meta?.id === currentMeta.id) {
          publishSnapshot(pageNumber, thumbnail);
        }
      } catch {}
    };

    const attachListeners = () => {
      if (listenersAttached || typeof document === "undefined") {
        return;
      }
      listenersAttached = true;
      const handleVisibility = () => {
        if (document.visibilityState === "hidden") {
          flushPendingSaves();
        }
      };
      document.addEventListener("visibilitychange", handleVisibility);
      window.addEventListener("pagehide", flushPendingSaves);
      setInterval(() => {
        void captureSnapshot();
      }, SNAPSHOT_INTERVAL_MS);
    };

    return {
      notebooks: [],
      meta: null,
      pages: {},
      activePageNumber: 1,
      tool:
        typeof window === "undefined"
          ? APP_DEFAULTS.defaultTool
          : loadPersistedTool(window.localStorage),
      status: "loading",
      transferTargetPage: null,
      summariesVersion: 0,

      init: async () => {
        if (initPromise) {
          return initPromise;
        }
        initPromise = (async () => {
          try {
            let notebooks = await storage.listNotebooks();
            let notebook = notebooks[0];
            if (!notebook) {
              notebook = createNotebookMeta();
              await storage.saveNotebook(notebook);
              notebooks = [notebook];
            } else if (!notebook.pagesSeeded) {
              await storage.seedMissingPages(notebook.id, notebook.pageCount);
              notebook = { ...notebook, pagesSeeded: true };
              await storage.saveNotebook(notebook);
              notebooks = notebooks.map((row) =>
                row.id === notebook.id ? notebook : row,
              );
            }
            const spread = await loadSpreadPages(storage, notebook);
            set({
              notebooks,
              meta: notebook,
              pages: spread,
              activePageNumber: notebook.activePageNumber,
              status: "saved",
            });
            attachListeners();
          } catch {
            set({ status: "error" });
          }
        })();
        return initPromise;
      },

      createNotebook: async (title) => {
        const meta = createNotebookMeta({
          id: makeId(),
          title: normalizeNotebookTitle(title ?? ""),
        });
        await storage.saveNotebook(meta);
        set((state) => ({ notebooks: [meta, ...state.notebooks] }));
        await get().switchNotebook(meta.id);
      },

      switchNotebook: async (notebookId) => {
        if (get().meta?.id === notebookId) {
          return;
        }
        const generation = ++switchGeneration;
        flushPendingSaves();
        set({ status: "saving" });
        try {
          const notebook = await storage.loadNotebook(notebookId);
          if (!notebook) {
            throw new Error(`Notebook not found: ${notebookId}`);
          }
          const spread = await loadSpreadPages(storage, notebook);
          if (generation !== switchGeneration) {
            return;
          }
          history.clear();
          lastCapture = null;
          set({
            meta: notebook,
            pages: spread,
            activePageNumber: notebook.activePageNumber,
            transferTargetPage: null,
            status: "saved",
          });
        } catch {
          if (generation === switchGeneration) {
            set({ status: "error" });
          }
        }
      },

      renameNotebook: (notebookId, rawTitle) => {
        const { meta, notebooks } = get();
        const target = notebooks.find((row) => row.id === notebookId);
        if (!target) {
          return;
        }
        const title = normalizeNotebookTitle(rawTitle);
        if (title === target.title) {
          return;
        }
        const updated: NotebookMeta = {
          ...target,
          title,
          updatedAt: nowIso(),
        };
        const next: Partial<WhiteboardState> = {
          notebooks: notebooks.map((row) =>
            row.id === notebookId ? updated : row,
          ),
        };
        if (meta?.id === notebookId) {
          next.meta = updated;
        }
        set(next);
        void storage.saveNotebook(updated);
      },

      setTool: (tool) => {
        set({ tool });
        if (typeof window !== "undefined") {
          savePersistedTool(window.localStorage, tool);
        }
      },

      goToPage: async (pageNumber) => {
        const current = get().meta;
        if (!current) {
          return;
        }
        const generation = switchGeneration;
        const clamped = clamp(pageNumber, 1, current.pageCount);
        const nextSpread = Math.floor((clamped - 1) / 2);
        const sameSpread = nextSpread === current.spreadIndex;
        const nextMeta: NotebookMeta = {
          ...current,
          spreadIndex: nextSpread,
          activePageNumber: clamped,
          updatedAt: nowIso(),
        };
        history.clear();
        set({
          meta: nextMeta,
          transferTargetPage: null,
          status: "saving",
        });
        try {
          if (!sameSpread) {
            const nextPages = await loadSpreadPages(storage, nextMeta);
            if (generation !== switchGeneration) {
              return;
            }
            set({ pages: nextPages });
          }
          set({ activePageNumber: clamped });
          await storage.saveNotebook(nextMeta);
          if (generation !== switchGeneration) {
            return;
          }
          set((state) => ({
            status: "saved",
            summariesVersion: state.summariesVersion + 1,
          }));
        } catch {
          if (generation === switchGeneration) {
            set({ status: "error" });
          }
        }
      },

      moveSpread: async (delta) => {
        const current = get().meta;
        if (!current) {
          return;
        }
        const lastSpread = Math.max(0, Math.ceil(current.pageCount / 2) - 1);
        const nextIndex = clamp(current.spreadIndex + delta, 0, lastSpread);
        if (nextIndex === current.spreadIndex) {
          return;
        }
        await get().goToPage(nextIndex * 2 + 1);
      },

      activatePage: (pageNumber) => {
        if (pageNumber === get().activePageNumber) {
          return;
        }
        set({ activePageNumber: pageNumber });
        const current = get().meta;
        if (!current) {
          return;
        }
        const nextMeta: NotebookMeta = {
          ...current,
          activePageNumber: pageNumber,
          updatedAt: nowIso(),
        };
        set({ meta: nextMeta });
        void storage.saveNotebook(nextMeta);
      },

      commitPage: (pageNumber, elements, _reason) => {
        const current = get().pages[pageNumber];
        if (!current) {
          return;
        }
        recordHistory();
        const updated: PageDoc = {
          ...current,
          elements: dedupeElementsById(elements),
          updatedAt: nowIso(),
        };
        set((state) => ({ pages: { ...state.pages, [pageNumber]: updated } }));
        scheduleSave(updated);
      },

      renamePage: (pageNumber, rawName) => {
        const current = get().pages[pageNumber];
        if (!current) {
          return;
        }
        const name = normalizePageName(rawName);
        if (name === normalizePageName(current.name)) {
          return;
        }
        const updated: PageDoc = { ...current, updatedAt: nowIso() };
        if (name) {
          updated.name = name;
        } else {
          delete updated.name;
        }
        set((state) => ({
          pages: { ...state.pages, [pageNumber]: updated },
          summariesVersion: state.summariesVersion + 1,
        }));
        scheduleSave(updated);
      },

      toggleFavorite: (pageNumber, favorite) => {
        const generation = switchGeneration;
        const apply = (page: PageDoc) => {
          if (generation !== switchGeneration) {
            return;
          }
          const updated: PageDoc = { ...page, updatedAt: nowIso() };
          if (favorite) {
            updated.favorite = true;
          } else {
            delete updated.favorite;
          }
          set((state) => ({
            pages: { ...state.pages, [pageNumber]: updated },
            summariesVersion: state.summariesVersion + 1,
          }));
          scheduleSave(updated);
        };
        const inMemory = get().pages[pageNumber];
        if (inMemory) {
          apply(inMemory);
          return;
        }
        const notebookId = get().meta?.id;
        if (!notebookId) {
          return;
        }
        void storage.loadPage(notebookId, pageNumber).then((page) => {
          if (page) {
            apply(page);
          }
        });
      },

      setEngine: (pageNumber, engine) => {
        if (engine) {
          engines.set(pageNumber, engine);
        } else {
          engines.delete(pageNumber);
        }
      },

      undo: () => {
        const current = get().meta;
        if (!current) {
          return;
        }
        const previous = history.undo(
          snapshotSpread(
            get().pages,
            get().activePageNumber,
            spreadPageNumbers(current),
          ),
        );
        if (previous) {
          applySpreadSnapshot(previous);
        }
      },

      redo: () => {
        const current = get().meta;
        if (!current) {
          return;
        }
        const next = history.redo(
          snapshotSpread(
            get().pages,
            get().activePageNumber,
            spreadPageNumbers(current),
          ),
        );
        if (next) {
          applySpreadSnapshot(next);
        }
      },

      setTransferHover: (sourcePageNumber, direction) => {
        const current = get().meta;
        if (!current || !direction) {
          set({ transferTargetPage: null });
          return;
        }
        const [leftPage, rightPage] = spreadPageNumbers(current);
        if (sourcePageNumber === leftPage && direction === "right") {
          set({ transferTargetPage: rightPage });
        } else if (sourcePageNumber === rightPage && direction === "left") {
          set({ transferTargetPage: leftPage });
        } else {
          set({ transferTargetPage: null });
        }
      },

      requestTransfer: (sourcePageNumber, request) => {
        const current = get().meta;
        if (!current) {
          return false;
        }
        const [leftPage, rightPage] = spreadPageNumbers(current);
        const targetPageNumber =
          sourcePageNumber === leftPage && request.direction === "right"
            ? rightPage
            : sourcePageNumber === rightPage && request.direction === "left"
              ? leftPage
              : null;
        if (targetPageNumber === null) {
          return false;
        }
        const sourcePage = get().pages[sourcePageNumber];
        const targetPage = get().pages[targetPageNumber];
        if (!sourcePage || !targetPage) {
          return false;
        }
        const deltaX =
          request.direction === "right"
            ? -current.pageSize.width
            : current.pageSize.width;
        const transferred = cloneElements(request.elements);
        if (transferred.length === 0) {
          return false;
        }
        for (const element of transferred) {
          element.x += deltaX;
        }
        clampElementsToPage(transferred, current.pageSize);
        const ids = new Set(transferred.map((element) => element.id));
        const sourceElements = sourcePage.elements.filter(
          (element) => !ids.has(element.id),
        );
        const targetElements = mergeTransferredElements(
          targetPage.elements,
          transferred,
        );

        recordHistory();
        const updatedAt = nowIso();
        const nextSource: PageDoc = {
          ...sourcePage,
          elements: sourceElements,
          updatedAt,
        };
        const nextTarget: PageDoc = {
          ...targetPage,
          elements: targetElements,
          updatedAt,
        };
        set((state) => ({
          pages: {
            ...state.pages,
            [sourcePageNumber]: nextSource,
            [targetPageNumber]: nextTarget,
          },
        }));
        scheduleSave(nextSource);
        scheduleSave(nextTarget);
        engines.get(targetPageNumber)?.replaceElements(
          targetElements,
          transferred.map((element) => element.id),
        );
        get().activatePage(targetPageNumber);
        set({ transferTargetPage: null });
        return true;
      },

      withEngine: (action) => {
        const engine = engines.get(get().activePageNumber);
        if (engine) {
          action(engine);
        }
      },

      insertImage: async (file) => {
        const engine = engines.get(get().activePageNumber);
        if (!engine) {
          return;
        }
        try {
          const assetId = makeId();
          await storage.putAsset(assetId, file);
          const url = putAssetUrl(assetId, file);
          const dimensions = await imageDimensions(url);
          await engine.insertImage({
            assetId,
            url,
            width: dimensions.width,
            height: dimensions.height,
          });
        } catch {
          set({ status: "error" });
        }
      },
    };
  });
}

export type WhiteboardStore = ReturnType<typeof createWhiteboardStore>;

/**
 * Stable action bindings into a store — the commander pattern: callers get a
 * fixed API of thunks and never touch store internals, so the backing state
 * library can be swapped without touching consumers. Each thunk re-reads the
 * store at call time, so it never captures stale state.
 */
export type ActionKeys = {
  [Key in keyof WhiteboardState]: WhiteboardState[Key] extends (
    ...args: never[]
  ) => unknown
    ? Key
    : never;
}[keyof WhiteboardState];

export type WhiteboardCommander = Pick<WhiteboardState, ActionKeys>;

export function createCommander(store: WhiteboardStore): WhiteboardCommander {
  const state = () => store.getState();
  return {
    init: () => state().init(),
    createNotebook: (title) => state().createNotebook(title),
    switchNotebook: (notebookId) => state().switchNotebook(notebookId),
    renameNotebook: (notebookId, rawTitle) =>
      state().renameNotebook(notebookId, rawTitle),
    setTool: (tool) => state().setTool(tool),
    goToPage: (pageNumber) => state().goToPage(pageNumber),
    moveSpread: (delta) => state().moveSpread(delta),
    activatePage: (pageNumber) => state().activatePage(pageNumber),
    commitPage: (pageNumber, elements, reason) =>
      state().commitPage(pageNumber, elements, reason),
    renamePage: (pageNumber, rawName) =>
      state().renamePage(pageNumber, rawName),
    toggleFavorite: (pageNumber, favorite) =>
      state().toggleFavorite(pageNumber, favorite),
    setEngine: (pageNumber, engine) => state().setEngine(pageNumber, engine),
    undo: () => state().undo(),
    redo: () => state().redo(),
    setTransferHover: (sourcePageNumber, direction) =>
      state().setTransferHover(sourcePageNumber, direction),
    requestTransfer: (sourcePageNumber, request) =>
      state().requestTransfer(sourcePageNumber, request),
    withEngine: (action) => state().withEngine(action),
    insertImage: (file) => state().insertImage(file),
  };
}

export const whiteboardStore = createWhiteboardStore(whiteboardStorage);
export const whiteboardCommander = createCommander(whiteboardStore);
