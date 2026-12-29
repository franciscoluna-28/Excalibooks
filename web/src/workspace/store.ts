import { useStore } from "zustand";

import { createWorkspaceController, type WorkspaceActions } from "./controller";
import type { WorkspaceState } from "./machine";

export const workspaceController = createWorkspaceController();

export function useWorkspaceState<T>(
  selector: (state: WorkspaceState) => T,
): T {
  return useStore(workspaceController.store, (storeState) =>
    selector(storeState.workspace),
  );
}

export function useWorkspaceActions(): WorkspaceActions {
  return workspaceController.actions;
}
