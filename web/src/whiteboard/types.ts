export type ElementType =
  | "rectangle"
  | "diamond"
  | "ellipse"
  | "line"
  | "arrow"
  | "freedraw"
  | "text"
  | "image";

export type Tool =
  | "select"
  | "hand"
  | "rectangle"
  | "diamond"
  | "ellipse"
  | "line"
  | "arrow"
  | "freedraw"
  | "text"
  | "image"
  | "eraser";

export type FillStyle = "solid" | "hachure" | "cross-hatch";
export type StrokeStyle = "solid" | "dashed" | "dotted";
export type Arrowhead = "arrow" | "bar" | "dot";
export type HandFont = "virgil" | "sans" | "mono";

export type CommitReason =
  | "create"
  | "move"
  | "resize"
  | "delete"
  | "text"
  | "image"
  | "erase"
  | "zorder"
  | "history";

export interface Point {
  x: number;
  y: number;
}

export interface PageSize {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ElementBase {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: FillStyle;
  strokeWidth: number;
  strokeStyle: StrokeStyle;
  roughness: number;
  opacity: number;
  seed: number;
  createdAt: string;
  updatedAt: string;
}

export interface ShapeElement extends ElementBase {
  type: "rectangle" | "diamond" | "ellipse";
  radius: number;
}

export interface LinearElement extends ElementBase {
  type: "line" | "arrow";
  points: Point[];
  startArrowhead: Arrowhead | null;
  endArrowhead: Arrowhead | null;
}

export interface FreedrawPoint extends Point {
  pressure: number;
}

export interface FreedrawElement extends ElementBase {
  type: "freedraw";
  points: FreedrawPoint[];
  simulatePressure: boolean;
}

export interface TextElement extends ElementBase {
  type: "text";
  text: string;
  fontFamily: HandFont;
  fontSize: number;
  lineHeight: number;
}

export interface ImageElement extends ElementBase {
  type: "image";
  assetId: string;
  naturalWidth: number;
  naturalHeight: number;
}

export type SceneElement =
  | ShapeElement
  | LinearElement
  | FreedrawElement
  | TextElement
  | ImageElement;

export interface NotebookMeta {
  schema: "excalibooks.notebook";
  version: 1;
  id: string;
  title: string;
  pageCount: number;
  pageSize: PageSize;
  spreadIndex: number;
  activePageNumber: number;
  pagesSeeded?: true;
  createdAt: string;
  updatedAt: string;
}

export interface PageDoc {
  schema: "excalibooks.page";
  version: 1;
  notebookId: string;
  pageNumber: number;
  name?: string;
  favorite?: boolean;
  size: PageSize;
  background: string;
  elements: SceneElement[];
  updatedAt: string;
}

export interface PageSummary {
  pageNumber: number;
  name?: string;
  favorite: boolean;
  hasContent: boolean;
  updatedAt: string;
}

export interface PageSnapshot {
  schema: "excalibooks.snapshot";
  version: 1;
  notebookId: string;
  pageNumber: number;
  svg: string;
  sourceUpdatedAt: string;
  createdAt: string;
}

export interface TextEditRequest {
  elementId: string;
  value: string;
  rect: Rect;
  fontSize: number;
  lineHeight: number;
  color: string;
  fontFamily: HandFont;
}

export type TransferDirection = "left" | "right";

export interface ElementTransferRequest {
  elements: SceneElement[];
  direction: TransferDirection;
}

export interface ContextMenuRequest {
  screenX: number;
  screenY: number;
  pagePoint: Point;
  hasElement: boolean;
}

export interface EngineCallbacks {
  onCommit: (elements: SceneElement[], reason: CommitReason) => void;
  onSelectionChange: (ids: string[]) => void;
  onTextEditRequest: (request: TextEditRequest | null) => void;
  onToolChange: (tool: Tool) => void;
  onZoomChange?: (percent: number) => void;
  onRequestActivate?: () => void;
  onTransferRequest?: (request: ElementTransferRequest) => boolean;
  onTransferHover?: (direction: TransferDirection | null) => void;
  onContextMenuRequest?: (request: ContextMenuRequest) => void;
}

export interface AssetRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  createdAt: string;
}

export interface WhiteboardStorage {
  listNotebooks: () => Promise<NotebookMeta[]>;
  createNotebook: (meta: NotebookMeta) => Promise<void>;
  loadNotebook: (notebookId: string) => Promise<NotebookMeta | null>;
  saveNotebook: (meta: NotebookMeta) => Promise<void>;
  loadPage: (notebookId: string, pageNumber: number) => Promise<PageDoc | null>;
  savePage: (page: PageDoc) => Promise<void>;
  putAsset: (id: string, blob: Blob) => Promise<void>;
  getAsset: (id: string) => Promise<Blob | null>;
  seedMissingPages: (notebookId: string, pageCount: number) => Promise<number>;
  getPageSummaries: (notebookId: string) => Promise<PageSummary[]>;
  savePageSnapshot: (snapshot: PageSnapshot) => Promise<void>;
  getPageSnapshot: (
    notebookId: string,
    pageNumber: number,
  ) => Promise<PageSnapshot | null>;
}
