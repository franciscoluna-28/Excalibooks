"use client";

import { Star } from "lucide-react";

import {
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { getPageLabel, normalizePageName } from "@/whiteboard/defaults";
import type { PageSummary } from "@/whiteboard/types";

interface PageSidebarMenuProps {
  visible: PageSummary[];
  activePageNumber: number;
  thumbnails: Map<number, string>;
  /** Message for the empty state; the caller owns search/filter semantics. */
  emptyMessage: string;
  onNavigate: (pageNumber: number) => void;
  onToggleFavorite: (pageNumber: number, favorite: boolean) => void;
}

/**
 * Scrollable list of page rows: thumbnail, label, and a hover star to
 * toggle favorites. Purely presentational — search, filtering, summary
 * fetching, and thumbnail loading stay with the caller.
 */
export function PageSidebarMenu({
  visible,
  activePageNumber,
  thumbnails,
  emptyMessage,
  onNavigate,
  onToggleFavorite,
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
                  onToggleFavorite(summary.pageNumber, !summary.favorite)
                }
              >
                <Star
                  className={cn(
                    "size-3.5",
                    summary.favorite && "fill-amber-400 text-amber-500",
                  )}
                />
              </SidebarMenuAction>
            </SidebarMenuItem>
          );
        })
      )}
    </SidebarMenu>
  );
}
