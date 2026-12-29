import {
  normalizeNotebookTitle,
  normalizePageName,
  spreadPageNumbers,
} from "@/whiteboard/defaults";
import { mergeTransferredElements } from "@/whiteboard/elements";
import { clamp, clampElementsToPage } from "@/whiteboard/geometry";
import { cloneElements } from "@/whiteboard/history";
import type {
  NotebookMeta,
  PageDoc,
  PageSummary,
  SceneElement,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";

export type SaveStatus = "idle" | "saving" | "error";

export type WorkspaceTransition =
  | { type: "open-notebook"; notebookId: string }
  | { type: "open-page"; notebook: NotebookMeta }
  | { type: "create-notebook"; title?: string }
  | { type: "delete-notebook"; notebookId: string }
  | {
      type: "delete-page";
      notebook: NotebookMeta;
      pageNumber: number;
    };

export interface ReadyWorkspace {
  phase: "ready";
  notebooks: NotebookMeta[];
  notebook: NotebookMeta;
  pages: Record<number, PageDoc>;
  summaries: PageSummary[];
  thumbnails: Record<number, string>;
  activePageNumber: number;
  tool: Tool;
  transferTargetPage: number | null;
  saveStatus: SaveStatus;
  transition: WorkspaceTransition | null;
  revisions: Record<number, number>;
}

export type WorkspaceState =
  | { phase: "idle" }
  | { phase: "booting" }
  | { phase: "failed"; error: string }
  | ReadyWorkspace;

export type WorkspaceEffect =
  | { type: "boot" }
  | { type: "open-notebook"; notebookId: string }
  | { type: "open-page"; notebook: NotebookMeta }
  | { type: "create-notebook"; title?: string }
  | { type: "delete-notebook"; notebookId: string }
  | {
      type: "delete-page";
      notebook: NotebookMeta;
      pageNumber: number;
    }
  | {
      type: "save-changes";
      pages?: PageDoc[];
      notebooks?: NotebookMeta[];
    }
  | {
      type: "patch-page-metadata";
      notebookId: string;
      pageNumber: number;
      favorite?: boolean;
      name?: string | null;
      updatedAt: string;
    }
  | { type: "persist-tool"; tool: Tool };

export type WorkspaceEvent =
  | { type: "boot" }
  | {
      type: "boot-success";
      notebooks: NotebookMeta[];
      notebook: NotebookMeta;
      pages: Record<number, PageDoc>;
      summaries: PageSummary[];
      thumbnails: Record<number, string>;
      tool: Tool;
    }
  | { type: "boot-failed"; error: string }
  | { type: "open-notebook-requested"; notebookId: string }
  | { type: "open-page-requested"; pageNumber: number }
  | { type: "create-notebook-requested"; title?: string }
  | { type: "delete-notebook-requested"; notebookId: string }
  | { type: "delete-page-requested"; pageNumber: number }
  | {
      type: "transition-success";
      mode: "open-notebook" | "open-page" | "create-notebook" | "delete-page";
      notebook: NotebookMeta;
      pages: Record<number, PageDoc>;
      summaries?: PageSummary[];
      thumbnails?: Record<number, string>;
    }
  | { type: "transition-failed"; error: string }
  | { type: "rename-notebook"; notebookId: string; title: string }
  | { type: "tool-changed"; tool: Tool }
  | { type: "activate-page"; pageNumber: number }
  | {
      type: "commit-page";
      pageNumber: number;
      elements: SceneElement[];
    }
  | { type: "rename-page"; pageNumber: number; name: string }
  | {
      type: "toggle-favorite";
      notebookId: string;
      pageNumber: number;
      favorite: boolean;
    }
  | {
      type: "transfer-hover";
      sourcePageNumber: number;
      direction: TransferDirection | null;
    }
  | {
      type: "transfer-requested";
      sourcePageNumber: number;
      direction: TransferDirection;
      elements: SceneElement[];
    }
  | {
      type: "restore-pages";
      pages: Record<number, PageDoc>;
      activePageNumber: number;
    }
  | { type: "notebook-deleted"; notebookId: string }
  | {
      type: "snapshot-captured";
      notebookId: string;
      pageNumber: number;
      svg: string;
    }
  | { type: "save-started" }
  | { type: "save-succeeded" }
  | { type: "save-failed"; error: string };

type SaveEvent = Extract<
  WorkspaceEvent,
  { type: "save-started" | "save-succeeded" | "save-failed" }
>;
type BootEvent = Extract<
  WorkspaceEvent,
  { type: "boot" | "boot-success" | "boot-failed" }
>;
type ReadyEvent = Exclude<WorkspaceEvent, SaveEvent | BootEvent>;

export interface ReduceResult {
  state: WorkspaceState;
  effects: WorkspaceEffect[];
}

const SAVE_STATUS: Record<SaveEvent["type"], SaveStatus> = {
  "save-started": "saving",
  "save-succeeded": "idle",
  "save-failed": "error",
};

const TRANSITION_EVENTS: ReadonlySet<ReadyEvent["type"]> = new Set([
  "transition-success",
  "transition-failed",
  "tool-changed",
  "notebook-deleted",
  "snapshot-captured",
]);

const unchanged = (state: WorkspaceState): ReduceResult => ({
  state,
  effects: [],
});

const changed = (
  state: ReadyWorkspace,
  patch: Partial<ReadyWorkspace>,
  effects: WorkspaceEffect[] = [],
): ReduceResult => ({
  state: { ...state, ...patch },
  effects,
});

function summaryForPage(page: PageDoc): PageSummary {
  return {
    pageNumber: page.pageNumber,
    name: page.name,
    favorite: page.favorite === true,
    hasContent: page.elements.length > 0,
    updatedAt: page.updatedAt,
  };
}

function withUpdatedPages(
  state: ReadyWorkspace,
  pages: readonly PageDoc[],
): Pick<ReadyWorkspace, "pages" | "summaries"> {
  const nextPages = { ...state.pages };
  for (const page of pages) {
    nextPages[page.pageNumber] = page;
  }
  const byPage = new Map(
    pages.map((page) => [page.pageNumber, summaryForPage(page)]),
  );
  return {
    pages: nextPages,
    summaries: state.summaries.map(
      (summary) => byPage.get(summary.pageNumber) ?? summary,
    ),
  };
}

function updatedNotebook(
  state: ReadyWorkspace,
  notebook: NotebookMeta,
): Pick<ReadyWorkspace, "notebook" | "notebooks"> {
  return {
    notebook: state.notebook.id === notebook.id ? notebook : state.notebook,
    notebooks: state.notebooks.map((row) =>
      row.id === notebook.id ? notebook : row,
    ),
  };
}

function save(patch: {
  pages?: PageDoc[];
  notebooks?: NotebookMeta[];
}): WorkspaceEffect {
  return { type: "save-changes", ...patch };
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

function reduceSave(state: WorkspaceState, event: SaveEvent): ReduceResult {
  if (state.phase !== "ready") {
    return unchanged(state);
  }
  const saveStatus = SAVE_STATUS[event.type];
  return state.saveStatus === saveStatus
    ? unchanged(state)
    : changed(state, { saveStatus });
}

function reduceBoot(state: WorkspaceState, event: BootEvent): ReduceResult {
  switch (event.type) {
    case "boot":
      return state.phase === "idle" || state.phase === "failed"
        ? { state: { phase: "booting" }, effects: [{ type: "boot" }] }
        : unchanged(state);
    case "boot-failed":
      return state.phase === "booting"
        ? { state: { phase: "failed", error: event.error }, effects: [] }
        : unchanged(state);
    case "boot-success":
      if (state.phase !== "booting") {
        return unchanged(state);
      }
      return {
        state: {
          phase: "ready",
          notebooks: event.notebooks,
          notebook: event.notebook,
          pages: event.pages,
          summaries: event.summaries,
          thumbnails: event.thumbnails,
          activePageNumber: event.notebook.activePageNumber,
          tool: event.tool,
          transferTargetPage: null,
          saveStatus: "idle",
          transition: null,
          revisions: {},
        },
        effects: [],
      };
  }
}

function reduceReady(
  state: ReadyWorkspace,
  event: ReadyEvent,
  at: string,
): ReduceResult {
  switch (event.type) {
    case "open-notebook-requested": {
      if (state.notebook.id === event.notebookId) {
        return unchanged(state);
      }
      return changed(
        state,
        { transition: { type: "open-notebook", notebookId: event.notebookId } },
        [{ type: "open-notebook", notebookId: event.notebookId }],
      );
    }

    case "open-page-requested": {
      const pageNumber = clamp(event.pageNumber, 1, state.notebook.pageCount);
      const spreadIndex = Math.floor((pageNumber - 1) / 2);
      const notebook: NotebookMeta = {
        ...state.notebook,
        spreadIndex,
        activePageNumber: pageNumber,
        updatedAt: at,
      };
      if (spreadIndex === state.notebook.spreadIndex) {
        return changed(
          state,
          { notebook, activePageNumber: pageNumber, transferTargetPage: null },
          [save({ notebooks: [notebook] })],
        );
      }
      return changed(state, { transition: { type: "open-page", notebook } }, [
        { type: "open-page", notebook },
      ]);
    }

    case "create-notebook-requested":
      return changed(
        state,
        { transition: { type: "create-notebook", title: event.title } },
        [{ type: "create-notebook", title: event.title }],
      );

    case "delete-notebook-requested":
      if (event.notebookId === state.notebook.id) {
        return unchanged(state);
      }
      return changed(
        state,
        {
          transition: {
            type: "delete-notebook",
            notebookId: event.notebookId,
          },
        },
        [{ type: "delete-notebook", notebookId: event.notebookId }],
      );

    case "delete-page-requested": {
      if (
        state.notebook.pageCount <= 1 ||
        event.pageNumber < 1 ||
        event.pageNumber > state.notebook.pageCount
      ) {
        return unchanged(state);
      }
      const pageCount = state.notebook.pageCount - 1;
      let activePageNumber = state.notebook.activePageNumber;
      if (activePageNumber > event.pageNumber) {
        activePageNumber -= 1;
      } else if (activePageNumber === event.pageNumber) {
        activePageNumber = Math.min(event.pageNumber, pageCount);
      }
      activePageNumber = clamp(activePageNumber, 1, pageCount);
      const notebook: NotebookMeta = {
        ...state.notebook,
        pageCount,
        activePageNumber,
        spreadIndex: Math.floor((activePageNumber - 1) / 2),
        updatedAt: at,
      };
      const transition: WorkspaceTransition = {
        type: "delete-page",
        notebook,
        pageNumber: event.pageNumber,
      };
      return changed(state, { transition }, [
        {
          type: "delete-page",
          notebook,
          pageNumber: event.pageNumber,
        },
      ]);
    }

    case "transition-success": {
      if (!state.transition) {
        return unchanged(state);
      }
      const notebooks =
        event.mode === "create-notebook"
          ? [
              event.notebook,
              ...state.notebooks.filter(
                (notebook) => notebook.id !== event.notebook.id,
              ),
            ]
          : state.notebooks.map((notebook) =>
              notebook.id === event.notebook.id ? event.notebook : notebook,
            );
      const shouldSave =
        event.mode === "create-notebook" ||
        (event.mode === "open-page" && state.transition.type === "open-page");
      const revisions =
        event.mode === "delete-page"
          ? Object.fromEntries(
              Object.keys(event.pages).map((pageNumber) => [
                Number(pageNumber),
                (state.revisions[Number(pageNumber)] ?? 0) + 1,
              ]),
            )
          : {};
      return changed(
        state,
        {
          notebooks,
          notebook: event.notebook,
          pages: event.pages,
          summaries: event.summaries ?? state.summaries,
          thumbnails: event.thumbnails ?? state.thumbnails,
          activePageNumber: event.notebook.activePageNumber,
          transferTargetPage: null,
          transition: null,
          revisions,
        },
        shouldSave ? [save({ notebooks: [event.notebook] })] : [],
      );
    }

    case "transition-failed":
      return state.transition
        ? changed(state, { transition: null })
        : unchanged(state);

    case "rename-notebook": {
      const target = state.notebooks.find(
        (notebook) => notebook.id === event.notebookId,
      );
      if (!target) {
        return unchanged(state);
      }
      const title = normalizeNotebookTitle(event.title);
      if (title === target.title) {
        return unchanged(state);
      }
      const notebook = { ...target, title, updatedAt: at };
      return changed(state, updatedNotebook(state, notebook), [
        save({ notebooks: [notebook] }),
      ]);
    }

    case "tool-changed":
      return state.tool === event.tool
        ? unchanged(state)
        : changed(state, { tool: event.tool }, [
            { type: "persist-tool", tool: event.tool },
          ]);

    case "activate-page": {
      const current = state.pages[event.pageNumber];
      if (!current || state.activePageNumber === event.pageNumber) {
        return unchanged(state);
      }
      const notebook = {
        ...state.notebook,
        activePageNumber: event.pageNumber,
        updatedAt: at,
      };
      return changed(state, { notebook, activePageNumber: event.pageNumber }, [
        save({ notebooks: [notebook] }),
      ]);
    }

    case "commit-page": {
      const current = state.pages[event.pageNumber];
      if (!current) {
        return unchanged(state);
      }
      const page: PageDoc = {
        ...current,
        elements: event.elements,
        updatedAt: at,
      };
      return changed(state, withUpdatedPages(state, [page]), [
        save({ pages: [page] }),
      ]);
    }

    case "rename-page": {
      const loaded = state.pages[event.pageNumber];
      const summary = state.summaries.find(
        (row) => row.pageNumber === event.pageNumber,
      );
      if (!loaded && !summary) {
        return unchanged(state);
      }
      const name = normalizePageName(event.name);
      if (name === normalizePageName(loaded?.name ?? summary?.name)) {
        return unchanged(state);
      }
      if (loaded) {
        const page: PageDoc = { ...loaded, updatedAt: at };
        if (name) {
          page.name = name;
        } else {
          delete page.name;
        }
        return changed(state, withUpdatedPages(state, [page]), [
          save({ pages: [page] }),
        ]);
      }
      const summaries = state.summaries.map((row) =>
        row.pageNumber === event.pageNumber
          ? { ...row, name, updatedAt: at }
          : row,
      );
      return changed(state, { summaries }, [
        {
          type: "patch-page-metadata",
          notebookId: state.notebook.id,
          pageNumber: event.pageNumber,
          name: name ?? null,
          updatedAt: at,
        },
      ]);
    }

    case "toggle-favorite": {
      if (event.notebookId !== state.notebook.id) {
        return unchanged(state);
      }
      const summary = state.summaries.find(
        (row) => row.pageNumber === event.pageNumber,
      );
      if (!summary || summary.favorite === event.favorite) {
        return unchanged(state);
      }
      const loaded = state.pages[event.pageNumber];
      if (loaded) {
        const page: PageDoc = { ...loaded, updatedAt: at };
        if (event.favorite) {
          page.favorite = true;
        } else {
          delete page.favorite;
        }
        return changed(state, withUpdatedPages(state, [page]), [
          save({ pages: [page] }),
        ]);
      }
      const summaries = state.summaries.map((row) =>
        row.pageNumber === event.pageNumber
          ? { ...row, favorite: event.favorite, updatedAt: at }
          : row,
      );
      return changed(state, { summaries }, [
        {
          type: "patch-page-metadata",
          notebookId: event.notebookId,
          pageNumber: event.pageNumber,
          favorite: event.favorite,
          updatedAt: at,
        },
      ]);
    }

    case "transfer-hover": {
      const target = event.direction
        ? resolveTransferTarget(
            state.notebook,
            event.sourcePageNumber,
            event.direction,
          )
        : null;
      return state.transferTargetPage === target
        ? unchanged(state)
        : changed(state, { transferTargetPage: target });
    }

    case "transfer-requested": {
      const targetPageNumber = resolveTransferTarget(
        state.notebook,
        event.sourcePageNumber,
        event.direction,
      );
      const sourcePage = state.pages[event.sourcePageNumber];
      const targetPage =
        targetPageNumber === null ? undefined : state.pages[targetPageNumber];
      if (
        targetPageNumber === null ||
        !sourcePage ||
        !targetPage ||
        event.elements.length === 0
      ) {
        return unchanged(state);
      }
      const transferred = cloneElements(event.elements);
      const deltaX =
        event.direction === "right"
          ? -state.notebook.pageSize.width
          : state.notebook.pageSize.width;
      for (const element of transferred) {
        element.x += deltaX;
      }
      clampElementsToPage(transferred, state.notebook.pageSize);
      const ids = new Set(transferred.map((element) => element.id));
      const nextSource: PageDoc = {
        ...sourcePage,
        elements: sourcePage.elements.filter((element) => !ids.has(element.id)),
        updatedAt: at,
      };
      const nextTarget: PageDoc = {
        ...targetPage,
        elements: mergeTransferredElements(targetPage.elements, transferred),
        updatedAt: at,
      };
      const notebook = {
        ...state.notebook,
        activePageNumber: targetPageNumber,
        updatedAt: at,
      };
      return changed(
        state,
        {
          ...withUpdatedPages(state, [nextSource, nextTarget]),
          notebook,
          activePageNumber: targetPageNumber,
          transferTargetPage: null,
          revisions: {
            ...state.revisions,
            [targetPageNumber]: (state.revisions[targetPageNumber] ?? 0) + 1,
          },
        },
        [
          save({
            pages: [nextSource, nextTarget],
            notebooks: [notebook],
          }),
        ],
      );
    }

    case "restore-pages": {
      const restored: PageDoc[] = [];
      for (const [key, next] of Object.entries(event.pages)) {
        const pageNumber = Number(key);
        const current = state.pages[pageNumber];
        if (!current) {
          continue;
        }
        restored.push({
          ...current,
          elements: cloneElements(next.elements),
          updatedAt: at,
        });
      }
      const notebook = {
        ...state.notebook,
        activePageNumber: event.activePageNumber,
        updatedAt: at,
      };
      const revisions = { ...state.revisions };
      for (const page of restored) {
        revisions[page.pageNumber] = (revisions[page.pageNumber] ?? 0) + 1;
      }
      return changed(
        state,
        {
          ...withUpdatedPages(state, restored),
          notebook,
          activePageNumber: event.activePageNumber,
          transferTargetPage: null,
          revisions,
        },
        [
          save({
            pages: restored,
            notebooks: [notebook],
          }),
        ],
      );
    }

    case "notebook-deleted": {
      const deleting =
        state.transition?.type === "delete-notebook" &&
        state.transition.notebookId === event.notebookId;
      return changed(state, {
        notebooks: state.notebooks.filter(
          (notebook) => notebook.id !== event.notebookId,
        ),
        transition: deleting ? null : state.transition,
      });
    }

    case "snapshot-captured":
      return state.notebook.id === event.notebookId
        ? changed(state, {
            thumbnails: {
              ...state.thumbnails,
              [event.pageNumber]: event.svg,
            },
          })
        : unchanged(state);
  }
}

export function reduce(
  state: WorkspaceState,
  event: WorkspaceEvent,
  at = new Date().toISOString(),
): ReduceResult {
  if (
    event.type === "save-started" ||
    event.type === "save-succeeded" ||
    event.type === "save-failed"
  ) {
    return reduceSave(state, event);
  }
  if (
    event.type === "boot" ||
    event.type === "boot-success" ||
    event.type === "boot-failed"
  ) {
    return reduceBoot(state, event);
  }
  if (state.phase !== "ready") {
    return unchanged(state);
  }
  if (state.transition && !TRANSITION_EVENTS.has(event.type)) {
    return unchanged(state);
  }
  return reduceReady(state, event, at);
}

export function selectCurrentNotebookId(state: WorkspaceState): string | null {
  return state.phase === "ready" ? state.notebook.id : null;
}

export function selectVisiblePages(state: WorkspaceState): number[] {
  return state.phase === "ready" ? spreadPageNumbers(state.notebook) : [];
}

export function selectIsSaving(state: WorkspaceState): boolean {
  return state.phase === "ready" && state.saveStatus === "saving";
}

export function selectHasSaveError(state: WorkspaceState): boolean {
  return state.phase === "ready" && state.saveStatus === "error";
}

export function selectHasNext(state: WorkspaceState): boolean {
  if (state.phase !== "ready") {
    return false;
  }
  const lastSpread = Math.max(0, Math.ceil(state.notebook.pageCount / 2) - 1);
  return state.notebook.spreadIndex < lastSpread;
}

export function selectHasPrevious(state: WorkspaceState): boolean {
  return state.phase === "ready" && state.notebook.spreadIndex > 0;
}
