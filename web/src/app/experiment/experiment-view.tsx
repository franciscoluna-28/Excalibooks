"use client";

import { useEffect, useRef, useState } from "react";

import { PageCanvas } from "@/components/whiteboard/PageCanvas";
import { PageNav } from "@/components/whiteboard/PageNav";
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
import type {
  CommitReason,
  ElementTransferRequest,
  NotebookMeta,
  PageDoc,
  SceneElement,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";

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

  const pagesRef = useRef(pages);
  const metaRef = useRef(meta);
  const activePageNumberRef = useRef(activePageNumber);
  const historyRef = useRef<SpreadHistory | null>(null);
  const engines = useRef(new Map<number, WhiteboardEngine>());
  const saveTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const pendingSaves = useRef(new Map<number, PageDoc>());
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!historyRef.current) {
    historyRef.current = new SpreadHistory();
  }

  pagesRef.current = pages;
  metaRef.current = meta;
  activePageNumberRef.current = activePageNumber;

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
    const nextMeta: NotebookMeta = {
      ...current,
      spreadIndex: nextIndex,
      activePageNumber: nextIndex * 2 + 1,
      updatedAt: nowIso(),
    };
    metaRef.current = nextMeta;
    setMeta(nextMeta);
    historyRef.current?.clear();
    setTransferTargetPage(null);
    setStatus("saving");
    try {
      const nextPages = await loadSpreadPages(nextMeta);
      setPages(nextPages);
      pagesRef.current = nextPages;
      activePageNumberRef.current = nextMeta.activePageNumber;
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

  const pageNumbers = spreadPageNumbers(meta);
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
                    "relative aspect-[2/3] h-[min(72vh,760px)] min-h-[420px] overflow-hidden rounded-xl border bg-white shadow-sm",
                    active && !transferTarget && "ring-2 ring-[#6965db]/40",
                    transferTarget && "ring-2 ring-[#6965db]",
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
    </main>
  );
}
