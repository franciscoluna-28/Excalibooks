"use client";

import {
  BringToFront,
  Eraser,
  Hand,
  Image as ImageIcon,
  MousePointer2,
  Pencil,
  Redo2,
  SendToBack,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import type { Tool } from "@/whiteboard/types";

type ToolItem = {
  tool: Tool;
  label: string;
  icon: typeof MousePointer2;
};

const TOOLS: ToolItem[] = [
  { tool: "freedraw", label: "Pencil", icon: Pencil },
  { tool: "eraser", label: "Eraser", icon: Eraser },
  { tool: "hand", label: "Pan", icon: Hand },
  { tool: "select", label: "Select", icon: MousePointer2 },
];

interface ToolbarProps {
  tool: Tool;
  onToolChange: (tool: Tool) => void;
  onUndo: () => void;
  onRedo: () => void;
  onImage: () => void;
  onSendToBack: () => void;
  onBringToFront: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
}

export function Toolbar({
  tool,
  onToolChange,
  onUndo,
  onRedo,
  onImage,
  onSendToBack,
  onBringToFront,
  onZoomIn,
  onZoomOut,
}: ToolbarProps) {
  return (
    <div className="flex items-center gap-0.5 rounded-2xl border bg-background p-1.5 shadow-sm">
      {TOOLS.map((item) => {
        const Icon = item.icon;
        const active = tool === item.tool;
        return (
          <Button
            key={item.tool}
            type="button"
            size="icon-sm"
            variant={active ? "ghostActive" : "ghost"}
            aria-label={item.label}
            aria-pressed={active}
            title={item.label}
            onClick={() => onToolChange(item.tool)}
          >
            <Icon />
          </Button>
        );
      })}
      <Separator orientation="vertical" className="mx-1 h-6" />
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Insert image"
        title="Insert image"
        onClick={onImage}
      >
        <ImageIcon />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Send to back"
        title="Send to back"
        onClick={onSendToBack}
      >
        <SendToBack />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Bring to front"
        title="Bring to front"
        onClick={onBringToFront}
      >
        <BringToFront />
      </Button>
      <Separator orientation="vertical" className="mx-1 h-6" />
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Undo"
        title="Undo"
        onClick={onUndo}
      >
        <Undo2 />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Redo"
        title="Redo"
        onClick={onRedo}
      >
        <Redo2 />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Zoom out"
        title="Zoom out"
        onClick={onZoomOut}
      >
        <ZoomOut />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Zoom in"
        title="Zoom in"
        onClick={onZoomIn}
      >
        <ZoomIn />
      </Button>
    </div>
  );
}
