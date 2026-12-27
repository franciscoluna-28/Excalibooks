"use client";

import { Plus, Search, Star, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import {
  usePageFilter,
  usePageSnapshots,
  usePageSummaries,
} from "@/hooks/use-page-sidebar";
import { cn } from "@/lib/utils";
import type { NotebookMeta, WhiteboardStorage } from "@/whiteboard/types";

import { NotebookRow } from "./NotebookRow";
import { PageSidebarMenu } from "./PageSidebarMenu";

interface PageSidebarProps {
  storage: WhiteboardStorage;
  notebooks: NotebookMeta[];
  notebookId: string;
  pageCount: number;
  activePageNumber: number;
  onSwitchNotebook: (notebookId: string) => void;
  onCreateNotebook: () => void;
  onRenameNotebook: (notebookId: string, title: string) => void;
  onNavigate: (pageNumber: number) => void;
  onToggleFavorite: (pageNumber: number, favorite: boolean) => void;
  summariesVersion: number;
}

export function PageSidebar({
  storage,
  notebooks,
  notebookId,
  pageCount,
  activePageNumber,
  onSwitchNotebook,
  onCreateNotebook,
  onRenameNotebook,
  onNavigate,
  onToggleFavorite,
  summariesVersion,
}: PageSidebarProps) {
  const summaries = usePageSummaries(storage, notebookId, summariesVersion);
  const { query, setQuery, filter, setFilter, visible, searching } =
    usePageFilter(summaries, pageCount);
  const thumbnails = usePageSnapshots(storage, notebookId, pageCount);
  const emptyMessage = searching
    ? `No pages match “${query.trim()}”.`
    : filter === "favorites"
      ? "No favorite pages yet."
      : "No pages found.";

  return (
    <Sidebar collapsible="offcanvas">
      <SidebarContent className="p-0">
        <SidebarGroup className="gap-1 border-b border-sidebar-border">
          <SidebarGroupLabel>Notebooks</SidebarGroupLabel>
          <SidebarGroupAction
            type="button"
            aria-label="New notebook"
            onClick={onCreateNotebook}
          >
            <Plus aria-hidden />
          </SidebarGroupAction>
          <SidebarGroupContent className="max-h-56 overflow-y-auto">
            <SidebarMenu className="gap-1.5 px-1.5 pb-1">
              {notebooks.map((notebook) => (
                <SidebarMenuItem key={notebook.id}>
                  <NotebookRow
                    notebook={notebook}
                    active={notebook.id === notebookId}
                    onSwitch={onSwitchNotebook}
                    onRename={onRenameNotebook}
                  />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup className="min-h-0 flex-1 p-0">
          <SidebarGroupContent className="flex h-full min-h-0 flex-col">
            <div className="flex flex-col gap-3 border-b border-sidebar-border px-3 py-2.5">
              <span className="truncate text-sm font-medium text-sidebar-foreground">
                Pages
              </span>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search pages…"
                  aria-label="Search pages by title"
                  className="h-8 rounded-md border border-input bg-muted/40 pl-8 pr-8 text-sm [&::-webkit-search-cancel-button]:hidden"
                />
                {searching ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Clear search"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2"
                    onClick={() => setQuery("")}
                  >
                    <X />
                  </Button>
                ) : null}
              </div>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant={filter === "all" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setFilter("all")}
                >
                  All
                </Button>
                <Button
                  type="button"
                  variant={filter === "favorites" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setFilter("favorites")}
                >
                  <Star
                    className={cn(
                      "size-3",
                      filter === "favorites" && "fill-current",
                    )}
                  />
                  Favorites
                </Button>
              </div>
            </div>
            <ScrollArea className="h-full">
              <PageSidebarMenu
                visible={visible}
                activePageNumber={activePageNumber}
                thumbnails={thumbnails}
                emptyMessage={emptyMessage}
                onNavigate={onNavigate}
                onToggleFavorite={onToggleFavorite}
              />
            </ScrollArea>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
