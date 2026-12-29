"use client";

import { useEffect, useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { APP_DEFAULTS } from "@/whiteboard/defaults";
import { useWorkspaceActions } from "@/workspace/store";

import {
  useWorkspaceDialog,
  type WorkspaceDialogState,
  workspaceDialogActions,
} from "./workspace-dialog-store";

type RenameNotebookDialogState = Extract<
  WorkspaceDialogState,
  { kind: "rename-notebook" }
>;
type DeleteNotebookDialogState = Extract<
  WorkspaceDialogState,
  { kind: "delete-notebook" }
>;
type DeletePageDialogState = Extract<
  WorkspaceDialogState,
  { kind: "delete-page" }
>;

function RenameNotebookDialog({
  dialog,
}: {
  dialog: RenameNotebookDialogState;
}) {
  const actions = useWorkspaceActions();
  const inputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(dialog.initialTitle);

  useEffect(() => {
    setTitle(dialog.initialTitle);
  }, [dialog.initialTitle]);

  const close = workspaceDialogActions.close;
  const submit = () => {
    actions.renameNotebook(dialog.notebookId, title);
    close();
  };

  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <DialogContent initialFocus={inputRef} className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Rename notebook</DialogTitle>
          <DialogDescription>
            Choose a title for this notebook.
          </DialogDescription>
        </DialogHeader>
        <Input
          ref={inputRef}
          aria-label="Notebook title"
          value={title}
          maxLength={APP_DEFAULTS.page.nameMaxLength}
          spellCheck={false}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            }
          }}
        />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="button" onClick={submit}>
            Rename
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteNotebookDialog({
  dialog,
}: {
  dialog: DeleteNotebookDialogState;
}) {
  const actions = useWorkspaceActions();
  const close = workspaceDialogActions.close;
  const confirm = () => {
    actions.deleteNotebook(dialog.notebookId);
    close();
  };

  return (
    <AlertDialog
      open={true}
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete notebook</AlertDialogTitle>
          <AlertDialogDescription>
            Delete {dialog.title}? Its pages and saved assets will be removed.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={close}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={confirm}>
            Delete notebook
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DeletePageDialog({ dialog }: { dialog: DeletePageDialogState }) {
  const actions = useWorkspaceActions();
  const close = workspaceDialogActions.close;
  const confirm = () => {
    actions.deletePage(dialog.pageNumber);
    close();
  };

  return (
    <AlertDialog
      open={true}
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete page</AlertDialogTitle>
          <AlertDialogDescription>
            Delete {dialog.pageLabel}? Its content will be removed and later
            pages will shift left.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={close}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={confirm}>
            Delete page
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function WorkspaceDialogs() {
  const dialog = useWorkspaceDialog((state) => state);

  switch (dialog.kind) {
    case "closed":
      return null;
    case "rename-notebook":
      return <RenameNotebookDialog dialog={dialog} />;
    case "delete-notebook":
      return <DeleteNotebookDialog dialog={dialog} />;
    case "delete-page":
      return <DeletePageDialog dialog={dialog} />;
  }
}
