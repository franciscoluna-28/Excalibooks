"use client";

import { type ReactElement, useState } from "react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { ALT, isMac, MOD, SHIFT, shortcutHint } from "@/lib/keys";
import {
  copyElements,
  hasClipboard,
  readClipboard,
} from "@/whiteboard/clipboard";
import type { WhiteboardEngine } from "@/whiteboard/engine";
import type { ContextMenuRequest } from "@/whiteboard/types";

interface PageContextMenuProps {
  engine: WhiteboardEngine | null;
  request: ContextMenuRequest | null;
  children: ReactElement;
}

export function PageContextMenu({
  engine,
  request,
  children,
}: PageContextMenuProps) {
  // Read when the menu opens, not during render: React Compiler memoizes the
  // zero-arg hasClipboard() call forever, which would freeze Paste as disabled.
  const [clipboardReady, setClipboardReady] = useState(false);
  const handleOpenChange = (open: boolean) => {
    if (open) {
      setClipboardReady(hasClipboard());
    }
  };
  const hasElement = request?.hasElement ?? false;

  const run = (action: (engine: WhiteboardEngine) => void) => () => {
    if (engine) {
      action(engine);
    }
  };

  const paste = () => {
    const elements = readClipboard();
    if (engine && elements) {
      engine.pasteElements(elements, request?.pagePoint);
    }
  };

  return (
    <ContextMenu onOpenChange={handleOpenChange}>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent>
        {hasElement ? (
          <>
            <ContextMenuItem
              onClick={run((e) => copyElements(e.cutSelection()))}
            >
              Cut
              <ContextMenuShortcut>
                {shortcutHint(MOD, "X")}
              </ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              onClick={run((e) => copyElements(e.copySelection()))}
            >
              Copy
              <ContextMenuShortcut>
                {shortcutHint(MOD, "C")}
              </ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem disabled={!clipboardReady} onClick={paste}>
              Paste
              <ContextMenuShortcut>
                {shortcutHint(MOD, "V")}
              </ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={run((e) => e.bringSelectionToFront())}>
              Bring to front
              <ContextMenuShortcut>
                {shortcutHint(MOD, isMac ? ALT : SHIFT, "]")}
              </ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={run((e) => e.sendSelectionToBack())}>
              Send to back
              <ContextMenuShortcut>
                {shortcutHint(MOD, isMac ? ALT : SHIFT, "[")}
              </ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={run((e) => e.deleteSelection())}>
              Delete
              <ContextMenuShortcut>⌫</ContextMenuShortcut>
            </ContextMenuItem>
          </>
        ) : (
          <>
            <ContextMenuItem disabled={!clipboardReady} onClick={paste}>
              Paste
              <ContextMenuShortcut>
                {shortcutHint(MOD, "V")}
              </ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={run((e) => e.selectAll())}>
              Select all
              <ContextMenuShortcut>
                {shortcutHint(MOD, "A")}
              </ContextMenuShortcut>
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
