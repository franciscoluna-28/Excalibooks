"use client";

import { Star, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { getPageLabel, normalizePageName } from "@/whiteboard/defaults";
import type { PageSummary } from "@/whiteboard/types";

interface PageSidebarMenuProps {
  visible: PageSummary[];
  activePageNumber: number;
  thumbnails: Record<number, string>;
  /** Message for the empty state; the caller owns search/filter semantics. */
  emptyMessage: string;
  canDelete: boolean;
  onNavigate: (pageNumber: number) => void;
  onToggleFavorite: (pageNumber: number, favorite: boolean) => void;
  onRequestDelete: (page: PageSummary) => void;
}

export function PageSidebarMenu({
  visible,
  activePageNumber,
  thumbnails,
  emptyMessage,
  canDelete,
  onNavigate,
  onToggleFavorite,
  onRequestDelete,
}: PageSidebarMenuProps) {
  return (
    <SidebarMenu className="px-1.5 py-2">
      {visible.length === 0 ? (
        <li className="px-2 py-6 text-center text-xs text-muted-foreground">
          {emptyMessage}
        </li>
      ) : (
        visible.map((summary) => {
          const active = summary.pageNumber === activePageNumber;
          const svg = thumbnails[summary.pageNumber];
          return (
            <SidebarMenuItem key={summary.pageNumber}>
              <SidebarMenuButton
                isActive={active}
                className={cn(
                  "h-auto gap-2 px-1.5 py-1.5 pr-[4.5rem]",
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
                {summary.favorite ? (
                  <Star
                    aria-hidden
                    className="size-3 shrink-0 fill-amber-400 text-amber-500"
                  />
                ) : null}
              </SidebarMenuButton>
              <div className="absolute top-1/2 right-1.5 z-10 flex -translate-y-1/2 items-center gap-0.5 rounded-lg border border-sidebar-border bg-sidebar/95 p-0.5 opacity-0 shadow-sm backdrop-blur-sm transition-opacity duration-150 group-hover/menu-item:opacity-100 focus-within:opacity-100">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={
                    summary.favorite
                      ? `Unstar page ${summary.pageNumber}`
                      : `Star page ${summary.pageNumber}`
                  }
                  onClick={() =>
                    onToggleFavorite(summary.pageNumber, !summary.favorite)
                  }
                >
                  <Star
                    className={cn(
                      "size-3.5",
                      summary.favorite && "fill-amber-400 text-amber-500",
                    )}
                  />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={!canDelete}
                  aria-label={`Delete page ${summary.pageNumber}`}
                  onClick={() => onRequestDelete(summary)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </SidebarMenuItem>
          );
        })
      )}
    </SidebarMenu>
  );
}
