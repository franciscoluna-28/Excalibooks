import type {
  ElementBase,
  ElementType,
  NotebookMeta,
  PageDoc,
  PageSize,
  Tool,
} from "./types";

export const DEFAULT_TOOL: Tool = "freedraw";
export const PAGE_COUNT = 200;
export const PAGE_SIZE: PageSize = { width: 1200, height: 1800 };
export const DEFAULT_BACKGROUND = "#ffffff";
export const DEFAULT_INK = "#1e1e1e";
export const ACCENT_COLOR = "#6965db";
export const TRANSFORMER_HANDLE_SIZE = 4;
export const TRANSFORMER_HANDLE_HIT_SIZE = 12;
export const TRANSFORMER_HANDLE_STROKE_WIDTH = 1;
export const TRANSFORMER_HANDLE_CORNER_RADIUS = 1;
export const TRANSFORMER_BORDER_STROKE_WIDTH = 1;
export const TRANSFORMER_BORDER_DASH = [8, 4];
export const TRANSFORMER_PADDING = 4;
export const TRANSFORMER_ROTATION_GAP = 16;
export const HAND_FONT_FAMILY = "Virgil";
export const DEFAULT_FONT_SIZE = 20;
export const DEFAULT_LINE_HEIGHT = 1.25;
export const DEFAULT_STROKE_WIDTH = 1.5;
export const DEFAULT_ROUGHNESS = 1;
export const MIN_ELEMENT_SIZE = 2;
export const PAGE_NAME_MAX_LENGTH = 120;
export const MAX_ZOOM = 8;
export const FIT_PADDING = 24;
export const SAVE_DEBOUNCE_MS = 500;
export const LOCAL_NOTEBOOK_ID = "local-notebook";

export function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Math.random().toString(36).slice(2)}-${Date.now()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function createNotebookMeta(
  overrides: Partial<NotebookMeta> = {},
): NotebookMeta {
  const now = nowIso();
  return {
    schema: "excalibooks.notebook",
    version: 1,
    id: LOCAL_NOTEBOOK_ID,
    title: "Untitled notebook",
    pageCount: PAGE_COUNT,
    pageSize: PAGE_SIZE,
    spreadIndex: 0,
    activePageNumber: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function createPageDoc(
  notebookId: string,
  pageNumber: number,
  overrides: Partial<PageDoc> = {},
): PageDoc {
  return {
    schema: "excalibooks.page",
    version: 1,
    notebookId,
    pageNumber,
    size: PAGE_SIZE,
    background: DEFAULT_BACKGROUND,
    elements: [],
    updatedAt: nowIso(),
    ...overrides,
  };
}

export function normalizePageName(
  name: string | null | undefined,
): string | undefined {
  const trimmed = name?.trim();
  return trimmed ? trimmed : undefined;
}

export function getPageLabel(
  page: Pick<PageDoc, "pageNumber" | "name">,
): string {
  return normalizePageName(page.name) ?? `Page ${page.pageNumber}`;
}

export function createElementBase(
  type: ElementType,
  overrides: Partial<ElementBase> = {},
): ElementBase {
  const now = nowIso();
  return {
    id: makeId(),
    type,
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    angle: 0,
    strokeColor: DEFAULT_INK,
    backgroundColor: "transparent",
    fillStyle: "hachure",
    strokeWidth: DEFAULT_STROKE_WIDTH,
    strokeStyle: "solid",
    roughness: DEFAULT_ROUGHNESS,
    opacity: 1,
    seed: Math.floor(Math.random() * 2_147_483_647),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function toolToElementType(tool: string): ElementType | null {
  switch (tool) {
    case "rectangle":
    case "diamond":
    case "ellipse":
    case "line":
    case "arrow":
    case "freedraw":
    case "text":
      return tool;
    default:
      return null;
  }
}
