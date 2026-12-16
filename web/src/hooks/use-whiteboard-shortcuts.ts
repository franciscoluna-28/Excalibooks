import { useEffect, useRef } from "react";

import { isMac } from "@/lib/keys";
import { copyElements, readClipboard } from "@/whiteboard/clipboard";
import type { WhiteboardEngine } from "@/whiteboard/engine";

interface UseWhiteboardShortcutsOptions {
  withEngine: (action: (engine: WhiteboardEngine) => void) => void;
  onUndo: () => void;
  onRedo: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.isContentEditable
  );
}

/**
 * Excalidraw's keyboard shortcuts for the actions this app supports:
 * clipboard, delete, select all, undo/redo, z-order edges and zoom.
 */
export function useWhiteboardShortcuts({
  withEngine,
  onUndo,
  onRedo,
}: UseWhiteboardShortcutsOptions) {
  const handlersRef = useRef({ withEngine, onUndo, onRedo });
  handlersRef.current = { withEngine, onUndo, onRedo };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }
      const {
        withEngine: run,
        onUndo: undo,
        onRedo: redo,
      } = handlersRef.current;
      const mod = event.metaKey || event.ctrlKey;

      if (!mod && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        run((engine) => engine.deleteSelection());
        return;
      }

      if (!mod) {
        return;
      }

      const key = event.key.toLowerCase();

      // Z-order edges:⌘⌥] / ⌘⌥[ on mac, Ctrl+Shift+] / Ctrl+Shift+[ elsewhere.
      if (event.code === "BracketRight" || event.code === "BracketLeft") {
        const wanted = isMac ? event.altKey : event.shiftKey;
        if (wanted) {
          event.preventDefault();
          run((engine) =>
            event.code === "BracketRight"
              ? engine.bringSelectionToFront()
              : engine.sendSelectionToBack(),
          );
          return;
        }
      }

      if (event.shiftKey && key === "z") {
        event.preventDefault();
        redo();
        return;
      }

      if (key === "z" && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        undo();
        return;
      }

      if (!isMac && key === "y" && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        redo();
        return;
      }

      if (!event.altKey && (key === "+" || key === "=")) {
        event.preventDefault();
        run((engine) => engine.zoomIn());
        return;
      }

      if (!event.altKey && (key === "-" || key === "_")) {
        event.preventDefault();
        run((engine) => engine.zoomOut());
        return;
      }

      if (event.shiftKey || event.altKey) {
        return;
      }

      switch (key) {
        case "c": {
          event.preventDefault();
          run((engine) => copyElements(engine.copySelection()));
          break;
        }
        case "x": {
          event.preventDefault();
          run((engine) => copyElements(engine.cutSelection()));
          break;
        }
        case "v": {
          const elements = readClipboard();
          if (elements) {
            event.preventDefault();
            run((engine) => engine.pasteElements(elements));
          }
          break;
        }
        case "a": {
          event.preventDefault();
          run((engine) => engine.selectAll());
          break;
        }
        case "0": {
          event.preventDefault();
          run((engine) => engine.fitPage());
          break;
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
