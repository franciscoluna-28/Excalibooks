"use client";

import { useEffect, useRef, useState } from "react";

import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PageCanvas } from "@/components/whiteboard/PageCanvas";
import { PageNav } from "@/components/whiteboard/PageNav";
import { PageSidebar } from "@/components/whiteboard/PageSidebar";
import { PageTitle } from "@/components/whiteboard/PageTitle";
import { Toolbar } from "@/components/whiteboard/Toolbar";
import { cn } from "@/lib/utils";
import { putAssetUrl } from "@/whiteboard/assets";
import {
  APP_DEFAULTS,
  createNotebookMeta,
  createPageDoc,
  makeId,
  normalizePageName,
  nowIso,
} from "@/whiteboard/defaults";
import {
  dedupeElementsById,
  mergeTransferredElements,
} from "@/whiteboard/elements";
import type { WhiteboardEngine } from "@/whiteboard/engine";
import { clamp, clampElementsToPage } from "@/whiteboard/geometry";
import {
  cloneElements,
  SpreadHistory,
  type SpreadSnapshot,
} from "@/whiteboard/history";
import { whiteboardStorage } from "@/whiteboard/storage";
import { renderPageToSvg } from "@/whiteboard/svg";
import type {
  CommitReason,
  ElementTransferRequest,
  NotebookMeta,
  PageDoc,
  SceneElement,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";

const SIDEBAR_OPEN_KEY = "excalibooks.sidebarOpen";
const SNAPSHOT_INTERVAL_MS = 5000;

type SaveStatus = "loading" | "saving" | "saved" | "error";

function spreadPageNumbers(meta: NotebookMeta): [number, number] {
  return [meta.spreadIndex * 2 + 1, meta.spreadIndex * 2 + 2];
}

function snapshotSpread(
  pages: Record<number, PageDoc>,
  activePageNumber: number,
  pageNumbers: readonly number[],
): SpreadSnapshot {
  const snapshot: SpreadSnapshot = {
    activePageNumber,
    pages: {},
  };
  for (const pageNumber of pageNumbers) {
    const page = pages[pageNumber];
    if (page) {
      snapshot.pages[pageNumber] = cloneElements(page.elements);
    }
  }
  return snapshot;
}

async function loadSpreadPages(
  meta: NotebookMeta,
): Promise<Record<number, PageDoc>> {
  const entries = await Promise.all(
    spreadPageNumbers(meta).map(async (pageNumber) => {
      const existing = await whiteboardStorage.loadPage(meta.id, pageNumber);
      const page = existing ?? createPageDoc(meta.id, pageNumber);
      const elements = dedupeElementsById(page.elements);
      if (elements.length === page.elements.length) {
        return [pageNumber, page] as const;
      }
      const repaired: PageDoc = {
        ...page,
        elements,
        updatedAt: nowIso(),
      };
      await whiteboardStorage.savePage(repaired);
      return [pageNumber, repaired] as const;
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
  const [tool, setTool] = useState<Tool>(APP_DEFAULTS.defaultTool);
  const [status, setStatus] = useState<SaveStatus>("loading");
  const [transferTargetPage, setTransferTargetPage] = useState<number | null>(
    null,
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [summariesVersion, setSummariesVersion] = useState(0);

  const pagesRef = useRef(pages);
  const metaRef = useRef(meta);
  const activePageNumberRef = useRef(activePageNumber);
  const historyRef = useRef<SpreadHistory | null>(null);
  const engines = useRef(new Map<number, WhiteboardEngine>());
  const saveTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const pendingSaves = useRef(new Map<number, PageDoc>());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const snapshotTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  if (!historyRef.current) {
    historyRef.current = new SpreadHistory();
  }

  pagesRef.current = pages;
  metaRef.current = meta;
  activePageNumberRef.current = activePageNumber;

  useEffect(() => {
    const stored = window.localStorage.getItem(SIDEBAR_OPEN_KEY);
    setSidebarOpen(stored === "1");
  }, []);

  const handleSidebarOpenChange = (open: boolean) => {
    setSidebarOpen(open);
    window.localStorage.setItem(SIDEBAR_OPEN_KEY, open ? "1" : "0");
  };

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      let notebook = await whiteboardStorage.loadNotebook();
      if (!notebook) {
        notebook = createNotebookMeta();
        await whiteboardStorage.saveNotebook(notebook);
      } else {
        // TEMPORARY: backfill full page set for notebooks created before
        // storage-level seeding. Remove once existing books are migrated.
        await whiteboardStorage.seedMissingPages(
          notebook.id,
          notebook.pageCount,
        );
      }
      const spread = await loadSpreadPages(notebook);
      if (cancelled) {
        return;
      }
      setMeta(notebook);
      setPages(spread);
      pagesRef.current = spread;
      activePageNumberRef.current = notebook.activePageNumber;
      historyRef.current?.clear();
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

    const captureSnapshot = async () => {
      const currentMeta = metaRef.current;
      const pageNumber = activePageNumberRef.current;
      const page = pagesRef.current[pageNumber];
      if (!currentMeta || !page) {
        return;
      }
      try {
        const existing = await whiteboardStorage.getPageSnapshot(
          currentMeta.id,
          pageNumber,
        );
        const upToDate =
          existing &&
          existing.sourceUpdatedAt === page.updatedAt &&
          existing.svg.includes('width="100%"');
        if (upToDate) {
          return;
        }
        const svg = await renderPageToSvg(page, {
          resolveAsset: async (assetId) => {
            const blob = await whiteboardStorage.getAsset(assetId);
            if (!blob) {
              return null;
            }
            return await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.onerror = () =>
                reject(reader.error ?? new Error("Failed to read asset"));
              reader.readAsDataURL(blob);
            });
          },
        });
        await whiteboardStorage.savePageSnapshot({
          schema: "excalibooks.snapshot",
          version: 1,
          notebookId: currentMeta.id,
          pageNumber,
          svg,
          sourceUpdatedAt: page.updatedAt,
          createdAt: nowIso(),
        });
        setSummariesVersion((version) => version + 1);
      } catch {}
    };

    snapshotTimerRef.current = setInterval(() => {
      void captureSnapshot();
    }, SNAPSHOT_INTERVAL_MS);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", flushPendingSaves);
      flushPendingSaves();
      if (snapshotTimerRef.current) {
        clearInterval(snapshotTimerRef.current);
        snapshotTimerRef.current = null;
      }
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
    }, APP_DEFAULTS.persistence.saveDebounceMs);
    saveTimers.current.set(page.pageNumber, timer);
  };

  const recordHistory = () => {
    const current = metaRef.current;
    if (!current) {
      return;
    }
    historyRef.current?.push(
      snapshotSpread(
        pagesRef.current,
        activePageNumberRef.current,
        spreadPageNumbers(current),
      ),
    );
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
    recordHistory();
    const updated: PageDoc = {
      ...current,
      elements: dedupeElementsById(elements),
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
    setSummariesVersion((version) => version + 1);
  };

  const handleReady = (pageNumber: number, engine: WhiteboardEngine | null) => {
    if (engine) {
      engines.current.set(pageNumber, engine);
    } else {
      engines.current.delete(pageNumber);
    }
  };

  const handleActivate = (pageNumber: number) => {
    if (pageNumber === activePageNumberRef.current) {
      return;
    }
    activePageNumberRef.current = pageNumber;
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

  const goToPage = async (pageNumber: number) => {
    const current = metaRef.current;
    if (!current) {
      return;
    }
    const clamped = clamp(pageNumber, 1, current.pageCount);
    const nextSpread = Math.floor((clamped - 1) / 2);
    const sameSpread = nextSpread === current.spreadIndex;
    const nextMeta: NotebookMeta = {
      ...current,
      spreadIndex: nextSpread,
      activePageNumber: clamped,
      updatedAt: nowIso(),
    };
    metaRef.current = nextMeta;
    setMeta(nextMeta);
    historyRef.current?.clear();
    setTransferTargetPage(null);
    setStatus("saving");
    try {
      if (!sameSpread) {
        const nextPages = await loadSpreadPages(nextMeta);
        setPages(nextPages);
        pagesRef.current = nextPages;
      }
      activePageNumberRef.current = clamped;
      setActivePageNumber(clamped);
      await whiteboardStorage.saveNotebook(nextMeta);
      setStatus("saved");
      setSummariesVersion((version) => version + 1);
    } catch {
      setStatus("error");
    }
  };

  const handleToggleFavorite = (pageNumber: number, favorite: boolean) => {
    const apply = (current: PageDoc) => {
      const updated: PageDoc = { ...current, updatedAt: nowIso() };
      if (favorite) {
        updated.favorite = true;
      } else {
        delete updated.favorite;
      }
      const nextPages = { ...pagesRef.current, [pageNumber]: updated };
      pagesRef.current = nextPages;
      setPages(nextPages);
      scheduleSave(updated);
      setSummariesVersion((version) => version + 1);
    };

    const inMemory = pagesRef.current[pageNumber];
    if (inMemory) {
      apply(inMemory);
      return;
    }
    const notebookId = metaRef.current?.id;
    if (!notebookId) {
      return;
    }
    void whiteboardStorage.loadPage(notebookId, pageNumber).then((page) => {
      if (page) {
        apply(page);
      }
    });
  };

  const applySpreadSnapshot = (snapshot: SpreadSnapshot) => {
    const nextPages = { ...pagesRef.current };
    const pageNumbers = Object.keys(snapshot.pages).map(Number);
    for (const pageNumber of pageNumbers) {
      const current = nextPages[pageNumber];
      if (!current) {
        continue;
      }
      nextPages[pageNumber] = {
        ...current,
        elements: dedupeElementsById(cloneElements(snapshot.pages[pageNumber])),
        updatedAt: nowIso(),
      };
    }
    pagesRef.current = nextPages;
    setPages(nextPages);
    for (const pageNumber of pageNumbers) {
      const page = nextPages[pageNumber];
      if (!page) {
        continue;
      }
      engines.current.get(pageNumber)?.replaceElements(page.elements);
      scheduleSave(page);
    }
    handleActivate(snapshot.activePageNumber);
    setTransferTargetPage(null);
  };

  const handleUndo = () => {
    const current = metaRef.current;
    if (!current) {
      return;
    }
    const previous = historyRef.current?.undo(
      snapshotSpread(
        pagesRef.current,
        activePageNumberRef.current,
        spreadPageNumbers(current),
      ),
    );
    if (previous) {
      applySpreadSnapshot(previous);
    }
  };

  const handleRedo = () => {
    const current = metaRef.current;
    if (!current) {
      return;
    }
    const next = historyRef.current?.redo(
      snapshotSpread(
        pagesRef.current,
        activePageNumberRef.current,
        spreadPageNumbers(current),
      ),
    );
    if (next) {
      applySpreadSnapshot(next);
    }
  };

  const handleTransferHover = (
    sourcePageNumber: number,
    direction: TransferDirection | null,
  ) => {
    const current = metaRef.current;
    if (!current || !direction) {
      setTransferTargetPage(null);
      return;
    }
    const [leftPage, rightPage] = spreadPageNumbers(current);
    if (sourcePageNumber === leftPage && direction === "right") {
      setTransferTargetPage(rightPage);
    } else if (sourcePageNumber === rightPage && direction === "left") {
      setTransferTargetPage(leftPage);
    } else {
      setTransferTargetPage(null);
    }
  };

  const handleTransferRequest = (
    sourcePageNumber: number,
    request: ElementTransferRequest,
  ): boolean => {
    const current = metaRef.current;
    if (!current) {
      return false;
    }
    const [leftPage, rightPage] = spreadPageNumbers(current);
    const targetPageNumber =
      sourcePageNumber === leftPage && request.direction === "right"
        ? rightPage
        : sourcePageNumber === rightPage && request.direction === "left"
          ? leftPage
          : null;
    if (targetPageNumber === null) {
      return false;
    }
    const sourcePage = pagesRef.current[sourcePageNumber];
    const targetPage = pagesRef.current[targetPageNumber];
    if (!sourcePage || !targetPage) {
      return false;
    }
    const deltaX =
      request.direction === "right"
        ? -current.pageSize.width
        : current.pageSize.width;
    const transferred = cloneElements(request.elements);
    if (transferred.length === 0) {
      return false;
    }
    for (const element of transferred) {
      element.x += deltaX;
    }
    clampElementsToPage(transferred, current.pageSize);
    const ids = new Set(transferred.map((element) => element.id));
    const sourceElements = sourcePage.elements.filter(
      (element) => !ids.has(element.id),
    );
    const targetElements = mergeTransferredElements(
      targetPage.elements,
      transferred,
    );

    recordHistory();
    const updatedAt = nowIso();
    const nextSource: PageDoc = {
      ...sourcePage,
      elements: sourceElements,
      updatedAt,
    };
    const nextTarget: PageDoc = {
      ...targetPage,
      elements: targetElements,
      updatedAt,
    };
    const nextPages = {
      ...pagesRef.current,
      [sourcePageNumber]: nextSource,
      [targetPageNumber]: nextTarget,
    };
    pagesRef.current = nextPages;
    setPages(nextPages);
    scheduleSave(nextSource);
    scheduleSave(nextTarget);
    engines.current.get(targetPageNumber)?.replaceElements(
      targetElements,
      transferred.map((element) => element.id),
    );
    handleActivate(targetPageNumber);
    setTransferTargetPage(null);
    return true;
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
    await goToPage(nextIndex * 2 + 1);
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

  const pageNumbers = spreadPageNumbers(meta);
  const lastSpread = Math.max(0, Math.ceil(meta.pageCount / 2) - 1);
  const statusLabel =
    status === "saving"
      ? "Saving…"
      : status === "error"
        ? "Save failed"
        : "Saved locally";

  return (
    <TooltipProvider delay={300}>
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={handleSidebarOpenChange}
        defaultOpen={false}
        className="h-dvh overflow-hidden"
      >
        <PageSidebar
          notebookId={meta.id}
          pageCount={meta.pageCount}
          activePageNumber={activePageNumber}
          onNavigate={(pageNumber) => void goToPage(pageNumber)}
          onToggleFavorite={handleToggleFavorite}
          summariesVersion={summariesVersion}
        />

        <SidebarInset className="relative min-w-0 overflow-hidden bg-background">
          <div className="absolute left-3 top-3 z-10 flex items-center gap-2">
            <SidebarTrigger />
            <span className="text-xs text-muted-foreground">
              Pages {pageNumbers[0]}–{pageNumbers[1]} of {meta.pageCount}
            </span>
          </div>
          <div className="pointer-events-none absolute right-5 top-4 text-xs text-muted-foreground">
            {statusLabel}
          </div>

          <div className="relative flex flex-1 items-center justify-center px-16">
            <div className="absolute left-2 top-1/2 z-10 -translate-y-1/2">
              <PageNav
                direction="previous"
                disabled={meta.spreadIndex <= 0}
                onClick={() => void moveSpread(-1)}
              />
            </div>
            <div className="flex h-full min-h-0 items-center justify-center gap-8 py-12">
              {pageNumbers.map((pageNumber) => {
                const page = pages[pageNumber];
                if (!page) {
                  return null;
                }
                const active = pageNumber === activePageNumber;
                const transferTarget = pageNumber === transferTargetPage;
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
                        "relative aspect-2/3 h-[min(72vh,760px)] min-h-105 overflow-hidden rounded-xl border bg-card shadow-sm",
                        active && !transferTarget && "ring-2 ring-wb-accent/40",
                        transferTarget && "ring-2 ring-wb-accent",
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
                        onTransferRequest={handleTransferRequest}
                        onTransferHover={handleTransferHover}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="absolute right-2 top-1/2 z-10 -translate-y-1/2">
              <PageNav
                direction="next"
                disabled={meta.spreadIndex >= lastSpread}
                onClick={() => void moveSpread(1)}
              />
            </div>
          </div>

          <div className="flex justify-center pb-5">
            <Toolbar
              tool={tool}
              onToolChange={setTool}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onImage={() => fileInputRef.current?.click()}
              onSendToBack={() =>
                withEngine((engine) => engine.sendSelectionToBack())
              }
              onBringToFront={() =>
                withEngine((engine) => engine.bringSelectionToFront())
              }
              onZoomIn={() => withEngine((engine) => engine.zoomIn())}
              onZoomOut={() => withEngine((engine) => engine.zoomOut())}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => void handleImageFile(event)}
          />
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
