import { useEffect, useRef } from "react";

import { isMac } from "@/lib/keys";
import { copyElements, readClipboard } from "@/whiteboard/clipboard";
import type { WhiteboardEngine } from "@/whiteboard/engine";

interface UseWhiteboardShortcutsOptions {
  withEngine: (action: (engine: WhiteboardEngine) => void) => void;
  onUndo: () => void;
  onRedo: () => void;
  onInsertImage: (file: File) => void | Promise<void>;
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

function pastedImageFile(data: DataTransfer | null): File | null {
  if (!data) {
    return null;
  }
  for (const item of Array.from(data.items)) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const file = item.getAsFile();
      if (file) {
        return file;
      }
    }
  }
  for (const file of Array.from(data.files)) {
    if (file.type.startsWith("image/")) {
      return file;
    }
  }
  return null;
}

/**
 * Excalidraw's keyboard shortcuts for the actions this app supports:
 * clipboard, delete, select all, undo/redo, z-order edges and zoom.
 */
export function useWhiteboardShortcuts({
  withEngine,
  onUndo,
  onRedo,
  onInsertImage,
}: UseWhiteboardShortcutsOptions) {
  const handlersRef = useRef({ withEngine, onUndo, onRedo, onInsertImage });
  handlersRef.current = { withEngine, onUndo, onRedo, onInsertImage };

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) {
        return;
      }
      const { withEngine: run, onInsertImage: insertImage } =
        handlersRef.current;
      const image = pastedImageFile(event.clipboardData);
      if (image) {
        event.preventDefault();
        void insertImage(image);
        return;
      }
      const elements = readClipboard();
      if (elements) {
        event.preventDefault();
        run((engine) => engine.pasteElements(elements));
      }
    };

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
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}
