"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { APP_DEFAULTS } from "@/whiteboard/defaults";
import type { NotebookMeta } from "@/whiteboard/types";

interface NotebookRowProps {
  notebook: NotebookMeta;
  active: boolean;
  onSwitch: (notebookId: string) => void;
  onRename: (notebookId: string, title: string) => void;
}

/**
 * Notebook title row, styled like the page titles: a borderless input that
 * is always editable. Focusing a row switches to that notebook, so a single
 * click both opens it and readies the title for renaming. Blank input
 * commits as the default title (handled by `renameNotebook`).
 */
export function NotebookRow({
  notebook,
  active,
  onSwitch,
  onRename,
}: NotebookRowProps) {
  const [draft, setDraft] = useState(notebook.title);
  const cancelledRef = useRef(false);

  useEffect(() => {
    setDraft(notebook.title);
  }, [notebook.title]);

  const commit = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setDraft(notebook.title);
      return;
    }
    if (draft !== notebook.title) {
      onRename(notebook.id, draft);
    }
  };

  return (
    <input
      type="text"
      value={draft}
      placeholder={notebook.title}
      aria-label={`Notebook title ${notebook.title}`}
      maxLength={APP_DEFAULTS.page.nameMaxLength}
      spellCheck={false}
      onFocus={() => {
        if (!active) {
          onSwitch(notebook.id);
        }
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          cancelledRef.current = true;
          setDraft(notebook.title);
          event.currentTarget.blur();
        }
      }}
      className={cn(
        "w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 py-1.5 text-left text-sm outline-none transition-[color,box-shadow] duration-200 placeholder:text-muted-foreground/60 hover:bg-muted/40 focus-visible:border-ring focus-visible:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/30",
        active
          ? "bg-wb-accent/10 font-medium text-foreground ring-1 ring-wb-accent/40 hover:bg-wb-accent/10"
          : "text-muted-foreground",
      )}
    />
  );
}
