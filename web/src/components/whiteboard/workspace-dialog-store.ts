import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import type { NotebookMeta } from "@/whiteboard/types";

export type WorkspaceDialogState =
  | { kind: "closed" }
  | {
      kind: "rename-notebook";
      notebookId: string;
      initialTitle: string;
    }
  | { kind: "delete-notebook"; notebookId: string; title: string };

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
  close: () => {
    setDialog({ kind: "closed" });
  },
};

export function useWorkspaceDialog<T>(
  selector: (dialog: WorkspaceDialogState) => T,
): T {
  return useStore(store, (state) => selector(state.dialog));
}
