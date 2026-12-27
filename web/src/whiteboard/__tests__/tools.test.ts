import { describe, expect, it } from "vitest";

import { TOOL_META } from "@/whiteboard/engine/tools";
import type { Tool } from "@/whiteboard/types";

const ALL_TOOLS: Tool[] = [
  "select",
  "hand",
  "rectangle",
  "diamond",
  "ellipse",
  "line",
  "arrow",
  "freedraw",
  "text",
  "image",
  "eraser",
];

describe("TOOL_META", () => {
  it("covers every tool", () => {
    for (const tool of ALL_TOOLS) {
      expect(TOOL_META[tool]).toBeDefined();
    }
  });

  it("assigns the documented cursors", () => {
    expect(TOOL_META.select.cursor).toBe("default");
    expect(TOOL_META.hand.cursor).toBe("grab");
    expect(TOOL_META.eraser.cursor).toBe("cell");
    expect(TOOL_META.text.cursor).toBe("text");
    for (const tool of [
      "rectangle",
      "diamond",
      "ellipse",
      "line",
      "arrow",
      "freedraw",
    ] as const) {
      expect(TOOL_META[tool].cursor).toBe("crosshair");
    }
  });

  it("makes only select and eraser hit-testable, and only select draggable", () => {
    for (const tool of ALL_TOOLS) {
      const meta = TOOL_META[tool];
      expect(meta.nodeListening).toBe(tool === "select" || tool === "eraser");
      expect(meta.nodeDraggable).toBe(tool === "select");
    }
  });

  it("starts draw sessions only for drawing tools", () => {
    for (const tool of ALL_TOOLS) {
      const draws = [
        "rectangle",
        "diamond",
        "ellipse",
        "line",
        "arrow",
        "freedraw",
      ];
      expect(TOOL_META[tool].draws).toBe(draws.includes(tool));
    }
  });

  it("returns to select after shapes and lines, but keeps freedraw active", () => {
    expect(TOOL_META.rectangle.returnsToSelect).toBe(true);
    expect(TOOL_META.diamond.returnsToSelect).toBe(true);
    expect(TOOL_META.ellipse.returnsToSelect).toBe(true);
    expect(TOOL_META.line.returnsToSelect).toBe(true);
    expect(TOOL_META.arrow.returnsToSelect).toBe(true);
    expect(TOOL_META.freedraw.returnsToSelect).toBe(false);
    expect(TOOL_META.select.returnsToSelect).toBe(false);
    expect(TOOL_META.text.returnsToSelect).toBe(false);
  });
});
