"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import {
  APP_DEFAULTS,
  getPageLabel,
  normalizePageName,
} from "@/whiteboard/defaults";

interface PageTitleProps {
  pageNumber: number;
  name?: string;
  active: boolean;
  onRename: (pageNumber: number, name: string) => void;
}

export function PageTitle({
  pageNumber,
  name,
  active,
  onRename,
}: PageTitleProps) {
  const cancelledRef = useRef(false);
  const [draft, setDraft] = useState(name ?? "");
  const label = getPageLabel({ pageNumber, name });

  useEffect(() => {
    setDraft(name ?? "");
  }, [name]);

  const commit = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      return;
    }
    const next = normalizePageName(draft);
    if (next !== normalizePageName(name)) {
      onRename(pageNumber, next ?? "");
    }
  };

  return (
    <input
      type="text"
      value={draft}
      placeholder={label}
      aria-label={`Name for page ${pageNumber}`}
      maxLength={APP_DEFAULTS.page.nameMaxLength}
      spellCheck={false}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          cancelledRef.current = true;
          setDraft(name ?? "");
          event.currentTarget.blur();
        }
      }}
      className={cn(
        "w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 py-1 text-center text-sm outline-none transition-[color,box-shadow] duration-200 placeholder:text-muted-foreground/60 hover:bg-muted/40 focus-visible:border-ring focus-visible:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/30",
        active ? "font-medium text-foreground" : "text-muted-foreground",
      )}
    />
  );
}
