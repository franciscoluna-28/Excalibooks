import { assign, fromPromise, setup } from "xstate";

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
import {
  mergeTransferredElements,
  getPageContentText,
} from "@/whiteboard/elements";
import { clamp, clampElementsToPage } from "@/whiteboard/geometry";
import { cloneElements } from "@/whiteboard/history";
import type {
  NotebookMeta,
  PageDoc,
  PageSummary,
  TransferDirection,
} from "@/whiteboard/types";

import type { WhiteboardDatabase } from "./db";
import type { WorkspacePersistence } from "./persistence";
import type { WorkspaceContext, WorkspaceEvent } from "./types";

export type {
  SaveStatus,
  WorkspaceContext,
  WorkspaceEvent,
} from "./types";

interface MachineDeps {
  database: WhiteboardDatabase;
  persistence: WorkspacePersistence;
  onStructureChange: () => void;
  notify: (message: string) => void;
}

interface PageMetadataPatch {
  notebookId: string;
  pageNumber: number;
  name?: string | null;
  favorite?: boolean;
  updatedAt: string;
}

type OpenPageInput = { notebook: NotebookMeta; pageNumber: number };
type DeletePageInput = { notebook: NotebookMeta; pageNumber: number };
type CreateNotebookInput = { title?: string };

const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

function summaryForPage(page: PageDoc): PageSummary {
  return {
    pageNumber: page.pageNumber,
    name: page.name,
    favorite: page.favorite === true,
    hasContent: page.elements.length > 0,
    contentText: getPageContentText(page.elements),
    updatedAt: page.updatedAt,
  };
}

function withUpdatedPages(
  context: WorkspaceContext,
  pages: readonly PageDoc[],
): Pick<WorkspaceContext, "pages" | "summaries"> {
  const nextPages = { ...context.pages };
  for (const page of pages) {
    nextPages[page.pageNumber] = page;
  }
  const byPage = new Map(
    pages.map((page) => [page.pageNumber, summaryForPage(page)]),
  );
  return {
    pages: nextPages,
    summaries: context.summaries.map(
      (summary) => byPage.get(summary.pageNumber) ?? summary,
    ),
  };
}

function updatedNotebook(
  context: WorkspaceContext,
  notebook: NotebookMeta,
): Pick<WorkspaceContext, "notebook" | "notebooks"> {
  return {
    notebook:
      context.notebook?.id === notebook.id ? notebook : context.notebook,
    notebooks: context.notebooks.map((row) =>
      row.id === notebook.id ? notebook : row,
    ),
  };
}

export function resolveTransferTarget(
  notebook: NotebookMeta,
  sourcePageNumber: number,
  direction: TransferDirection,
): number | null {
  const [leftPage, rightPage] = spreadPageNumbers(notebook);
  if (sourcePageNumber === leftPage && direction === "right") {
    return rightPage;
  }
  if (sourcePageNumber === rightPage && direction === "left") {
    return leftPage;
  }
  return null;
}

function applyPageMetadata(
  page: PageDoc,
  patch: Pick<PageMetadataPatch, "name" | "favorite" | "updatedAt">,
): PageDoc {
  const next: PageDoc = { ...page, updatedAt: patch.updatedAt };
  if (patch.name !== undefined) {
    const name = normalizePageName(patch.name);
    if (name) {
      next.name = name;
    } else {
      delete next.name;
    }
  }
  if (patch.favorite !== undefined) {
    if (patch.favorite) {
      next.favorite = true;
    } else {
      delete next.favorite;
    }
  }
  return next;
}

export function selectVisiblePages(context: WorkspaceContext): number[] {
  return context.notebook ? spreadPageNumbers(context.notebook) : [];
}

export function selectCurrentNotebookId(
  context: WorkspaceContext,
): string | null {
  return context.notebook?.id ?? null;
}

export function selectIsSaving(context: WorkspaceContext): boolean {
  return context.saveStatus === "saving";
}

export function selectHasSaveError(context: WorkspaceContext): boolean {
  return context.saveStatus === "error";
}

export function selectHasNext(context: WorkspaceContext): boolean {
  if (!context.notebook) {
    return false;
  }
  const lastSpread = Math.max(0, Math.ceil(context.notebook.pageCount / 2) - 1);
  return context.notebook.spreadIndex < lastSpread;
}

export function selectHasPrevious(context: WorkspaceContext): boolean {
  return Boolean(context.notebook && context.notebook.spreadIndex > 0);
}

export function createWorkspaceMachine({
  database,
  persistence,
  onStructureChange,
  notify,
}: MachineDeps) {
  const initialTool =
    typeof window === "undefined"
      ? APP_DEFAULTS.defaultTool
      : loadPersistedTool(window.localStorage);

  const loadNotebookData = async (notebook: NotebookMeta) => {
    const [pages, summaries, thumbnails] = await Promise.all([
      database.loadSpread(notebook),
      database.loadPageSummaries(notebook),
      database.loadSnapshots(notebook.id, notebook.pageCount),
    ]);
    return { pages, summaries, thumbnails };
  };

  const flushSaves = async () => {
    if (!(await persistence.flush())) {
      throw new Error("Could not save pending changes.");
    }
  };

  const persistPageMetadata = async (patch: PageMetadataPatch) => {
    try {
      const page =
        (await database.loadPage(patch.notebookId, patch.pageNumber)) ??
        createPageDoc(patch.notebookId, patch.pageNumber);
      persistence.enqueue({ pages: [applyPageMetadata(page, patch)] });
    } catch (error) {
      notify(errorMessage(error, "Could not save page details."));
    }
  };

  return setup({
    types: {
      context: {} as WorkspaceContext,
      events: {} as WorkspaceEvent,
    },
    actors: {
      boot: fromPromise(async () => {
        const existing = await database.listNotebooks();
        const notebook = existing[0] ?? createNotebookMeta();
        if (!existing[0]) {
          await database.createNotebookRecord(notebook);
        }
        return {
          notebooks: existing.length > 0 ? existing : [notebook],
          notebook,
          ...(await loadNotebookData(notebook)),
        };
      }),
      openNotebook: fromPromise(async ({ input }: { input: string }) => {
        await flushSaves();
        const notebook = await database.getNotebook(input);
        if (!notebook) {
          throw new Error(`Notebook not found: ${input}`);
        }
        return {
          notebook,
          ...(await loadNotebookData(notebook)),
        };
      }),
      openPage: fromPromise(async ({ input }: { input: OpenPageInput }) => {
        await flushSaves();
        const pageNumber = clamp(input.pageNumber, 1, input.notebook.pageCount);
        const notebook: NotebookMeta = {
          ...input.notebook,
          spreadIndex: Math.floor((pageNumber - 1) / 2),
          activePageNumber: pageNumber,
          updatedAt: nowIso(),
        };
        const pages = await database.loadSpread(notebook);
        persistence.enqueue({ notebooks: [notebook] });
        return { notebook, pages, activePageNumber: pageNumber };
      }),
      createNotebook: fromPromise(
        async ({ input }: { input: CreateNotebookInput }) => {
          await flushSaves();
          const notebook = createNotebookMeta({
            id: makeId(),
            title: normalizeNotebookTitle(input.title ?? ""),
          });
          await database.createNotebookRecord(notebook);
          return {
            notebook,
            ...(await loadNotebookData(notebook)),
          };
        },
      ),
      deleteNotebook: fromPromise(async ({ input }: { input: string }) => {
        await flushSaves();
        await database.deleteNotebook(input);
        return input;
      }),
      deletePage: fromPromise(async ({ input }: { input: DeletePageInput }) => {
        await flushSaves();
        const pageCount = input.notebook.pageCount - 1;
        let activePageNumber = input.notebook.activePageNumber;
        if (activePageNumber > input.pageNumber) {
          activePageNumber -= 1;
        } else if (activePageNumber === input.pageNumber) {
          activePageNumber = Math.min(input.pageNumber, pageCount);
        }
        activePageNumber = clamp(activePageNumber, 1, pageCount);
        const notebook: NotebookMeta = {
          ...input.notebook,
          pageCount,
          activePageNumber,
          spreadIndex: Math.floor((activePageNumber - 1) / 2),
          updatedAt: nowIso(),
        };
        await database.deletePage(
          input.notebook.id,
          input.pageNumber,
          notebook,
        );
        return {
          notebook,
          ...(await loadNotebookData(notebook)),
        };
      }),
    },
    guards: {
      differentNotebook: ({ context, event }) =>
        context.notebook?.id !==
        (event as Extract<WorkspaceEvent, { type: "OPEN_NOTEBOOK" }>)
          .notebookId,
      sameSpread: ({ context, event }) => {
        if (!context.notebook) {
          return false;
        }
        const pageNumber = clamp(
          (event as Extract<WorkspaceEvent, { type: "OPEN_PAGE" }>).pageNumber,
          1,
          context.notebook.pageCount,
        );
        return (
          Math.floor((pageNumber - 1) / 2) === context.notebook.spreadIndex
        );
      },
      canDeleteNotebook: ({ context, event }) =>
        context.notebook?.id !==
        (event as Extract<WorkspaceEvent, { type: "DELETE_NOTEBOOK" }>)
          .notebookId,
      canDeletePage: ({ context, event }) =>
        Boolean(
          context.notebook &&
            context.notebook.pageCount > 1 &&
            (event as Extract<WorkspaceEvent, { type: "DELETE_PAGE" }>)
              .pageNumber >= 1 &&
            (event as Extract<WorkspaceEvent, { type: "DELETE_PAGE" }>)
              .pageNumber <= context.notebook.pageCount,
        ),
    },
    actions: {
      notifyError: ({ event }) => {
        const error = (event as { error?: unknown }).error;
        notify(errorMessage(error, "Workspace operation failed."));
      },
      clearStructureState: () => {
        onStructureChange();
      },
      setSaveStatus: assign({
        saveStatus: ({ event }) =>
          event.type === "SAVE_STATUS" ? event.status : "idle",
      }),
    },
  }).createMachine({
    id: "workspace",
    initial: "idle",
    context: {
      notebooks: [],
      notebook: null,
      pages: {},
      summaries: [],
      thumbnails: {},
      activePageNumber: 1,
      tool: initialTool,
      transferTargetPage: null,
      saveStatus: "idle",
      revisions: {},
    },
    states: {
      idle: {
        on: {
          BOOT: "booting",
        },
      },
      booting: {
        invoke: {
          src: "boot",
          onDone: {
            target: "ready",
            actions: assign(({ event }) => ({
              notebooks: event.output.notebooks,
              notebook: event.output.notebook,
              pages: event.output.pages,
              summaries: event.output.summaries,
              thumbnails: event.output.thumbnails,
              activePageNumber: event.output.notebook.activePageNumber,
              saveStatus: "idle",
              transferTargetPage: null,
              revisions: {},
            })),
          },
          onError: "failed",
        },
      },
      failed: {
        on: {
          BOOT: "booting",
        },
      },
      ready: {
        initial: "idle",
        on: {
          SAVE_STATUS: {
            actions: "setSaveStatus",
          },
        },
        states: {
          idle: {
            on: {
              OPEN_NOTEBOOK: {
                guard: "differentNotebook",
                target: "openingNotebook",
              },
              OPEN_PAGE: [
                {
                  guard: "sameSpread",
                  actions: assign(({ context, event }) => {
                    const current = context.notebook;
                    if (!current) {
                      return {};
                    }
                    const pageNumber = clamp(
                      event.pageNumber,
                      1,
                      current.pageCount,
                    );
                    const notebook = {
                      ...current,
                      activePageNumber: pageNumber,
                      updatedAt: nowIso(),
                    };
                    persistence.enqueue({ notebooks: [notebook] });
                    onStructureChange();
                    return {
                      notebook,
                      activePageNumber: pageNumber,
                      transferTargetPage: null,
                    };
                  }),
                },
                {
                  target: "openingPage",
                },
              ],
              CREATE_NOTEBOOK: "creatingNotebook",
              DELETE_NOTEBOOK: {
                guard: "canDeleteNotebook",
                target: "deletingNotebook",
              },
              DELETE_PAGE: {
                guard: "canDeletePage",
                target: "deletingPage",
              },
              RENAME_NOTEBOOK: {
                actions: assign(({ context, event }) => {
                  const target = context.notebooks.find(
                    (notebook) => notebook.id === event.notebookId,
                  );
                  if (!target) {
                    return {};
                  }
                  const title = normalizeNotebookTitle(event.title);
                  if (title === target.title) {
                    return {};
                  }
                  const notebook = { ...target, title, updatedAt: nowIso() };
                  persistence.enqueue({ notebooks: [notebook] });
                  return updatedNotebook(context, notebook);
                }),
              },
              TOOL_CHANGED: {
                actions: assign(({ context, event }) => {
                  if (context.tool === event.tool) {
                    return {};
                  }
                  if (typeof window !== "undefined") {
                    savePersistedTool(window.localStorage, event.tool);
                  }
                  return { tool: event.tool };
                }),
              },
              ACTIVATE_PAGE: {
                actions: assign(({ context, event }) => {
                  const current = context.notebook;
                  if (
                    !current ||
                    !context.pages[event.pageNumber] ||
                    context.activePageNumber === event.pageNumber
                  ) {
                    return {};
                  }
                  const notebook = {
                    ...current,
                    activePageNumber: event.pageNumber,
                    updatedAt: nowIso(),
                  };
                  persistence.enqueue({ notebooks: [notebook] });
                  return {
                    notebook,
                    activePageNumber: event.pageNumber,
                  };
                }),
              },
              COMMIT_PAGE: {
                actions: assign(({ context, event }) => {
                  const current = context.pages[event.pageNumber];
                  if (!current) {
                    return {};
                  }
                  const page: PageDoc = {
                    ...current,
                    elements: event.elements,
                    updatedAt: nowIso(),
                  };
                  persistence.enqueue({ pages: [page] });
                  return withUpdatedPages(context, [page]);
                }),
              },
              RENAME_PAGE: {
                actions: assign(({ context, event }) => {
                  const loaded = context.pages[event.pageNumber];
                  if (!loaded) {
                    return {};
                  }
                  const name = normalizePageName(event.name);
                  if (name === normalizePageName(loaded.name)) {
                    return {};
                  }
                  const page: PageDoc = {
                    ...loaded,
                    updatedAt: nowIso(),
                  };
                  if (name) {
                    page.name = name;
                  } else {
                    delete page.name;
                  }
                  persistence.enqueue({ pages: [page] });
                  return withUpdatedPages(context, [page]);
                }),
              },
              TOGGLE_FAVORITE: {
                actions: assign(({ context, event }) => {
                  if (event.notebookId !== context.notebook?.id) {
                    return {};
                  }
                  const summary = context.summaries.find(
                    (row) => row.pageNumber === event.pageNumber,
                  );
                  if (!summary || summary.favorite === event.favorite) {
                    return {};
                  }
                  const updatedAt = nowIso();
                  const loaded = context.pages[event.pageNumber];
                  if (loaded) {
                    const page: PageDoc = { ...loaded, updatedAt };
                    if (event.favorite) {
                      page.favorite = true;
                    } else {
                      delete page.favorite;
                    }
                    persistence.enqueue({ pages: [page] });
                    return withUpdatedPages(context, [page]);
                  }
                  void persistPageMetadata({
                    notebookId: event.notebookId,
                    pageNumber: event.pageNumber,
                    favorite: event.favorite,
                    updatedAt,
                  });
                  return {
                    summaries: context.summaries.map((row) =>
                      row.pageNumber === event.pageNumber
                        ? {
                            ...row,
                            favorite: event.favorite,
                            updatedAt,
                          }
                        : row,
                    ),
                  };
                }),
              },
              TRANSFER_HOVER: {
                actions: assign(({ context, event }) => {
                  const current = context.notebook;
                  const target =
                    current && event.direction
                      ? resolveTransferTarget(
                          current,
                          event.sourcePageNumber,
                          event.direction,
                        )
                      : null;
                  if (context.transferTargetPage === target) {
                    return {};
                  }
                  return { transferTargetPage: target };
                }),
              },
              TRANSFER: {
                actions: assign(({ context, event }) => {
                  const current = context.notebook;
                  if (!current || event.elements.length === 0) {
                    return {};
                  }
                  const targetPageNumber = resolveTransferTarget(
                    current,
                    event.sourcePageNumber,
                    event.direction,
                  );
                  const sourcePage = context.pages[event.sourcePageNumber];
                  const targetPage =
                    targetPageNumber === null
                      ? undefined
                      : context.pages[targetPageNumber];
                  if (targetPageNumber === null || !sourcePage || !targetPage) {
                    return {};
                  }
                  const transferred = cloneElements(event.elements);
                  const deltaX =
                    event.direction === "right"
                      ? -current.pageSize.width
                      : current.pageSize.width;
                  for (const element of transferred) {
                    element.x += deltaX;
                  }
                  clampElementsToPage(transferred, current.pageSize);
                  const ids = new Set(transferred.map((element) => element.id));
                  const updatedAt = nowIso();
                  const nextSource: PageDoc = {
                    ...sourcePage,
                    elements: sourcePage.elements.filter(
                      (element) => !ids.has(element.id),
                    ),
                    updatedAt,
                  };
                  const nextTarget: PageDoc = {
                    ...targetPage,
                    elements: mergeTransferredElements(
                      targetPage.elements,
                      transferred,
                    ),
                    updatedAt,
                  };
                  const notebook = {
                    ...current,
                    activePageNumber: targetPageNumber,
                    updatedAt,
                  };
                  persistence.enqueue({
                    pages: [nextSource, nextTarget],
                    notebooks: [notebook],
                  });
                  return {
                    ...withUpdatedPages(context, [nextSource, nextTarget]),
                    notebook,
                    activePageNumber: targetPageNumber,
                    transferTargetPage: null,
                    revisions: {
                      ...context.revisions,
                      [targetPageNumber]:
                        (context.revisions[targetPageNumber] ?? 0) + 1,
                    },
                  };
                }),
              },
              RESTORE_PAGES: {
                actions: assign(({ context, event }) => {
                  const current = context.notebook;
                  if (!current) {
                    return {};
                  }
                  const at = nowIso();
                  const restored: PageDoc[] = [];
                  for (const [key, next] of Object.entries(event.pages)) {
                    const pageNumber = Number(key);
                    const page = context.pages[pageNumber];
                    if (!page) {
                      continue;
                    }
                    restored.push({
                      ...page,
                      elements: cloneElements(next.elements),
                      updatedAt: at,
                    });
                  }
                  const notebook = {
                    ...current,
                    activePageNumber: event.activePageNumber,
                    updatedAt: at,
                  };
                  const revisions = { ...context.revisions };
                  for (const page of restored) {
                    revisions[page.pageNumber] =
                      (revisions[page.pageNumber] ?? 0) + 1;
                  }
                  persistence.enqueue({
                    pages: restored,
                    notebooks: [notebook],
                  });
                  return {
                    ...withUpdatedPages(context, restored),
                    notebook,
                    activePageNumber: event.activePageNumber,
                    transferTargetPage: null,
                    revisions,
                  };
                }),
              },
              SNAPSHOT_CAPTURED: {
                actions: assign(({ context, event }) => {
                  if (context.notebook?.id !== event.notebookId) {
                    return {};
                  }
                  return {
                    thumbnails: {
                      ...context.thumbnails,
                      [event.pageNumber]: event.svg,
                    },
                  };
                }),
              },
            },
          },
          openingNotebook: {
            invoke: {
              src: "openNotebook",
              input: ({ event }) =>
                (event as Extract<WorkspaceEvent, { type: "OPEN_NOTEBOOK" }>)
                  .notebookId,
              onDone: {
                target: "idle",
                actions: [
                  assign(({ event }) => ({
                    notebook: event.output.notebook,
                    pages: event.output.pages,
                    summaries: event.output.summaries,
                    thumbnails: event.output.thumbnails,
                    activePageNumber: event.output.notebook.activePageNumber,
                    transferTargetPage: null,
                    revisions: {},
                  })),
                  "clearStructureState",
                ],
              },
              onError: {
                target: "idle",
                actions: "notifyError",
              },
            },
          },
          openingPage: {
            invoke: {
              src: "openPage",
              input: ({ context, event }) => ({
                notebook: context.notebook as NotebookMeta,
                pageNumber: (
                  event as Extract<WorkspaceEvent, { type: "OPEN_PAGE" }>
                ).pageNumber,
              }),
              onDone: {
                target: "idle",
                actions: [
                  assign(({ context, event }) => ({
                    ...updatedNotebook(context, event.output.notebook),
                    pages: event.output.pages,
                    activePageNumber: event.output.activePageNumber,
                    transferTargetPage: null,
                    revisions: {},
                  })),
                  "clearStructureState",
                ],
              },
              onError: {
                target: "idle",
                actions: "notifyError",
              },
            },
          },
          creatingNotebook: {
            invoke: {
              src: "createNotebook",
              input: ({ event }) => ({
                title: (
                  event as Extract<WorkspaceEvent, { type: "CREATE_NOTEBOOK" }>
                ).title,
              }),
              onDone: {
                target: "idle",
                actions: [
                  assign(({ context, event }) => ({
                    notebooks: [
                      event.output.notebook,
                      ...context.notebooks.filter(
                        (notebook) => notebook.id !== event.output.notebook.id,
                      ),
                    ],
                    notebook: event.output.notebook,
                    pages: event.output.pages,
                    summaries: event.output.summaries,
                    thumbnails: event.output.thumbnails,
                    activePageNumber: event.output.notebook.activePageNumber,
                    transferTargetPage: null,
                    revisions: {},
                  })),
                  "clearStructureState",
                ],
              },
              onError: {
                target: "idle",
                actions: "notifyError",
              },
            },
          },
          deletingNotebook: {
            invoke: {
              src: "deleteNotebook",
              input: ({ event }) =>
                (event as Extract<WorkspaceEvent, { type: "DELETE_NOTEBOOK" }>)
                  .notebookId,
              onDone: {
                target: "idle",
                actions: assign(({ context, event }) => ({
                  notebooks: context.notebooks.filter(
                    (notebook) => notebook.id !== event.output,
                  ),
                })),
              },
              onError: {
                target: "idle",
                actions: "notifyError",
              },
            },
          },
          deletingPage: {
            invoke: {
              src: "deletePage",
              input: ({ context, event }) => ({
                notebook: context.notebook as NotebookMeta,
                pageNumber: (
                  event as Extract<WorkspaceEvent, { type: "DELETE_PAGE" }>
                ).pageNumber,
              }),
              onDone: {
                target: "idle",
                actions: [
                  assign(({ context, event }) => ({
                    ...updatedNotebook(context, event.output.notebook),
                    pages: event.output.pages,
                    summaries: event.output.summaries,
                    thumbnails: event.output.thumbnails,
                    activePageNumber: event.output.notebook.activePageNumber,
                    transferTargetPage: null,
                    revisions: Object.fromEntries(
                      Object.keys(event.output.pages).map((pageNumber) => [
                        Number(pageNumber),
                        (context.revisions[Number(pageNumber)] ?? 0) + 1,
                      ]),
                    ),
                  })),
                  "clearStructureState",
                ],
              },
              onError: {
                target: "idle",
                actions: "notifyError",
              },
            },
          },
        },
      },
    },
  });
}
