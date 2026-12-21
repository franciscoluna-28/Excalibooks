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
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import {
  usePageFilter,
  usePageSnapshots,
  usePageSummaries,
} from "@/hooks/use-page-sidebar";
import { cn } from "@/lib/utils";
import { getPageLabel, normalizePageName } from "@/whiteboard/defaults";
import type { NotebookMeta, WhiteboardStorage } from "@/whiteboard/types";

import { NotebookRow } from "./NotebookRow";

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
              <SidebarMenu className="px-1.5 py-2">
                {visible.length === 0 ? (
                  <li className="px-2 py-6 text-center text-xs text-muted-foreground">
                    {searching
                      ? `No pages match “${query.trim()}”.`
                      : filter === "favorites"
                        ? "No favorite pages yet."
                        : "No pages found."}
                  </li>
                ) : (
                  visible.map((summary) => {
                    const active = summary.pageNumber === activePageNumber;
                    const svg = thumbnails.get(summary.pageNumber);
                    return (
                      <SidebarMenuItem key={summary.pageNumber}>
                        <SidebarMenuButton
                          isActive={active}
                          className={cn(
                            "h-auto gap-2 px-1.5 py-1.5",
                            active &&
                              "bg-wb-accent/10 font-medium ring-1 ring-wb-accent/40",
                          )}
                          onClick={() => onNavigate(summary.pageNumber)}
                        >
                          <span
                            className="relative flex h-16 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-card"
                            aria-hidden
                          >
                            {svg ? (
                              svg.startsWith("data:") ? (
                                // biome-ignore lint/performance/noImgElement: local data URL thumbnail
                                <img
                                  src={svg}
                                  alt=""
                                  className="absolute inset-0 h-full w-full object-cover"
                                />
                              ) : (
                                <span
                                  className="absolute inset-0 block [&>svg]:absolute [&>svg]:inset-0 [&>svg]:h-full [&>svg]:w-full"
                                  // biome-ignore lint/security/noDangerouslySetInnerHtml: legacy SVG snapshot
                                  dangerouslySetInnerHTML={{ __html: svg }}
                                />
                              )
                            ) : (
                              <span className="text-[10px] tabular-nums text-muted-foreground">
                                {summary.pageNumber}
                              </span>
                            )}
                          </span>
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate text-sm",
                              !normalizePageName(summary.name) &&
                                "text-muted-foreground/70",
                            )}
                          >
                            {getPageLabel({
                              pageNumber: summary.pageNumber,
                              name: summary.name,
                            })}
                          </span>
                        </SidebarMenuButton>
                        <SidebarMenuAction
                          showOnHover
                          aria-label={
                            summary.favorite
                              ? `Unstar page ${summary.pageNumber}`
                              : `Star page ${summary.pageNumber}`
                          }
                          className={cn(
                            "top-1/2! right-2 -translate-y-1/2 peer-data-[size=default]/menu-button:top-1/2! peer-data-[size=sm]/menu-button:top-1/2! peer-data-[size=lg]/menu-button:top-1/2!",
                            summary.favorite && "opacity-100",
                          )}
                          onClick={() =>
                            onToggleFavorite(
                              summary.pageNumber,
                              !summary.favorite,
                            )
                          }
                        >
                          <Star
                            className={cn(
                              "size-3.5",
                              summary.favorite &&
                                "fill-amber-400 text-amber-500",
                            )}
                          />
                        </SidebarMenuAction>
                      </SidebarMenuItem>
                    );
                  })
                )}
              </SidebarMenu>
            </ScrollArea>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
