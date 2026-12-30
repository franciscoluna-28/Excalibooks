"use client";

import { useLayoutEffect, useState } from "react";

import { usePageEngine } from "@/hooks/use-page-engine";
import type { WhiteboardEngine } from "@/whiteboard/engine";
import type {
  ContextMenuRequest,
  ElementTransferRequest,
  HandFont,
  PageDoc,
  SceneElement,
  TextEditRequest,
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

const MIN_EDITOR_WIDTH = 80;

function layoutTextEditor(
  textarea: HTMLTextAreaElement,
  edit: TextEditRequest,
): void {
  const fontFamily = cssFontFamily(edit.fontFamily);
  const lineHeightPx = edit.fontSize * edit.lineHeight;
  const mirror = document.createElement("div");
  Object.assign(mirror.style, {
    position: "fixed",
    left: "-10000px",
    top: "0",
    display: "inline-block",
    margin: "0",
    padding: "0",
    border: "0",
    visibility: "hidden",
    boxSizing: "content-box",
    fontFamily,
    fontSize: `${edit.fontSize}px`,
    lineHeight: `${lineHeightPx}px`,
    whiteSpace: "pre",
    overflowWrap: "normal",
    wordBreak: "normal",
  });
  mirror.textContent = edit.value || " ";
  document.body.append(mirror);

  const naturalWidth = mirror.getBoundingClientRect().width;
  const wraps = !edit.autoResize || naturalWidth > edit.wrapWidth;
  const width = edit.autoResize
    ? wraps
      ? edit.wrapWidth
      : Math.min(edit.wrapWidth, Math.max(MIN_EDITOR_WIDTH, naturalWidth))
    : edit.wrapWidth;
  if (wraps) {
    mirror.style.whiteSpace = "pre-wrap";
    mirror.style.overflowWrap = "anywhere";
    mirror.style.wordBreak = "break-word";
  }
  mirror.style.width = `${width}px`;
  const measured = mirror.getBoundingClientRect().height;
  mirror.remove();
  const height = Math.max(lineHeightPx, measured) + 2;

  textarea.style.width = `${width}px`;
  textarea.style.height = `${height}px`;
  textarea.style.fontFamily = fontFamily;
  textarea.style.fontSize = `${edit.fontSize}px`;
  textarea.style.lineHeight = String(edit.lineHeight);
  textarea.style.whiteSpace = wraps ? "pre-wrap" : "pre";
  textarea.style.overflowWrap = wraps ? "anywhere" : "normal";
  textarea.style.wordBreak = wraps ? "break-word" : "normal";
  textarea.wrap = wraps ? "soft" : "off";

  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const cos = Math.cos(edit.angle);
  const sin = Math.sin(edit.angle);
  const centerX = edit.x + halfWidth;
  const centerY = edit.y + halfHeight;
  const anchorX = centerX - halfWidth * cos + halfHeight * sin;
  const anchorY = centerY - halfWidth * sin - halfHeight * cos;
  const screenX = edit.cameraX + anchorX * edit.zoom;
  const screenY = edit.cameraY + anchorY * edit.zoom;
  textarea.style.transformOrigin = "0 0";
  textarea.style.transform = `translate(${screenX}px, ${screenY}px) rotate(${(edit.angle * 180) / Math.PI}deg) scale(${edit.zoom})`;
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

  useLayoutEffect(() => {
    if (!textEdit || !textareaRef.current) {
      return;
    }
    layoutTextEditor(textareaRef.current, textEdit);
  }, [textEdit, textareaRef.current]);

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
          wrap="soft"
          spellCheck={false}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: textEdit.width,
            height: textEdit.height,
            zIndex: 20,
            margin: 0,
            padding: 0,
            border: 0,
            outline: "none",
            resize: "none",
            overflow: "hidden",
            background: "transparent",
            color: textEdit.color,
            caretColor: "var(--color-wb-accent)",
            fontFamily: cssFontFamily(textEdit.fontFamily),
            fontSize: textEdit.fontSize,
            lineHeight: textEdit.lineHeight,
            whiteSpace: "pre",
            boxSizing: "content-box",
            transformOrigin: "0 0",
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
