import { useEffect, useRef, useState } from "react";
import { loadAssetUrl } from "@/whiteboard/assets";
import { WhiteboardEngine } from "@/whiteboard/engine";
import type {
  ContextMenuRequest,
  ElementTransferRequest,
  PageDoc,
  SceneElement,
  TextEditRequest,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";

interface UsePageEngineOptions {
  page: PageDoc;
  active: boolean;
  tool: Tool;
  revision: number;
  onActivate: (pageNumber: number) => void;
  onCommit: (pageNumber: number, elements: SceneElement[]) => void;
  onToolChange: (tool: Tool) => void;
  onReady: (page: PageDoc, engine: WhiteboardEngine) => () => void;
  onTransferRequest?: (
    pageNumber: number,
    request: ElementTransferRequest,
  ) => boolean;
  onTransferHover?: (
    pageNumber: number,
    direction: TransferDirection | null,
  ) => void;
  onContextMenuRequest?: (
    pageNumber: number,
    request: ContextMenuRequest,
  ) => void;
}

export function usePageEngine({
  page,
  active,
  tool,
  revision,
  onActivate,
  onCommit,
  onToolChange,
  onReady,
  onTransferRequest,
  onTransferHover,
  onContextMenuRequest,
}: UsePageEngineOptions) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const engineRef = useRef<WhiteboardEngine | null>(null);
  const onCommitRef = useRef(onCommit);
  const onToolChangeRef = useRef(onToolChange);
  const onReadyRef = useRef(onReady);
  const onActivateRef = useRef(onActivate);
  const onTransferRequestRef = useRef(onTransferRequest);
  const onTransferHoverRef = useRef(onTransferHover);
  const onContextMenuRequestRef = useRef(onContextMenuRequest);
  const pageRef = useRef(page);
  const initialActiveRef = useRef(active);
  const initialToolRef = useRef(tool);
  const syncedRevisionRef = useRef<number | null>(null);
  const [engine, setEngine] = useState<WhiteboardEngine | null>(null);
  const [textEdit, setTextEdit] = useState<TextEditRequest | null>(null);
  const [zoomPercent, setZoomPercent] = useState<number | null>(null);
  const textEditId = textEdit?.elementId ?? null;

  onCommitRef.current = onCommit;
  onToolChangeRef.current = onToolChange;
  onReadyRef.current = onReady;
  onActivateRef.current = onActivate;
  onTransferRequestRef.current = onTransferRequest;
  onTransferHoverRef.current = onTransferHover;
  onContextMenuRequestRef.current = onContextMenuRequest;
  pageRef.current = page;

  useEffect(() => {
    let cancelled = false;
    let unregister: (() => void) | null = null;
    let localEngine: WhiteboardEngine | null = null;

    const start = async () => {
      try {
        await document.fonts.load('20px "Virgil"');
      } catch {
        // The browser can still fall back to a system font.
      }
      if (cancelled || !containerRef.current) {
        return;
      }
      const currentPage = pageRef.current;
      const pageNumber = currentPage.pageNumber;
      localEngine = new WhiteboardEngine({
        container: containerRef.current,
        page: currentPage,
        active: initialActiveRef.current,
        tool: initialToolRef.current,
        callbacks: {
          onCommit: (elements) => onCommitRef.current(pageNumber, elements),
          onTextEditRequest: (request) => setTextEdit(request),
          onToolChange: (nextTool) => onToolChangeRef.current(nextTool),
          onZoomChange: (percent) => setZoomPercent(percent),
          onRequestActivate: () => onActivateRef.current(pageNumber),
          onTransferRequest: (request) =>
            onTransferRequestRef.current?.(pageNumber, request) ?? false,
          onTransferHover: (direction) =>
            onTransferHoverRef.current?.(pageNumber, direction),
          onContextMenuRequest: (request) =>
            onContextMenuRequestRef.current?.(pageNumber, request),
        },
      });
      engineRef.current = localEngine;
      unregister = onReadyRef.current(currentPage, localEngine);
      setEngine(localEngine);
    };

    void start();

    return () => {
      cancelled = true;
      unregister?.();
      localEngine?.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engine?.setActive(active);
  }, [active, engine]);

  useEffect(() => {
    engine?.setTool(tool);
  }, [engine, tool]);

  useEffect(() => {
    if (!engine) {
      return;
    }
    if (syncedRevisionRef.current === null) {
      syncedRevisionRef.current = revision;
      return;
    }
    if (syncedRevisionRef.current === revision) {
      return;
    }
    syncedRevisionRef.current = revision;
    engine.replaceElements(pageRef.current.elements);
  }, [engine, revision]);

  useEffect(() => {
    if (!textEditId) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(
          textarea.value.length,
          textarea.value.length,
        );
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [textEditId]);

  useEffect(() => {
    if (!engine) {
      return;
    }
    let cancelled = false;
    const assetIds = new Set(
      page.elements
        .filter((element) => element.type === "image")
        .map((element) => element.assetId),
    );
    for (const assetId of assetIds) {
      void loadAssetUrl(page.notebookId, assetId).then((url) => {
        if (!cancelled && url) {
          engine.registerImageAsset(assetId, url);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [engine, page.elements, page.notebookId]);

  const commitTextEdit = () => {
    if (!textEdit || !engineRef.current) {
      return;
    }
    const current = textEdit;
    setTextEdit(null);
    engineRef.current.commitText(current.elementId, current.value);
  };

  return {
    containerRef,
    textareaRef,
    textEdit,
    setTextEdit,
    zoomPercent,
    commitTextEdit,
    engine,
  };
}
