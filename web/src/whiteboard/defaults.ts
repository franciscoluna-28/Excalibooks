import type {
  ElementBase,
  ElementType,
  NotebookMeta,
  PageDoc,
  PageSize,
  Tool,
} from "./types";

const INITIAL_ELEMENT_DIMENSION = 1;
const DEFAULT_ELEMENT_OPACITY = 1;

type AppDefaultsShape = {
  defaultTool: Tool;
  page: {
    count: number;
    size: Readonly<PageSize>;
    background: string;
    nameMaxLength: number;
  };
  element: {
    ink: string;
    strokeWidth: number;
    roughness: number;
    minSize: number;
    maxSeed: number;
    font: {
      family: string;
      size: number;
      lineHeight: number;
    };
    strokeDash: {
      dashed: readonly number[];
      dotted: readonly number[];
    };
  };
  canvas: {
    maxZoom: number;
    fitPadding: number;
  };
  transformer: {
    accentColor: string;
    handleSize: number;
    handleHitSize: number;
    handleStrokeWidth: number;
    handleCornerRadius: number;
    borderStrokeWidth: number;
    borderDash: readonly number[];
    padding: number;
    rotationGap: number;
  };
  persistence: {
    saveDebounceMs: number;
    localNotebookId: string;
  };
  notebook: {
    saveDebounceMs: number;
  };
  uploads: {
    maxConcurrent: number;
  };
  history: {
    maxSnapshots: number;
  };
};

export const APP_DEFAULTS = {
  defaultTool: "freedraw",
  page: {
    count: 200,
    size: { width: 1200, height: 1800 },
    background: "#ffffff",
    nameMaxLength: 120,
  },
  element: {
    ink: "#1e1e1e",
    strokeWidth: 1.5,
    roughness: 1,
    minSize: 2,
    maxSeed: 2_147_483_647, // Max 32-bit signed integer
    font: {
      family: "Virgil",
      size: 20,
      lineHeight: 1.25,
    },
    strokeDash: {
      dashed: [10, 8],
      dotted: [2, 5],
    },
  },
  canvas: {
    maxZoom: 8,
    fitPadding: 24,
  },
  transformer: {
    accentColor: "oklch(0.5854 0.2041 277.1173)",
    handleSize: 4,
    handleHitSize: 12,
    handleStrokeWidth: 1,
    handleCornerRadius: 1,
    borderStrokeWidth: 1,
    borderDash: [8, 4],
    padding: 4,
    rotationGap: 16,
  },
  persistence: {
    saveDebounceMs: 500,
    localNotebookId: "local-notebook",
  },
  notebook: {
    saveDebounceMs: 900,
  },
  uploads: {
    maxConcurrent: 10,
  },
  history: {
    maxSnapshots: 80,
  },
} as const satisfies AppDefaultsShape;

export type AppDefaults = typeof APP_DEFAULTS;

const TOOL_VALUES: readonly Tool[] = [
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

export const TOOL_STORAGE_KEY = "excalibooks.tool";

export type ToolStorage = Pick<Storage, "getItem" | "setItem">;

export function isTool(value: unknown): value is Tool {
  return (
    typeof value === "string" &&
    (TOOL_VALUES as readonly string[]).includes(value)
  );
}

export function loadPersistedTool(
  storage: ToolStorage | null | undefined,
  fallback: Tool = APP_DEFAULTS.defaultTool,
): Tool {
  try {
    const raw = storage?.getItem(TOOL_STORAGE_KEY);
    if (raw != null && isTool(raw)) {
      return raw;
    }
  } catch {}
  return fallback;
}

export function savePersistedTool(
  storage: ToolStorage | null | undefined,
  tool: Tool,
): void {
  try {
    storage?.setItem(TOOL_STORAGE_KEY, tool);
  } catch {}
}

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
    id: APP_DEFAULTS.persistence.localNotebookId,
    title: "Untitled notebook",
    pageCount: APP_DEFAULTS.page.count,
    pageSize: { ...APP_DEFAULTS.page.size },
    spreadIndex: 0,
    activePageNumber: 1,
    pagesSeeded: true,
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
    size: { ...APP_DEFAULTS.page.size },
    background: APP_DEFAULTS.page.background,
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

export function normalizeNotebookTitle(title: string): string {
  return title.trim() || "Untitled notebook";
}

/** The 1-based `[left, right]` page numbers of a notebook's current spread. */
export function spreadPageNumbers(meta: NotebookMeta): [number, number] {
  return [meta.spreadIndex * 2 + 1, meta.spreadIndex * 2 + 2];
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
    width: INITIAL_ELEMENT_DIMENSION,
    height: INITIAL_ELEMENT_DIMENSION,
    angle: 0,
    strokeColor: APP_DEFAULTS.element.ink,
    backgroundColor: "transparent",
    fillStyle: "hachure",
    strokeWidth: APP_DEFAULTS.element.strokeWidth,
    strokeStyle: "solid",
    roughness: APP_DEFAULTS.element.roughness,
    opacity: DEFAULT_ELEMENT_OPACITY,
    seed: Math.floor(Math.random() * APP_DEFAULTS.element.maxSeed),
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
