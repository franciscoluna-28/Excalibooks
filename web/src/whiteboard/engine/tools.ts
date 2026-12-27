import type { Tool } from "../types";

const DRAW_CURSOR = "crosshair";

export interface ToolMeta {
  cursor: string;
  /** Element nodes accept pointer input under this tool (select, eraser). */
  nodeListening: boolean;
  /** Element nodes can be dragged under this tool (select only). */
  nodeDraggable: boolean;
  /** Dragging on blank page starts a draw session. */
  draws: boolean;
  /** After a successful create, the engine switches back to select. */
  returnsToSelect: boolean;
}

/**
 * Single source of truth for per-tool behavior: cursor, element
 * interactivity, draw-on-drag and the return-to-select create policy.
 */
const DEFAULT_TOOL_META: ToolMeta = {
  cursor: "default",
  nodeListening: false,
  nodeDraggable: false,
  draws: false,
  returnsToSelect: false,
};

const SHAPE_DRAW_META: Partial<ToolMeta> = {
  cursor: DRAW_CURSOR,
  draws: true,
  returnsToSelect: true,
};

const tool = (overrides: Partial<ToolMeta>): ToolMeta => ({
  ...DEFAULT_TOOL_META,
  ...overrides,
});

export const TOOL_META: Record<Tool, ToolMeta> = {
  select: tool({ nodeListening: true, nodeDraggable: true }),
  hand: tool({ cursor: "grab" }),
  rectangle: tool(SHAPE_DRAW_META),
  diamond: tool(SHAPE_DRAW_META),
  ellipse: tool(SHAPE_DRAW_META),
  line: tool(SHAPE_DRAW_META),
  arrow: tool(SHAPE_DRAW_META),
  freedraw: tool({ cursor: DRAW_CURSOR, draws: true }),
  text: tool({ cursor: "text" }),
  image: tool({}),
  eraser: tool({ cursor: "cell", nodeListening: true }),
};
