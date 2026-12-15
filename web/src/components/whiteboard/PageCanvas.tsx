"use client";

import { useEffect, useRef, useState } from "react";

import { loadAssetUrl } from "@/whiteboard/assets";
import { WhiteboardEngine } from "@/whiteboard/engine";
import { whiteboardStorage } from "@/whiteboard/storage";
import type {
  CommitReason,
  ElementTransferRequest,
  HandFont,
  PageDoc,
  SceneElement,
  TextEditRequest,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";

interface PageCanvasProps {
  page: PageDoc;
  active: boolean;
  tool: Tool;
  onActivate: (pageNumber: number) => void;
  onCommit: (
    pageNumber: number,
    elements: SceneElement[],
    reason: CommitReason,
  ) => void;
  onToolChange: (tool: Tool) => void;
  onReady: (pageNumber: number, engine: WhiteboardEngine | null) => void;
  onTransferRequest?: (
    pageNumber: number,
    request: ElementTransferRequest,
  ) => boolean;
  onTransferHover?: (
    pageNumber: number,
    direction: TransferDirection | null,
  ) => void;
}

function cssFontFamily(font: HandFont): string {
  if (font === "sans") {
    return "Inter, system-ui, sans-serif";
  }
  if (font === "mono") {
    return "ui-monospace, SFMono-Regular, Menlo, monospace";
  }
  return '"Virgil", cursive';
}

export function PageCanvas({
  page,
  active,
  tool,
  onActivate,
  onCommit,
  onToolChange,
  onReady,
  onTransferRequest,
  onTransferHover,
}: PageCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const engineRef = useRef<WhiteboardEngine | null>(null);
  const onCommitRef = useRef(onCommit);
  const onToolChangeRef = useRef(onToolChange);
  const onReadyRef = useRef(onReady);
  const onActivateRef = useRef(onActivate);
  const onTransferRequestRef = useRef(onTransferRequest);
  const onTransferHoverRef = useRef(onTransferHover);
  const pageRef = useRef(page);
  const initialActiveRef = useRef(active);
  const initialToolRef = useRef(tool);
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
  pageRef.current = page;

  useEffect(() => {
    let cancelled = false;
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
          onCommit: (elements, reason) =>
            onCommitRef.current(pageNumber, elements, reason),
          onSelectionChange: () => {},
          onTextEditRequest: (request) => setTextEdit(request),
          onToolChange: (nextTool) => onToolChangeRef.current(nextTool),
          onZoomChange: (percent) => setZoomPercent(percent),
          onRequestActivate: () => onActivateRef.current(pageNumber),
          onTransferRequest: (request) =>
            onTransferRequestRef.current?.(pageNumber, request) ?? false,
          onTransferHover: (direction) =>
            onTransferHoverRef.current?.(pageNumber, direction),
        },
      });
      engineRef.current = localEngine;
      setEngine(localEngine);
      onReadyRef.current(pageNumber, localEngine);
    };

    void start();

    return () => {
      cancelled = true;
      onReadyRef.current(pageRef.current.pageNumber, null);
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
    if (!textEditId) {
      return;
    }
    const frame = requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (textarea) {
        textarea.focus();
        textarea.select();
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
      void loadAssetUrl(whiteboardStorage, assetId).then((url) => {
        if (!cancelled && url) {
          engine.registerImageAsset(assetId, url);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [engine, page.elements]);

  const commitTextEdit = () => {
    if (!textEdit || !engineRef.current) {
      return;
    }
    const current = textEdit;
    setTextEdit(null);
    engineRef.current.commitText(current.elementId, current.value);
  };

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div
        ref={containerRef}
        className="experiment-page absolute inset-0"
        style={{ touchAction: "none" }}
      />
      {textEdit ? (
        <textarea
          ref={textareaRef}
          value={textEdit.value}
          onChange={(event) =>
            setTextEdit({ ...textEdit, value: event.target.value })
          }
          onBlur={commitTextEdit}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.currentTarget.blur();
            }
          }}
          spellCheck={false}
          style={{
            position: "absolute",
            left: textEdit.rect.x,
            top: textEdit.rect.y,
            width: Math.max(80, textEdit.rect.width),
            height: Math.max(
              textEdit.fontSize * textEdit.lineHeight,
              textEdit.rect.height,
            ),
            zIndex: 20,
            margin: 0,
            padding: 0,
            border: "1px solid var(--color-wb-accent)",
            outline: "none",
            resize: "none",
            overflow: "hidden",
            background: "transparent",
            color: textEdit.color,
            fontFamily: cssFontFamily(textEdit.fontFamily),
            fontSize: textEdit.fontSize,
            lineHeight: textEdit.lineHeight,
            whiteSpace: "pre",
          }}
        />
      ) : null}
      {active && zoomPercent !== null ? (
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-md border bg-background/90 px-2 py-1 text-xs text-muted-foreground">
          {zoomPercent}%
        </div>
      ) : null}
    </div>
  );
}
