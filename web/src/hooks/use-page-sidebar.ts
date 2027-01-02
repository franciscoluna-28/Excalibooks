import { useMemo, useState } from "react";

import { getPageLabel } from "@/whiteboard/defaults";
import type { PageSummary } from "@/whiteboard/types";

export function usePageFilter(summaries: PageSummary[]): {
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
    const trimmed = query.trim().toLowerCase().replace(/\s+/g, " ");
    if (!trimmed) {
      return rows;
    }
    return rows.filter((row) => {
      const label = getPageLabel({
        pageNumber: row.pageNumber,
        name: row.name,
      });
      return (
        label.toLowerCase().includes(trimmed) ||
        (row.name?.toLowerCase().includes(trimmed) ?? false) ||
        row.contentText.toLowerCase().includes(trimmed) ||
        String(row.pageNumber).includes(trimmed)
      );
    });
  }, [summaries, filter, query]);

  return {
    query,
    setQuery,
    filter,
    setFilter,
    visible,
    searching: query.trim().length > 0,
  };
}
