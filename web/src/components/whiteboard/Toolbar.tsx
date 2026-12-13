"use client";

import {
  ArrowRight,
  Circle,
  Diamond,
  Eraser,
  Hand,
  Image as ImageIcon,
  Maximize2,
  Minus,
  MousePointer2,
  Pencil,
  Redo2,
  Square,
  Type,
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
  { tool: "select", label: "Select", icon: MousePointer2 },
  { tool: "hand", label: "Pan", icon: Hand },
  { tool: "rectangle", label: "Rectangle", icon: Square },
  { tool: "diamond", label: "Diamond", icon: Diamond },
  { tool: "ellipse", label: "Ellipse", icon: Circle },
  { tool: "arrow", label: "Arrow", icon: ArrowRight },
  { tool: "line", label: "Line", icon: Minus },
  { tool: "freedraw", label: "Draw", icon: Pencil },
  { tool: "text", label: "Text", icon: Type },
  { tool: "eraser", label: "Eraser", icon: Eraser },
];

interface ToolbarProps {
  tool: Tool;
  onToolChange: (tool: Tool) => void;
  onUndo: () => void;
  onRedo: () => void;
  onImage: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}

export function Toolbar({
  tool,
  onToolChange,
  onUndo,
  onRedo,
  onImage,
  onZoomIn,
  onZoomOut,
  onFit,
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
            variant={active ? "secondary" : "ghost"}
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
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Fit page"
        title="Fit page"
        onClick={onFit}
      >
        <Maximize2 />
      </Button>
    </div>
  );
}
