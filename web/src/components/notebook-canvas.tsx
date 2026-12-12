"use client";

import type { ExcalidrawInitialDataState } from "@excalidraw/excalidraw/types";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useUpdateNotebookPage } from "@/lib/api/queries";

const Excalidraw = dynamic(() => import("./excalidraw-client"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      Loading canvas…
    </div>
  ),
});

const SAVE_DEBOUNCE_MS = 900;

type Scene = {
  elements: readonly { versionNonce: number }[];
  files: Record<string, unknown>;
  viewBackgroundColor: string;
};

type SaveStatus = "saved" | "dirty" | "saving" | "error";

type NotebookCanvasProps = {
  notebookID: string;
  pageNumber: number;
  content?: Record<string, unknown>;
};

function toInitialData(
  content?: Record<string, unknown>,
): ExcalidrawInitialDataState {
  return {
    elements:
      (content?.elements as ExcalidrawInitialDataState["elements"]) ?? [],
    appState:
      (content?.appState as ExcalidrawInitialDataState["appState"]) ?? {},
    files: (content?.files as ExcalidrawInitialDataState["files"]) ?? {},
    scrollToContent: true,
  };
}

function signature(scene: Scene): string {
  let acc = `${scene.viewBackgroundColor}|${Object.keys(scene.files).length}|${scene.elements.length}`;
  for (const element of scene.elements) {
    acc += `|${element.versionNonce}`;
  }
  return acc;
}

function payload(scene: Scene): Record<string, unknown> {
  return {
    type: "excalidraw",
    version: 2,
    source: "excalibooks",
    elements: scene.elements,
    appState: { viewBackgroundColor: scene.viewBackgroundColor },
    files: scene.files,
  };
}

export function NotebookCanvas({
  notebookID,
  pageNumber,
  content,
}: NotebookCanvasProps) {
  const save = useUpdateNotebookPage(notebookID, pageNumber);
  const initialData = useMemo(() => toInitialData(content), [content]);

  const latestRef = useRef<Scene | null>(null);
  const savedSigRef = useRef<string | null>(null);
  const queuedSigRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const inFlightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (inFlightRef.current || !dirtyRef.current) return;

    const scene = latestRef.current;
    if (!scene) return;

    const sig = signature(scene);
    dirtyRef.current = false;
    inFlightRef.current = true;
    setStatus("saving");

    let failed = false;
    save.mutate(payload(scene), {
      onSuccess: () => {
        savedSigRef.current = sig;
      },
      onError: () => {
        failed = true;
        dirtyRef.current = true;
        setStatus("error");
      },
      onSettled: () => {
        inFlightRef.current = false;
        if (failed) return;
        if (dirtyRef.current) {
          flush();
          return;
        }
        setStatus("saved");
      },
    });
  }, [save.mutate]);

  const commitIfChanged = useCallback(() => {
    const scene = latestRef.current;
    if (!scene) return;

    const sig = signature(scene);
    if (savedSigRef.current === null) {
      savedSigRef.current = sig;
      return;
    }
    if (sig === savedSigRef.current || sig === queuedSigRef.current) return;

    queuedSigRef.current = sig;
    dirtyRef.current = true;
    setStatus("dirty");
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, SAVE_DEBOUNCE_MS);
  }, [flush]);

  const flushNow = useCallback(() => {
    const scene = latestRef.current;
    if (scene) {
      const sig = signature(scene);
      if (savedSigRef.current === null) {
        savedSigRef.current = sig;
      } else if (sig !== savedSigRef.current) {
        dirtyRef.current = true;
        queuedSigRef.current = sig;
      }
    }
    flush();
  }, [flush]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushNow();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", flushNow);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", flushNow);
      flushNow();
    };
  }, [flushNow]);

  const statusLabel =
    status === "saving"
      ? "Saving…"
      : status === "dirty"
        ? "Unsaved"
        : status === "error"
          ? "Save failed"
          : "Saved";

  return (
    <div className="relative h-full w-full">
      <Excalidraw
        initialData={initialData}
        onChange={(elements, appState, files) => {
          latestRef.current = {
            elements,
            files: files as unknown as Record<string, unknown>,
            viewBackgroundColor: appState.viewBackgroundColor,
          };
          commitIfChanged();
        }}
      />
      <span className="pointer-events-none absolute right-3 bottom-3 rounded-md border bg-background/90 px-2 py-1 text-xs text-muted-foreground">
        {statusLabel}
      </span>
    </div>
  );
}
