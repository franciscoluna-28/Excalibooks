import { useEffect, useMemo, useRef, useState } from "react";

import { getPageLabel } from "@/whiteboard/defaults";
import { subscribeSnapshot } from "@/whiteboard/snapshot-bus";
import type { PageSummary, WhiteboardStorage } from "@/whiteboard/types";

/** Maximum number of page thumbnails fetched per notebook. */
const THUMB_CACHE_LIMIT = 60;

/**
 * Loads the sidebar's page summaries (title, favorite, content flag) for a
 * notebook from storage.
 *
 * Refetches when `notebookId` changes or when `version` is bumped. `version`
 * is a deliberate refresh trigger — the caller increments it on rename,
 * favorite toggle, and page navigation so the list reflects those changes.
 *
 * @param storage - Storage implementation to read summaries from.
 * @param notebookId - Notebook whose pages to list; no fetch when empty.
 * @param version - Refresh counter; any change re-runs the fetch.
 * @returns Sorted page summaries, or an empty list before load / on error.
 */
export function usePageSummaries(
  storage: WhiteboardStorage,
  notebookId: string,
  version: number,
): PageSummary[] {
  const [summaries, setSummaries] = useState<PageSummary[]>([]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is a deliberate refresh trigger (rename/favorite)
  useEffect(() => {
    if (!notebookId) {
      return;
    }
    let cancelled = false;
    void storage
      .getPageSummaries(notebookId)
      .then((rows) => {
        if (!cancelled) {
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
  }, [storage, notebookId, version]);

  return summaries;
}

/**
 * Loads sidebar thumbnail SVGs for a notebook, once per notebook, then
 * patches individual entries as new snapshots are captured.
 *
 * Reads pages `1..min(pageCount, THUMB_CACHE_LIMIT)` in parallel and replaces
 * the whole map. The effect re-runs — clearing stale thumbnails first — only
 * when `notebookId` or `pageCount` changes, so search/filter changes never
 * refetch. An in-flight load is cancelled if the notebook changes mid-read.
 *
 * A subscription to the snapshot bus patches a single page's SVG in place
 * (O(1)) whenever the whiteboard captures the active page, so the sidebar
 * reflects edits without refetching.
 *
 * @param storage - Storage implementation to read snapshots from.
 * @param notebookId - Notebook whose thumbnails to load; no fetch when empty.
 * @param pageCount - Total pages in the notebook (capped at {@link THUMB_CACHE_LIMIT}).
 * @returns Map of page number to thumbnail SVG markup.
 *
 * @todo Lazily load offscreen rows (IntersectionObserver) only if the
 * sidebar actually feels slow.
 */
export function usePageSnapshots(
  storage: WhiteboardStorage,
  notebookId: string,
  pageCount: number,
): Map<number, string> {
  const [svgByPage, setSvgByPage] = useState<Map<number, string>>(new Map());
  const liveRef = useRef(new Map<number, string>());

  useEffect(() => {
    if (!notebookId) {
      return;
    }
    let cancelled = false;
    setSvgByPage(new Map());
    liveRef.current = new Map();

    const load = async () => {
      const next = new Map<number, string>();
      const count = Math.min(pageCount, THUMB_CACHE_LIMIT);
      await Promise.all(
        Array.from({ length: count }, (_, index) => index + 1).map(
          async (pageNumber) => {
            try {
              const snapshot = await storage.getPageSnapshot(
                notebookId,
                pageNumber,
              );
              if (snapshot) {
                next.set(pageNumber, snapshot.svg);
              }
            } catch {}
          },
        ),
      );
      if (!cancelled) {
        for (const [pageNumber, svg] of liveRef.current) {
          next.set(pageNumber, svg);
        }
        setSvgByPage(next);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [storage, notebookId, pageCount]);

  useEffect(() => {
    return subscribeSnapshot((pageNumber, svg) => {
      liveRef.current.set(pageNumber, svg);
      setSvgByPage((prev) => {
        if (prev.get(pageNumber) === svg) {
          return prev;
        }
        const next = new Map(prev);
        next.set(pageNumber, svg);
        return next;
      });
    });
  }, []);

  return svgByPage;
}

/**
 * Filter and search state for the sidebar page list.
 *
 * Applies, in order: the favorites filter, then the text query (matches
 * against the page label, raw name, and page number). While summaries are
 * still loading and no filter/query is active, synthesizes placeholder rows
 * for `1..pageCount` so the list renders immediately.
 *
 * Pure state and derivation — no storage, no effects.
 *
 * @param summaries - Full page list from {@link usePageSummaries}.
 * @param pageCount - Total pages, used for the loading placeholder rows.
 * @returns The filter/query controls plus the derived `visible` rows and a
 * `searching` flag for empty-state messaging.
 */
export function usePageFilter(
  summaries: PageSummary[],
  pageCount: number,
): {
  query: string;
  setQuery: (value: string) => void;
  filter: "all" | "favorites";
  setFilter: (value: "all" | "favorites") => void;
  visible: PageSummary[];
  searching: boolean;
} {
  const [filter, setFilter] = useState<"all" | "favorites">("all");
  const [query, setQuery] = useState("");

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

  const searching = query.trim().length > 0;

  return { query, setQuery, filter, setFilter, visible, searching };
}
