import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import { getPageLabel } from "@/whiteboard/defaults";
import type { NotebookMeta, PageSummary } from "@/whiteboard/types";

export type WorkspaceDialogState =
  | { kind: "closed" }
  | {
      kind: "rename-notebook";
      notebookId: string;
      initialTitle: string;
    }
  | { kind: "delete-notebook"; notebookId: string; title: string }
  | { kind: "delete-page"; pageNumber: number; pageLabel: string };

interface WorkspaceDialogStore {
  dialog: WorkspaceDialogState;
}

const store = createStore<WorkspaceDialogStore>(() => ({
  dialog: { kind: "closed" },
}));

const setDialog = (dialog: WorkspaceDialogState) => {
  store.setState({ dialog });
};

export const workspaceDialogActions = {
  openRenameNotebook: (notebook: NotebookMeta) => {
    setDialog({
      kind: "rename-notebook",
      notebookId: notebook.id,
      initialTitle: notebook.title,
    });
  },
  openDeleteNotebook: (notebook: NotebookMeta) => {
    setDialog({
      kind: "delete-notebook",
      notebookId: notebook.id,
      title: notebook.title,
    });
  },
  openDeletePage: (page: PageSummary) => {
    setDialog({
      kind: "delete-page",
      pageNumber: page.pageNumber,
      pageLabel: getPageLabel(page),
    });
  },
  close: () => {
    setDialog({ kind: "closed" });
  },
};

export function useWorkspaceDialog<T>(
  selector: (dialog: WorkspaceDialogState) => T,
): T {
  return useStore(store, (state) => selector(state.dialog));
}
