"use client";

import {
  BookOpen,
  Check,
  ChevronsUpDown,
  Ellipsis,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { NotebookMeta } from "@/whiteboard/types";

interface NotebookSwitcherProps {
  notebooks: NotebookMeta[];
  notebookId: string;
  onSwitch: (notebookId: string) => void;
  onCreate: () => void;
  onRequestRename: (notebook: NotebookMeta) => void;
  onRequestDelete: (notebook: NotebookMeta) => void;
}

export function NotebookSwitcher({
  notebooks,
  notebookId,
  onSwitch,
  onCreate,
  onRequestRename,
  onRequestDelete,
}: NotebookSwitcherProps) {
  const activeNotebook =
    notebooks.find((notebook) => notebook.id === notebookId) ?? notebooks[0];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Switch notebook: ${activeNotebook?.title ?? "Notebooks"}`}
            className="w-full justify-start gap-2 px-2.5 font-normal"
          />
        }
      >
        <BookOpen
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="min-w-0 flex-1 truncate text-left">
          {activeNotebook?.title ?? "Notebooks"}
        </span>
        <ChevronsUpDown
          className="size-3.5 shrink-0 text-muted-foreground"
          aria-hidden
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Notebooks</DropdownMenuLabel>
          {notebooks.map((notebook) => {
            const active = notebook.id === notebookId;
            return (
              <div key={notebook.id} className="flex items-center gap-1">
                <DropdownMenuItem
                  className={cn("min-w-0 flex-1", active && "font-medium")}
                  onClick={() => onSwitch(notebook.id)}
                >
                  <span className="truncate">{notebook.title}</span>
                  {active ? (
                    <Check className="ml-auto size-3.5" aria-hidden />
                  ) : null}
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger
                    aria-label={`Notebook ${notebook.title} actions`}
                    className="size-7 shrink-0 justify-center p-0 [&>svg:last-child]:hidden"
                  >
                    <Ellipsis className="size-4" aria-hidden />
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="w-40">
                    <DropdownMenuItem onClick={() => onRequestRename(notebook)}>
                      <Pencil aria-hidden />
                      Rename
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={active}
                      onClick={() => onRequestDelete(notebook)}
                    >
                      <Trash2 aria-hidden />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              </div>
            );
          })}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onCreate}>
          <Plus aria-hidden />
          New notebook
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
