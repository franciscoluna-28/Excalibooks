"use client";

import type {
  ExcalidrawImperativeAPI,
  ExcalidrawInitialDataState,
} from "@excalidraw/excalidraw/types";
import dynamic from "next/dynamic";
import {
  type ComponentProps,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  setNotebookImageDeleted,
  uploadNotebookImage,
  useUpdateNotebookPage,
} from "@/lib/api/queries";
import { APP_DEFAULTS } from "@/whiteboard/defaults";

const Excalidraw = dynamic(() => import("./excalidraw-client"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      Loading canvas…
    </div>
  ),
});

type ExcalidrawProps = ComponentProps<typeof Excalidraw>;
type OnChange = NonNullable<ExcalidrawProps["onChange"]>;
type SceneElement = Parameters<OnChange>[0][number];
type SceneFiles = Parameters<OnChange>[2];
type SceneFile = SceneFiles[string];

type Scene = {
  elements: readonly SceneElement[];
  files: SceneFiles;
  viewBackgroundColor: string;
};

type SignatureScene = {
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

function signature(scene: SignatureScene): string {
  let acc = `${scene.viewBackgroundColor}|${Object.keys(scene.files).length}|${scene.elements.length}`;
  for (const element of scene.elements) {
    acc += `|${element.versionNonce}`;
  }
  return acc;
}

function imageFileId(element: SceneElement): string | null {
  if (element.type !== "image") {
    return null;
  }
  return (element as { fileId?: string }).fileId ?? null;
}

function imageIdFromUrl(dataURL: string): string | null {
  if (!dataURL.startsWith("http")) {
    return null;
  }
  try {
    const parts = new URL(dataURL).pathname.split("/").filter(Boolean);
    return parts.at(-1) ?? null;
  } catch {
    return null;
  }
}

function payload(
  scene: Scene,
  fileUrls: Map<string, string>,
  fileMimes: Map<string, string>,
): Record<string, unknown> {
  const referenced = new Set<string>();
  for (const element of scene.elements) {
    if (element.isDeleted) {
      continue;
    }
    const fileId = imageFileId(element);
    if (fileId) {
      referenced.add(fileId);
    }
  }

  const files: Record<string, unknown> = {};
  for (const [id, file] of Object.entries(scene.files)) {
    if (!referenced.has(id)) {
      continue;
    }
    const url = fileUrls.get(id);
    files[id] = url
      ? { ...file, dataURL: url, mimeType: fileMimes.get(id) ?? file.mimeType }
      : file;
  }

  return {
    type: "excalidraw",
    version: 2,
    source: "excalibooks",
    elements: scene.elements,
    appState: { viewBackgroundColor: scene.viewBackgroundColor },
    files,
  };
}

export function NotebookCanvas({
  notebookID,
  pageNumber,
  content,
}: NotebookCanvasProps) {
  const save = useUpdateNotebookPage(notebookID, pageNumber);
  const initialData = useMemo(() => toInitialData(content), [content]);

  const initialSignature = useMemo(
    () =>
      signature({
        elements:
          (initialData.elements as
            | readonly { versionNonce: number }[]
            | undefined) ?? [],
        files: (initialData.files as Record<string, unknown> | undefined) ?? {},
        viewBackgroundColor:
          (initialData.appState as { viewBackgroundColor?: string } | undefined)
            ?.viewBackgroundColor ?? "#ffffff",
      }),
    [initialData],
  );

  const latestRef = useRef<Scene | null>(null);
  const savedSigRef = useRef<string | null>(initialSignature);
  const queuedSigRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const inFlightRef = useRef(false);
  const uploadingRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const knownFilesRef = useRef(new Set<string>());
  const fileUrlsRef = useRef(new Map<string, string>());
  const fileMimesRef = useRef(new Map<string, string>());
  const failedFilesRef = useRef(new Set<string>());
  const fileImageIdsRef = useRef(new Map<string, string>());
  const tombstonedRef = useRef(new Set<string>());
  const filesInitializedRef = useRef(false);
  const [status, setStatus] = useState<SaveStatus>("saved");

  const reconcileImageTombstones = useCallback(
    async (scene: Scene) => {
      const referenced = new Set<string>();
      for (const element of scene.elements) {
        if (element.isDeleted) {
          continue;
        }
        const fileId = imageFileId(element);
        if (!fileId) {
          continue;
        }
        const imageId = fileImageIdsRef.current.get(fileId);
        if (imageId) {
          referenced.add(imageId);
        }
      }

      for (const imageId of Array.from(tombstonedRef.current)) {
        if (!referenced.has(imageId)) {
          continue;
        }
        try {
          await setNotebookImageDeleted(notebookID, pageNumber, imageId, false);
          tombstonedRef.current.delete(imageId);
        } catch (error) {
          console.error("image restore failed", error);
        }
      }

      for (const imageId of fileImageIdsRef.current.values()) {
        if (referenced.has(imageId) || tombstonedRef.current.has(imageId)) {
          continue;
        }
        try {
          await setNotebookImageDeleted(notebookID, pageNumber, imageId, true);
          tombstonedRef.current.add(imageId);
        } catch (error) {
          console.error("image tombstone failed", error);
        }
      }
    },
    [notebookID, pageNumber],
  );

  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (inFlightRef.current || !dirtyRef.current || uploadingRef.current > 0) {
      return;
    }

    const scene = latestRef.current;
    if (!scene) {
      return;
    }

    const sig = signature(scene);
    dirtyRef.current = false;
    inFlightRef.current = true;
    setStatus("saving");

    let failed = false;
    save.mutate(payload(scene, fileUrlsRef.current, fileMimesRef.current), {
      onSuccess: () => {
        savedSigRef.current = sig;
        void reconcileImageTombstones(scene);
      },
      onError: () => {
        failed = true;
        dirtyRef.current = true;
        setStatus("error");
      },
      onSettled: () => {
        inFlightRef.current = false;
        if (failed) {
          return;
        }
        if (dirtyRef.current) {
          flush();
          return;
        }
        setStatus("saved");
      },
    });
  }, [reconcileImageTombstones, save.mutate]);

  const flushRef = useRef(flush);
  flushRef.current = flush;

  const commitIfChanged = useCallback(() => {
    const scene = latestRef.current;
    if (!scene) {
      return;
    }

    const sig = signature(scene);
    if (savedSigRef.current === null) {
      savedSigRef.current = sig;
      return;
    }
    if (sig === savedSigRef.current || sig === queuedSigRef.current) {
      return;
    }

    queuedSigRef.current = sig;
    dirtyRef.current = true;
    setStatus("dirty");
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(flush, APP_DEFAULTS.notebook.saveDebounceMs);
  }, [flush]);

  const removeFailedImages = useCallback(() => {
    const api = apiRef.current;
    const scene = latestRef.current;
    if (!api || !scene) {
      return;
    }
    const failed = failedFilesRef.current;
    if (failed.size === 0) {
      return;
    }

    const elements = scene.elements.filter((element) => {
      const fileId = imageFileId(element);
      return !fileId || !failed.has(fileId);
    });
    api.updateScene({ elements: [...elements] });
  }, []);

  const uploadFiles = useCallback(
    async (files: SceneFile[]) => {
      uploadingRef.current += 1;
      try {
        for (
          let index = 0;
          index < files.length;
          index += APP_DEFAULTS.uploads.maxConcurrent
        ) {
          const batch = files.slice(
            index,
            index + APP_DEFAULTS.uploads.maxConcurrent,
          );
          await Promise.allSettled(
            batch.map(async (file) => {
              try {
                const response = await fetch(file.dataURL);
                const blob = await response.blob();
                const uploaded = await uploadNotebookImage(
                  notebookID,
                  pageNumber,
                  blob,
                  file.id,
                );
                fileUrlsRef.current.set(file.id, uploaded.url);
                fileMimesRef.current.set(file.id, uploaded.content_type);
                fileImageIdsRef.current.set(file.id, uploaded.image_id);
              } catch (error) {
                console.error("image upload failed", error);
                failedFilesRef.current.add(file.id);
                removeFailedImages();
              }
            }),
          );
        }
      } finally {
        uploadingRef.current -= 1;
        if (uploadingRef.current === 0) {
          dirtyRef.current = true;
          setStatus("dirty");
          flushRef.current();
        }
      }
    },
    [notebookID, pageNumber, removeFailedImages],
  );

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
    if (filesInitializedRef.current) {
      return;
    }
    filesInitializedRef.current = true;
    const files =
      (initialData.files as
        | Record<string, { id: string; dataURL: string }>
        | undefined) ?? {};
    for (const file of Object.values(files)) {
      knownFilesRef.current.add(file.id);
      if (file.dataURL.startsWith("http")) {
        fileUrlsRef.current.set(file.id, file.dataURL);
      }
      const imageId = imageIdFromUrl(file.dataURL);
      if (imageId) {
        fileImageIdsRef.current.set(file.id, imageId);
      }
    }
  }, [initialData.files]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushNow();
      }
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
        excalidrawAPI={(api) => {
          apiRef.current = api;
        }}
        onChange={(elements, appState, files) => {
          latestRef.current = {
            elements,
            files,
            viewBackgroundColor: appState.viewBackgroundColor,
          };

          if (!filesInitializedRef.current) {
            filesInitializedRef.current = true;
            for (const file of Object.values(files)) {
              knownFilesRef.current.add(file.id);
              if (file.dataURL.startsWith("http")) {
                fileUrlsRef.current.set(file.id, file.dataURL);
              }
              const imageId = imageIdFromUrl(file.dataURL);
              if (imageId) {
                fileImageIdsRef.current.set(file.id, imageId);
              }
            }
          } else {
            const newFiles = Object.values(files).filter(
              (file) => !knownFilesRef.current.has(file.id),
            );
            if (newFiles.length > 0) {
              for (const file of newFiles) {
                knownFilesRef.current.add(file.id);
              }
              void uploadFiles(newFiles);
            }
          }

          commitIfChanged();
        }}
      />
      <span className="pointer-events-none absolute right-3 bottom-3 rounded-md border bg-background/90 px-2 py-1 text-xs text-muted-foreground">
        {statusLabel}
      </span>
    </div>
  );
}
