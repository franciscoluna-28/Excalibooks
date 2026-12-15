"use client";

import { Search, Star, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { getPageLabel, normalizePageName } from "@/whiteboard/defaults";
import { whiteboardStorage } from "@/whiteboard/storage";
import type { PageSummary } from "@/whiteboard/types";

const THUMB_CACHE_LIMIT = 60;

interface PageSidebarProps {
  notebookId: string;
  pageCount: number;
  activePageNumber: number;
  onNavigate: (pageNumber: number) => void;
  onToggleFavorite: (pageNumber: number, favorite: boolean) => void;
  summariesVersion: number;
}

function useSnapshots(
  notebookId: string,
  visible: PageSummary[],
  version: number,
): Map<number, string> {
  const [svgByPage, setSvgByPage] = useState<Map<number, string>>(new Map());

  // TODO: Put this duct tape in a proper file
  useEffect(() => {
    if (!notebookId || visible.length === 0) {
      return;
    }
    let cancelled = false;
    const refresh = version;

    const load = async () => {
      const next = new Map<number, string>();
      const limited = visible.slice(0, THUMB_CACHE_LIMIT);
      await Promise.all(
        limited.map(async (summary) => {
          try {
            const snapshot = await whiteboardStorage.getPageSnapshot(
              notebookId,
              summary.pageNumber,
            );
            if (snapshot) {
              next.set(summary.pageNumber, snapshot.svg);
            }
          } catch {}
        }),
      );
      if (!cancelled && refresh >= 0) {
        setSvgByPage((prev) => {
          const merged = new Map(prev);
          for (const [key, value] of next) {
            merged.set(key, value);
          }
          return merged;
        });
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [notebookId, version, visible]);

  return svgByPage;
}

export function PageSidebar({
  notebookId,
  pageCount,
  activePageNumber,
  onNavigate,
  onToggleFavorite,
  summariesVersion,
}: PageSidebarProps) {
  const [summaries, setSummaries] = useState<PageSummary[]>([]);
  const [filter, setFilter] = useState<"all" | "favorites">("all");
  const [query, setQuery] = useState("");

  // TODO: Delegate this business logic to a service and simplify.
  useEffect(() => {
    if (!notebookId) {
      return;
    }
    const refresh = summariesVersion;
    let cancelled = false;
    void whiteboardStorage
      .getPageSummaries(notebookId)
      .then((rows) => {
        if (!cancelled && refresh >= 0) {
          setSummaries(rows);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSummaries([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [notebookId, summariesVersion]);

  const visible = useMemo(() => {
    const rows =
      filter === "favorites"
        ? summaries.filter((row) => row.favorite)
        : summaries;
    const trimmed = query.trim().toLowerCase();
    const searched =
      trimmed.length === 0
        ? rows
        : rows.filter((row) => {
            const label = getPageLabel({
              pageNumber: row.pageNumber,
              name: row.name,
            });
            return (
              label.toLowerCase().includes(trimmed) ||
              (row.name?.toLowerCase().includes(trimmed) ?? false) ||
              String(row.pageNumber).includes(trimmed)
            );
          });
    if (searched.length > 0) {
      return searched;
    }
    if (filter === "all" && trimmed.length === 0 && summaries.length === 0) {
      return Array.from(
        { length: pageCount },
        (_, index): PageSummary => ({
          pageNumber: index + 1,
          name: undefined,
          favorite: false,
          hasContent: false,
          updatedAt: "",
        }),
      );
    }
    return searched;
  }, [summaries, filter, pageCount, query]);

  const thumbnails = useSnapshots(notebookId, visible, summariesVersion);
  const searching = query.trim().length > 0;

  return (
    <Sidebar collapsible="offcanvas">
      <SidebarContent className="p-0">
        <SidebarGroup className="h-full p-0">
          <SidebarGroupContent className="h-full min-h-0">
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
                  className="h-8 rounded-md bg-muted/40 pl-8 pr-8 text-sm"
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
                            className="relative flex h-16 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-card"
                            aria-hidden
                          >
                            {svg ? (
                              <span
                                className="absolute inset-0 block [&>svg]:absolute [&>svg]:inset-0 [&>svg]:h-full [&>svg]:w-full"
                                // biome-ignore lint/security/noDangerouslySetInnerHtml: derived page snapshot
                                dangerouslySetInnerHTML={{ __html: svg }}
                              />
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
