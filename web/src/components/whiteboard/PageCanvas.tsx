"use client";

import { useState } from "react";

import { usePageEngine } from "@/hooks/use-page-engine";
import type { WhiteboardEngine } from "@/whiteboard/engine";
import type {
  ContextMenuRequest,
  ElementTransferRequest,
  HandFont,
  PageDoc,
  SceneElement,
  Tool,
  TransferDirection,
} from "@/whiteboard/types";
import { PageContextMenu } from "./PageContextMenu";

interface PageCanvasProps {
  page: PageDoc;
  active: boolean;
  tool: Tool;
  revision: number;
  registerEditor: (
    notebookId: string,
    pageNumber: number,
    engine: WhiteboardEngine,
  ) => () => void;
  onActivate: (pageNumber: number) => void;
  onCommit: (pageNumber: number, elements: SceneElement[]) => void;
  onToolChange: (tool: Tool) => void;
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
  revision,
  registerEditor,
  onActivate,
  onCommit,
  onToolChange,
  onTransferRequest,
  onTransferHover,
}: PageCanvasProps) {
  const [menuRequest, setMenuRequest] = useState<ContextMenuRequest | null>(
    null,
  );
  const {
    containerRef,
    textareaRef,
    textEdit,
    setTextEdit,
    zoomPercent,
    commitTextEdit,
    engine,
  } = usePageEngine({
    page,
    active,
    tool,
    revision,
    onActivate,
    onCommit,
    onToolChange,
    onReady: (readyPage, engine) =>
      registerEditor(readyPage.notebookId, readyPage.pageNumber, engine),
    onTransferRequest,
    onTransferHover,
    onContextMenuRequest: (_pageNumber, request) => setMenuRequest(request),
  });

  return (
    <div className="relative h-full w-full overflow-hidden">
      <PageContextMenu engine={engine} request={menuRequest}>
        <div
          ref={containerRef}
          className="whiteboard-page absolute inset-0"
          style={{ touchAction: "none" }}
        />
      </PageContextMenu>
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
