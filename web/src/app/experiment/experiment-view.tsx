"use client";

import { useEffect, useRef, useState } from "react";

import { PageCanvas } from "@/components/whiteboard/PageCanvas";
import { PageNav } from "@/components/whiteboard/PageNav";
import { PageTitle } from "@/components/whiteboard/PageTitle";
import { Toolbar } from "@/components/whiteboard/Toolbar";
import { cn } from "@/lib/utils";
import { putAssetUrl } from "@/whiteboard/assets";
import {
  createNotebookMeta,
  createPageDoc,
  DEFAULT_TOOL,
  makeId,
  normalizePageName,
  nowIso,
  SAVE_DEBOUNCE_MS,
} from "@/whiteboard/defaults";
import type { WhiteboardEngine } from "@/whiteboard/engine";
import { clamp } from "@/whiteboard/geometry";
import { whiteboardStorage } from "@/whiteboard/storage";
import type {
  CommitReason,
  NotebookMeta,
  PageDoc,
  SceneElement,
  Tool,
} from "@/whiteboard/types";

type SaveStatus = "loading" | "saving" | "saved" | "error";

async function loadSpreadPages(
  meta: NotebookMeta,
): Promise<Record<number, PageDoc>> {
  const pageNumbers = [meta.spreadIndex * 2 + 1, meta.spreadIndex * 2 + 2];
  const entries = await Promise.all(
    pageNumbers.map(async (pageNumber) => {
      const existing = await whiteboardStorage.loadPage(meta.id, pageNumber);
      return [
        pageNumber,
        existing ?? createPageDoc(meta.id, pageNumber),
      ] as const;
    }),
  );
  return Object.fromEntries(entries);
}

function imageDimensions(
  url: string,
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () =>
      resolve({
        width: image.naturalWidth || image.width,
        height: image.naturalHeight || image.height,
      });
    image.onerror = () => reject(new Error("Could not read image"));
    image.src = url;
  });
}

export function ExperimentView() {
  const [meta, setMeta] = useState<NotebookMeta | null>(null);
  const [pages, setPages] = useState<Record<number, PageDoc>>({});
  const [activePageNumber, setActivePageNumber] = useState(1);
  const [tool, setTool] = useState<Tool>(DEFAULT_TOOL);
  const [status, setStatus] = useState<SaveStatus>("loading");
  const [transferTargetPage, setTransferTargetPage] = useState<number | null>(
    null,
  );

  const pagesRef = useRef(pages);
  const metaRef = useRef(meta);
  const engines = useRef(new Map<number, WhiteboardEngine>());
  const saveTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const pendingSaves = useRef(new Map<number, PageDoc>());
  const fileInputRef = useRef<HTMLInputElement>(null);

  pagesRef.current = pages;
  metaRef.current = meta;

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      let notebook = await whiteboardStorage.loadNotebook();
      if (!notebook) {
        notebook = createNotebookMeta();
        await whiteboardStorage.saveNotebook(notebook);
      }
      const spread = await loadSpreadPages(notebook);
      if (cancelled) {
        return;
      }
      setMeta(notebook);
      setPages(spread);
      pagesRef.current = spread;
      setActivePageNumber(notebook.activePageNumber);
      setStatus("saved");
    };

    void start().catch(() => {
      if (!cancelled) {
        setStatus("error");
      }
    });

    const flushPendingSaves = () => {
      for (const page of pendingSaves.current.values()) {
        void whiteboardStorage.savePage(page);
      }
      pendingSaves.current.clear();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushPendingSaves();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", flushPendingSaves);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", flushPendingSaves);
      flushPendingSaves();
      for (const timer of saveTimers.current.values()) {
        clearTimeout(timer);
      }
      saveTimers.current.clear();
      for (const engine of engines.current.values()) {
        engine.destroy();
      }
      engines.current.clear();
    };
  }, []);

  const scheduleSave = (page: PageDoc) => {
    const existing = saveTimers.current.get(page.pageNumber);
    if (existing) {
      clearTimeout(existing);
    }
    setStatus("saving");
    pendingSaves.current.set(page.pageNumber, page);
    const timer = setTimeout(() => {
      saveTimers.current.delete(page.pageNumber);
      pendingSaves.current.delete(page.pageNumber);
      void whiteboardStorage
        .savePage(page)
        .then(() => setStatus("saved"))
        .catch(() => setStatus("error"));
    }, SAVE_DEBOUNCE_MS);
    saveTimers.current.set(page.pageNumber, timer);
  };

  const handleCommit = (
    pageNumber: number,
    elements: SceneElement[],
    _reason: CommitReason,
  ) => {
    const current = pagesRef.current[pageNumber];
    if (!current) {
      return;
    }
    const updated: PageDoc = {
      ...current,
      elements,
      updatedAt: nowIso(),
    };
    const nextPages = { ...pagesRef.current, [pageNumber]: updated };
    pagesRef.current = nextPages;
    setPages(nextPages);
    scheduleSave(updated);
  };

  const handleRenamePage = (pageNumber: number, rawName: string) => {
    const current = pagesRef.current[pageNumber];
    if (!current) {
      return;
    }
    const name = normalizePageName(rawName);
    if (name === normalizePageName(current.name)) {
      return;
    }
    const updated: PageDoc = { ...current, updatedAt: nowIso() };
    if (name) {
      updated.name = name;
    } else {
      delete updated.name;
    }
    const nextPages = { ...pagesRef.current, [pageNumber]: updated };
    pagesRef.current = nextPages;
    setPages(nextPages);
    scheduleSave(updated);
  };

  const handleReady = (pageNumber: number, engine: WhiteboardEngine | null) => {
    if (engine) {
      engines.current.set(pageNumber, engine);
    } else {
      engines.current.delete(pageNumber);
    }
  };

  const handleActivate = (pageNumber: number) => {
    if (pageNumber === activePageNumber) {
      return;
    }
    setActivePageNumber(pageNumber);
    const current = metaRef.current;
    if (!current) {
      return;
    }
    const nextMeta = {
      ...current,
      activePageNumber: pageNumber,
      updatedAt: nowIso(),
    };
    metaRef.current = nextMeta;
    setMeta(nextMeta);
    void whiteboardStorage.saveNotebook(nextMeta);
  };

  const moveSpread = async (delta: number) => {
    const current = metaRef.current;
    if (!current) {
      return;
    }
    const lastSpread = Math.max(0, Math.ceil(current.pageCount / 2) - 1);
    const nextIndex = clamp(current.spreadIndex + delta, 0, lastSpread);
    if (nextIndex === current.spreadIndex) {
      return;
    }
    const nextMeta: NotebookMeta = {
      ...current,
      spreadIndex: nextIndex,
      activePageNumber: nextIndex * 2 + 1,
      updatedAt: nowIso(),
    };
    metaRef.current = nextMeta;
    setMeta(nextMeta);
    setTool("select");
    setStatus("saving");
    try {
      const nextPages = await loadSpreadPages(nextMeta);
      setPages(nextPages);
      pagesRef.current = nextPages;
      setActivePageNumber(nextMeta.activePageNumber);
      await whiteboardStorage.saveNotebook(nextMeta);
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  };

  const withEngine = (action: (engine: WhiteboardEngine) => void) => {
    const engine = engines.current.get(activePageNumber);
    if (engine) {
      action(engine);
    }
  };

  const handleImageFile = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    const engine = engines.current.get(activePageNumber);
    if (!engine) {
      return;
    }
    try {
      const assetId = makeId();
      await whiteboardStorage.putAsset(assetId, file);
      const url = putAssetUrl(assetId, file);
      const dimensions = await imageDimensions(url);
      await engine.insertImage({
        assetId,
        url,
        width: dimensions.width,
        height: dimensions.height,
      });
    } catch {
      setStatus("error");
    }
  };

  if (!meta) {
    return (
      <main className="flex h-dvh items-center justify-center text-sm text-muted-foreground">
        {status === "error"
          ? "Could not load the whiteboard."
          : "Loading whiteboard…"}
      </main>
    );
  }

  const pageNumbers = [meta.spreadIndex * 2 + 1, meta.spreadIndex * 2 + 2];
  const lastSpread = Math.max(0, Math.ceil(meta.pageCount / 2) - 1);
  const statusLabel =
    status === "saving"
      ? "Saving…"
      : status === "error"
        ? "Save failed"
        : "Saved locally";

  return (
    <main className="relative flex h-dvh w-full flex-col overflow-hidden bg-[#fafafa]">
      <div className="pointer-events-none absolute left-5 top-4 text-xs text-muted-foreground">
        Pages {pageNumbers[0]}–{pageNumbers[1]} of {meta.pageCount}
      </div>
      <div className="pointer-events-none absolute right-5 top-4 text-xs text-muted-foreground">
        {statusLabel}
      </div>

      <div className="relative flex flex-1 items-center justify-center px-32">
        <PageNav
          direction="previous"
          disabled={meta.spreadIndex <= 0}
          onClick={() => void moveSpread(-1)}
          className="absolute left-8 top-1/2 -translate-y-1/2"
        />
        <div className="flex h-full min-h-0 items-center justify-center gap-8 py-12">
          {pageNumbers.map((pageNumber) => {
            const page = pages[pageNumber];
            if (!page) {
              return null;
            }
            const active = pageNumber === activePageNumber;
            return (
              <div key={pageNumber} className="flex flex-col gap-2">
                <PageTitle
                  pageNumber={pageNumber}
                  name={page.name}
                  active={active}
                  onRename={handleRenamePage}
                />
                <div
                  className={cn(
                    "relative aspect-[2/3] h-[min(72vh,760px)] min-h-[420px] overflow-hidden rounded-xl border bg-white shadow-sm",
                    active && "ring-2 ring-[#6965db]/40",
                  )}
                >
                  <PageCanvas
                    page={page}
                    active={active}
                    tool={tool}
                    onActivate={handleActivate}
                    onCommit={handleCommit}
                    onToolChange={setTool}
                    onReady={handleReady}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <PageNav
          direction="next"
          disabled={meta.spreadIndex >= lastSpread}
          onClick={() => void moveSpread(1)}
          className="absolute right-8 top-1/2 -translate-y-1/2"
        />
      </div>

      <div className="flex justify-center pb-5">
        <Toolbar
          tool={tool}
          onToolChange={setTool}
          onUndo={() => withEngine((engine) => engine.undo())}
          onRedo={() => withEngine((engine) => engine.redo())}
          onImage={() => fileInputRef.current?.click()}
          onZoomIn={() => withEngine((engine) => engine.zoomIn())}
          onZoomOut={() => withEngine((engine) => engine.zoomOut())}
          onFit={() => withEngine((engine) => engine.fitPage())}
        />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => void handleImageFile(event)}
      />
    </main>
  );
}
