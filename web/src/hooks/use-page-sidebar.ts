import { useEffect, useState } from "react";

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
 * Loads sidebar thumbnail SVGs for a notebook, once per notebook.
 *
 * Reads pages `1..min(pageCount, THUMB_CACHE_LIMIT)` in parallel and replaces
 * the whole map. The effect re-runs — clearing stale thumbnails first — only
 * when `notebookId` or `pageCount` changes, so search/filter changes never
 * refetch. An in-flight load is cancelled if the notebook changes mid-read.
 *
 * @param storage - Storage implementation to read snapshots from.
 * @param notebookId - Notebook whose thumbnails to load; no fetch when empty.
 * @param pageCount - Total pages in the notebook (capped at {@link THUMB_CACHE_LIMIT}).
 * @returns Map of page number to thumbnail SVG markup.
 *
 * @todo Invalidate on `summariesVersion` and lazily load offscreen rows
 * (IntersectionObserver) only if the sidebar actually feels slow.
 */
export function usePageSnapshots(
  storage: WhiteboardStorage,
  notebookId: string,
  pageCount: number,
): Map<number, string> {
  const [svgByPage, setSvgByPage] = useState<Map<number, string>>(new Map());

  useEffect(() => {
    if (!notebookId) {
      return;
    }
    let cancelled = false;
    setSvgByPage(new Map());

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
        setSvgByPage(next);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [storage, notebookId, pageCount]);

  return svgByPage;
}
