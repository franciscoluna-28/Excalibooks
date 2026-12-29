import type {
  NotebookMeta,
  PageDoc,
  PageSummary,
  SceneElement,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";

/**
 * XState definition for the open workspace.
 *
 * The machine owns document/session state and uses invoked promise actors for
 * I/O (boot, open notebook/page, create/delete notebook/page). Synchronous
 * edits are only handled in `ready.idle`; structural operations move into their
 * own child states, which provides the transition lock without flags.
 */
export type SaveStatus = "idle" | "saving" | "error";

export interface WorkspaceContext {
  notebooks: NotebookMeta[];
  notebook: NotebookMeta | null;
  pages: Record<number, PageDoc>;
  summaries: PageSummary[];
  thumbnails: Record<number, string>;
  activePageNumber: number;
  tool: Tool;
  transferTargetPage: number | null;
  saveStatus: SaveStatus;
  revisions: Record<number, number>;
}

export type WorkspaceEvent =
  | { type: "BOOT" }
  | { type: "OPEN_NOTEBOOK"; notebookId: string }
  | { type: "OPEN_PAGE"; pageNumber: number }
  | { type: "CREATE_NOTEBOOK"; title?: string }
  | { type: "DELETE_NOTEBOOK"; notebookId: string }
  | { type: "DELETE_PAGE"; pageNumber: number }
  | { type: "RENAME_NOTEBOOK"; notebookId: string; title: string }
  | { type: "TOOL_CHANGED"; tool: Tool }
  | { type: "ACTIVATE_PAGE"; pageNumber: number }
  | { type: "COMMIT_PAGE"; pageNumber: number; elements: SceneElement[] }
  | { type: "RENAME_PAGE"; pageNumber: number; name: string }
  | {
      type: "TOGGLE_FAVORITE";
      notebookId: string;
      pageNumber: number;
      favorite: boolean;
    }
  | {
      type: "TRANSFER_HOVER";
      sourcePageNumber: number;
      direction: TransferDirection | null;
    }
  | {
      type: "TRANSFER";
      sourcePageNumber: number;
      direction: TransferDirection;
      elements: SceneElement[];
    }
  | {
      type: "RESTORE_PAGES";
      pages: Record<number, PageDoc>;
      activePageNumber: number;
    }
  | {
      type: "SNAPSHOT_CAPTURED";
      notebookId: string;
      pageNumber: number;
      svg: string;
    }
  | { type: "SAVE_STATUS"; status: SaveStatus };
