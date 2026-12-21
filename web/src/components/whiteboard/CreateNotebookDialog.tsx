"use client";

import { useRef, useState } from "react";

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

interface CreateNotebookDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (title: string) => void;
}

/**
 * Minimal create-notebook modal: one optional title field. An empty title
 * falls back to the default notebook title in the store.
 */
export function CreateNotebookDialog({
  open,
  onOpenChange,
  onCreate,
}: CreateNotebookDialogProps) {
  const [title, setTitle] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const handleClose = (next: boolean) => {
    if (!next) {
      setTitle("");
    }
    onOpenChange(next);
  };

  const submit = () => {
    onCreate(title);
    handleClose(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent initialFocus={inputRef} className="max-w-sm">
        <DialogHeader>
          <DialogTitle>New notebook</DialogTitle>
          <DialogDescription
            aria-label="Create a new notebook"
            hidden
            aria-hidden
          >
            Give it a name, or keep the default.
          </DialogDescription>
        </DialogHeader>
        <Input
          ref={inputRef}
          value={title}
          placeholder="Untitled notebook"
          maxLength={APP_DEFAULTS.page.nameMaxLength}
          spellCheck={false}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            } else if (event.key === "Escape") {
              handleClose(false);
            }
          }}
        />
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={() => handleClose(false)}
          >
            Cancel
          </Button>
          <Button type="button" onClick={submit}>
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
