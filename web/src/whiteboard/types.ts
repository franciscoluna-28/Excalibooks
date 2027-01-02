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
  autoResize?: boolean;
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
  contentText: string;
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
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  fontSize: number;
  lineHeight: number;
  wrapWidth: number;
  autoResize: boolean;
  color: string;
  fontFamily: HandFont;
  zoom: number;
  cameraX: number;
  cameraY: number;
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
  onTextEditRequest: (request: TextEditRequest | null) => void;
  onToolChange: (tool: Tool) => void;
  onZoomChange?: (percent: number) => void;
  onRequestActivate?: () => void;
  onTransferRequest?: (request: ElementTransferRequest) => boolean;
  onTransferHover?: (direction: TransferDirection | null) => void;
  onContextMenuRequest?: (request: ContextMenuRequest) => void;
}

export interface AssetRecord {
  notebookId: string;
  id: string;
  blob: Blob;
  mimeType: string;
  createdAt: string;
}
