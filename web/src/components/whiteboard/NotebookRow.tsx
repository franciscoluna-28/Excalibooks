"use client";

import { Ellipsis, Pencil, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { NotebookMeta } from "@/whiteboard/types";

interface NotebookRowProps {
  notebook: NotebookMeta;
  active: boolean;
  onSwitch: (notebookId: string) => void;
  onRequestRename: (notebook: NotebookMeta) => void;
  onRequestDelete: (notebook: NotebookMeta) => void;
}

export function NotebookRow({
  notebook,
  active,
  onSwitch,
  onRequestRename,
  onRequestDelete,
}: NotebookRowProps) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => onSwitch(notebook.id)}
        className={cn(
          "w-full min-w-0 flex-1 truncate rounded-md border border-transparent bg-transparent px-2 py-1.5 text-left text-sm outline-none transition-[color,box-shadow] duration-200 hover:bg-muted/40 focus-visible:border-ring focus-visible:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/30",
          active
            ? "bg-wb-accent/10 font-medium text-foreground ring-1 ring-wb-accent/40 hover:bg-wb-accent/10"
            : "text-muted-foreground",
        )}
      >
        {notebook.title}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Notebook ${notebook.title} actions`}
              className="text-muted-foreground"
            />
          }
        >
          <Ellipsis className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={4} className="w-40">
          <DropdownMenuItem onClick={() => onRequestRename(notebook)}>
            <Pencil />
            Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={active}
            onClick={() => onRequestDelete(notebook)}
          >
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
