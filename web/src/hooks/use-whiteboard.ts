import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { putAssetUrl } from "@/whiteboard/assets";
import {
  APP_DEFAULTS,
  createNotebookMeta,
  createPageDoc,
  loadPersistedTool,
  makeId,
  normalizePageName,
  nowIso,
  savePersistedTool,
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
import { publishSnapshot } from "@/whiteboard/snapshot-bus";
import type {
  CommitReason,
  ElementTransferRequest,
  NotebookMeta,
  PageDoc,
  SceneElement,
  Tool,
  TransferDirection,
  WhiteboardStorage,
} from "@/whiteboard/types";

const SNAPSHOT_INTERVAL_MS = 5000;

export type SaveStatus = "loading" | "saving" | "saved" | "error";

export function spreadPageNumbers(meta: NotebookMeta): [number, number] {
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
  storage: WhiteboardStorage,
  meta: NotebookMeta,
): Promise<Record<number, PageDoc>> {
  const entries = await Promise.all(
    spreadPageNumbers(meta).map(async (pageNumber) => {
      const existing = await storage.loadPage(meta.id, pageNumber);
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
      await storage.savePage(repaired);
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

export function useWhiteboard(storage: WhiteboardStorage) {
  const [meta, setMeta] = useState<NotebookMeta | null>(null);
  const [pages, setPages] = useState<Record<number, PageDoc>>({});
  const [activePageNumber, setActivePageNumber] = useState(1);
  const [tool, setToolState] = useState<Tool>(() =>
    typeof window === "undefined"
      ? APP_DEFAULTS.defaultTool
      : loadPersistedTool(window.localStorage),
  );
  const [status, setStatus] = useState<SaveStatus>("loading");
  const [transferTargetPage, setTransferTargetPage] = useState<number | null>(
    null,
  );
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
  const lastCaptureRef = useRef<{
    pageNumber: number;
    updatedAt: string;
  } | null>(null);

  if (!historyRef.current) {
    historyRef.current = new SpreadHistory();
  }

  const setTool = (next: Tool) => {
    setToolState(next);
    if (typeof window !== "undefined") {
      savePersistedTool(window.localStorage, next);
    }
  };

  pagesRef.current = pages;
  metaRef.current = meta;
  activePageNumberRef.current = activePageNumber;

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      const notebooks = await storage.listNotebooks();
      let notebook = notebooks[0];
      if (!notebook) {
        notebook = createNotebookMeta();
        await storage.saveNotebook(notebook);
      } else if (!notebook.pagesSeeded) {
        await storage.seedMissingPages(notebook.id, notebook.pageCount);
        notebook = { ...notebook, pagesSeeded: true };
        await storage.saveNotebook(notebook);
      }
      const spread = await loadSpreadPages(storage, notebook);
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
        void storage.savePage(page);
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
      if (document.visibilityState === "hidden") {
        return;
      }
      const currentMeta = metaRef.current;
      const pageNumber = activePageNumberRef.current;
      const page = pagesRef.current[pageNumber];
      if (!currentMeta || !page) {
        return;
      }
      const last = lastCaptureRef.current;
      if (
        last &&
        last.pageNumber === pageNumber &&
        last.updatedAt === page.updatedAt
      ) {
        return;
      }
      const engine = engines.current.get(pageNumber);
      if (!engine) {
        return;
      }
      try {
        const thumbnail = engine.captureThumbnail();
        await storage.savePageSnapshot({
          schema: "excalibooks.snapshot",
          version: 1,
          notebookId: currentMeta.id,
          pageNumber,
          svg: thumbnail,
          sourceUpdatedAt: page.updatedAt,
          createdAt: nowIso(),
        });
        lastCaptureRef.current = {
          pageNumber,
          updatedAt: page.updatedAt,
        };
        publishSnapshot(pageNumber, thumbnail);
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
  }, [storage]);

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
      void storage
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
    void storage.saveNotebook(nextMeta);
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
        const nextPages = await loadSpreadPages(storage, nextMeta);
        setPages(nextPages);
        pagesRef.current = nextPages;
      }
      activePageNumberRef.current = clamped;
      setActivePageNumber(clamped);
      await storage.saveNotebook(nextMeta);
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
    void storage.loadPage(notebookId, pageNumber).then((page) => {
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

  const handleImageFile = async (event: ChangeEvent<HTMLInputElement>) => {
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
      await storage.putAsset(assetId, file);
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

  return {
    meta,
    pages,
    activePageNumber,
    tool,
    setTool,
    status,
    transferTargetPage,
    summariesVersion,
    fileInputRef,
    handleCommit,
    handleRenamePage,
    handleReady,
    handleActivate,
    goToPage,
    handleToggleFavorite,
    handleUndo,
    handleRedo,
    handleTransferHover,
    handleTransferRequest,
    moveSpread,
    withEngine,
    handleImageFile,
  };
}
