import Konva from "konva";
import { getStroke } from "perfect-freehand";

import { preparePaste } from "./clipboard";
import { APP_DEFAULTS, createElementBase, nowIso } from "./defaults";
import { dedupeElementsById } from "./elements";
import {
  boundsFromPoints,
  clamp,
  clampElementToPage,
  clampPointToPage,
  degToRad,
  getElementAABB,
  hitElement,
  radToDeg,
  rectify,
  rectsIntersect,
} from "./geometry";
import { cloneElements } from "./history";
import {
  drawRoughDrawable,
  getLinearDrawables,
  getShapeDrawable,
  type RoughContext,
} from "./rough";
import type {
  EngineCallbacks,
  FreedrawElement,
  FreedrawPoint,
  HandFont,
  ImageElement,
  LinearElement,
  PageDoc,
  PageSize,
  Point,
  SceneElement,
  ShapeElement,
  TextEditRequest,
  TextElement,
  Tool,
  TransferDirection,
} from "./types";

const {
  canvas: canvasDefaults,
  element: elementDefaults,
  transformer: transformerDefaults,
  defaultTool,
} = APP_DEFAULTS;

const MIN_FIT_SCALE = 0.02;
const ZOOM_STEP = 1.2;
const WHEEL_ZOOM_SENSITIVITY = 0.0015;
const WHEEL_ZOOM_MIN_FACTOR = 0.5;
const WHEEL_ZOOM_MAX_FACTOR = 2;
const IMAGE_MAX_PAGE_FRACTION = 0.6;
const FREEDRAW_STROKE_WIDTH = 2.4;
const TEXT_STROKE_WIDTH = 0.5;
const DEFAULT_RECT_RADIUS = 12;
const MARQUEE_DASH = [4, 4];
const MARQUEE_FILL = "rgba(105, 101, 219, 0.08)";
const MARQUEE_DEAD_ZONE = 2;
const MIN_HIT_STROKE_WIDTH = 14;
const FREEDRAW_HIT_STROKE_WIDTH = 24;
const STROKE_SIZE_FACTOR = 4.25;
const FREEHAND_THINNING = 0.6;
const FREEHAND_SMOOTHING = 0.5;
const FREEHAND_STREAMLINE = 0.5;
const MIN_TRANSFORM_BOX_SIZE = 4;
const MIN_TEXT_SCALE = 0.01;
const MIN_FONT_SIZE = 6;
const MIN_TEXT_EDIT_WIDTH = 24;
const DEFAULT_PRESSURE = 0.5;
const THUMBNAIL_PIXEL_RATIO = 0.25;
const ROTATION_EPSILON = 1e-4;
const SCALE_SNAP_EPSILON = 1e-3;

type DrawKind = "shape" | "linear" | "free";

type DrawState = {
  kind: DrawKind;
  elementId: string;
  start: Point;
  last: Point;
  raw?: FreedrawPoint[];
};

type DragState = {
  nodeId: string;
  start: Map<string, Point>;
};

export interface WhiteboardEngineOptions {
  container: HTMLDivElement;
  page: PageDoc;
  callbacks: EngineCallbacks;
  active?: boolean;
  tool?: Tool;
}

const TRANSPARENT_PIXEL = (() => {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  return canvas;
})();

function fontFamily(font: HandFont): string {
  if (font === "sans") {
    return "Inter, system-ui, sans-serif";
  }
  if (font === "mono") {
    return "ui-monospace, SFMono-Regular, Menlo, monospace";
  }
  return elementDefaults.font.family;
}

export function pointerPressure(event: PointerEvent): {
  pressure: number;
  simulate: boolean;
} {
  const pointerType = event.pointerType;
  const pressure = event.pressure;
  if (pointerType === "pen" && pressure > 0) {
    return { pressure, simulate: false };
  }
  return { pressure: DEFAULT_PRESSURE, simulate: true };
}

function flatten(points: readonly Point[]): number[] {
  return points.flatMap((point) => [point.x, point.y]);
}

function distance(start: Point, end: Point): number {
  return Math.hypot(end.x - start.x, end.y - start.y);
}

function snapScale(scale: number): number {
  return Math.abs(scale - 1) < SCALE_SNAP_EPSILON ? 1 : scale;
}

export class WhiteboardEngine {
  private readonly container: HTMLDivElement;
  private readonly callbacks: EngineCallbacks;
  private readonly stage: Konva.Stage;
  private readonly layer: Konva.Layer;
  private readonly content: Konva.Group;
  private readonly backgroundRect: Konva.Rect;
  private readonly transformer: Konva.Transformer;
  private readonly marquee: Konva.Rect;
  private readonly pageSize: PageSize;
  private readonly resizeObserver: ResizeObserver;

  private elements: SceneElement[];
  private nodes = new Map<string, Konva.Node>();
  private selection = new Set<string>();
  private imageCache = new Map<string, HTMLImageElement>();
  private tool: Tool;
  private active: boolean;

  private transferDirection: TransferDirection | null = null;
  private drawState: DrawState | null = null;
  private marqueeStart: Point | null = null;
  private panStart: { pointer: Point; camera: Point } | null = null;
  private dragState: DragState | null = null;
  private erasing = false;
  private eraseChanged = false;
  private editingTextId: string | null = null;
  private destroyed = false;

  private fitScale = 1;
  private cameraScale = 1;
  private cameraX = 0;
  private cameraY = 0;

  constructor(options: WhiteboardEngineOptions) {
    this.container = options.container;
    this.callbacks = options.callbacks;
    this.pageSize = options.page.size;
    this.elements = dedupeElementsById(cloneElements(options.page.elements));
    this.tool = options.tool ?? defaultTool;
    this.active = options.active ?? true;

    this.container.style.touchAction = "none";
    this.container.style.userSelect = "none";

    this.stage = new Konva.Stage({
      container: this.container,
      width: Math.max(1, this.container.clientWidth),
      height: Math.max(1, this.container.clientHeight),
    });
    this.layer = new Konva.Layer();
    this.content = new Konva.Group();
    this.backgroundRect = new Konva.Rect({
      x: 0,
      y: 0,
      width: this.pageSize.width,
      height: this.pageSize.height,
      fill: options.page.background,
      listening: false,
    });
    this.transformer = new Konva.Transformer({
      rotateEnabled: true,
      rotateLineVisible: false,
      keepRatio: false,
      borderStroke: transformerDefaults.accentColor,
      borderStrokeWidth: transformerDefaults.borderStrokeWidth,
      borderDash: [...transformerDefaults.borderDash],
      anchorStroke: transformerDefaults.accentColor,
      anchorFill: "#ffffff",
      anchorSize: transformerDefaults.handleSize,
      anchorStrokeWidth: transformerDefaults.handleStrokeWidth,
      anchorCornerRadius: transformerDefaults.handleCornerRadius,
      padding: transformerDefaults.padding,
      ignoreStroke: true,
      anchorStyleFunc: (anchor) => {
        anchor.hitStrokeWidth(
          transformerDefaults.handleHitSize / this.cameraScale,
        );
        if (anchor.name().includes("rotater")) {
          anchor.setAttrs({
            fill: transformerDefaults.accentColor,
            stroke: transformerDefaults.accentColor,
            cornerRadius: anchor.width() / 2,
          });
        }
      },
      boundBoxFunc: (oldBox, newBox) =>
        this.clampTransformerBox(oldBox, newBox),
    });
    this.marquee = new Konva.Rect({
      stroke: transformerDefaults.accentColor,
      strokeWidth: 1,
      dash: MARQUEE_DASH,
      fill: MARQUEE_FILL,
      visible: false,
      listening: false,
    });

    this.layer.add(this.backgroundRect);
    this.layer.add(this.content);
    this.layer.add(this.transformer);
    this.layer.add(this.marquee);
    this.stage.add(this.layer);

    this.rebuildNodes();
    this.fitPage();
    this.applyTool(this.tool);
    this.setActive(this.active);
    this.attachEvents();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.updateInteractivity();
    this.applyCursor();
  }

  setTool(tool: Tool): void {
    if (this.tool === tool) {
      return;
    }
    this.clearSelection();
    this.tool = tool;
    this.updateInteractivity();
    this.applyCursor();
  }

  fitPage(): void {
    const width = this.stage.width();
    const height = this.stage.height();
    const scale = Math.max(
      MIN_FIT_SCALE,
      Math.min(
        (width - canvasDefaults.fitPadding * 2) / this.pageSize.width,
        (height - canvasDefaults.fitPadding * 2) / this.pageSize.height,
      ),
    );
    this.fitScale = scale;
    this.cameraScale = scale;
    this.cameraX = (width - this.pageSize.width * scale) / 2;
    this.cameraY = (height - this.pageSize.height * scale) / 2;
    this.applyCamera();
    this.syncTransformerStyle();
    this.notifyZoom();
  }

  zoomIn(): void {
    this.zoomAtCenter(ZOOM_STEP);
  }

  zoomOut(): void {
    this.zoomAtCenter(1 / ZOOM_STEP);
  }

  getZoomPercent(): number {
    return Math.round(this.cameraScale * 100);
  }

  deleteSelection(): void {
    if (this.selection.size === 0) {
      return;
    }
    for (const id of this.selection) {
      this.removeElement(id);
    }
    this.selection.clear();
    this.updateTransformer();
    this.commit("delete");
  }

  bringSelectionToFront(): void {
    this.reorderSelectionToEdge(true);
  }

  sendSelectionToBack(): void {
    this.reorderSelectionToEdge(false);
  }

  private reorderSelectionToEdge(toFront: boolean): void {
    if (this.selection.size === 0) {
      return;
    }
    const selected: SceneElement[] = [];
    const rest: SceneElement[] = [];
    for (const element of this.elements) {
      if (this.selection.has(element.id)) {
        selected.push(element);
      } else {
        rest.push(element);
      }
    }
    const next = toFront ? [...rest, ...selected] : [...selected, ...rest];
    if (
      next.every((element, index) => element.id === this.elements[index]?.id)
    ) {
      return;
    }
    const selectedIds = [...this.selection];
    this.elements = next;
    this.rebuildNodes();
    this.setSelection(selectedIds);
    this.commit("zorder");
  }

  copySelection(): SceneElement[] {
    return cloneElements(this.selectedElements());
  }

  cutSelection(): SceneElement[] {
    const selected = this.selectedElements();
    if (selected.length === 0) {
      return [];
    }
    const copied = cloneElements(selected);
    this.deleteSelection();
    return copied;
  }

  selectAll(): void {
    this.setSelection(this.elements.map((element) => element.id));
  }

  pasteElements(elements: readonly SceneElement[], at?: Point): void {
    const pasted = preparePaste(elements, at ?? null, this.pageSize);
    if (pasted.length === 0) {
      return;
    }
    this.elements = [...this.elements, ...pasted];
    this.rebuildNodes();
    this.setSelection(pasted.map((element) => element.id));
    this.commit("create");
  }

  private selectedElements(): SceneElement[] {
    return this.elements.filter((element) => this.selection.has(element.id));
  }

  replaceElements(elements: SceneElement[], selectedIds: string[] = []): void {
    this.elements = dedupeElementsById(cloneElements(elements));
    this.rebuildNodes();
    this.setSelection(selectedIds);
    this.layer.batchDraw();
  }

  async insertImage(input: {
    assetId: string;
    url: string;
    width: number;
    height: number;
  }): Promise<void> {
    const image = await this.loadImage(input.url);
    this.imageCache.set(input.assetId, image);

    const maxWidth = this.pageSize.width * IMAGE_MAX_PAGE_FRACTION;
    const maxHeight = this.pageSize.height * IMAGE_MAX_PAGE_FRACTION;
    const scale = Math.min(
      1,
      maxWidth / Math.max(1, input.width),
      maxHeight / Math.max(1, input.height),
    );
    const width = Math.max(1, input.width * scale);
    const height = Math.max(1, input.height * scale);
    const center = this.viewportPageCenter();
    const x = clamp(center.x - width / 2, 0, this.pageSize.width - width);
    const y = clamp(center.y - height / 2, 0, this.pageSize.height - height);

    const element: ImageElement = {
      ...createElementBase("image", {
        x,
        y,
        width,
        height,
        strokeWidth: 0,
        strokeColor: "#000000",
      }),
      type: "image",
      assetId: input.assetId,
      naturalWidth: input.width,
      naturalHeight: input.height,
    };

    this.elements.push(element);
    this.createNode(element);
    this.selectOnly(element.id);
    this.commit("image");
    this.applyTool("select");
    this.callbacks.onToolChange("select");
  }

  registerImageAsset(assetId: string, url: string): void {
    if (this.imageCache.has(assetId)) {
      this.applyImageToNodes(assetId, this.imageCache.get(assetId) ?? null);
      return;
    }
    void this.loadImage(url).then((image) => {
      if (this.destroyed) {
        return;
      }
      this.imageCache.set(assetId, image);
      this.applyImageToNodes(assetId, image);
    });
  }

  beginTextEdit(elementId: string): void {
    const element = this.findElement(elementId);
    if (!element || element.type !== "text" || this.editingTextId) {
      return;
    }
    const node = this.nodes.get(elementId);
    if (!node) {
      return;
    }

    const rect = node.getClientRect();
    this.editingTextId = elementId;
    node.visible(false);
    this.stage.listening(false);
    this.transformer.visible(false);

    const request: TextEditRequest = {
      elementId,
      value: element.text,
      rect: {
        x: rect.x,
        y: rect.y,
        width: Math.max(rect.width, MIN_TEXT_EDIT_WIDTH),
        height: Math.max(rect.height, element.fontSize * this.cameraScale),
      },
      fontSize: element.fontSize * this.cameraScale,
      lineHeight: element.lineHeight,
      color: element.strokeColor,
      fontFamily: element.fontFamily,
    };
    this.callbacks.onTextEditRequest(request);
  }

  commitText(elementId: string, value: string): void {
    const element = this.findElement(elementId);
    if (!element || element.type !== "text") {
      this.finishTextEditing();
      return;
    }
    const node = this.nodes.get(elementId);
    if (!node) {
      this.finishTextEditing();
      return;
    }

    node.visible(true);
    this.stage.listening(this.active);
    this.transformer.visible(this.active);

    if (value.trim().length === 0) {
      this.removeElement(elementId);
      this.selection.clear();
      this.updateTransformer();
      if (element.text.length > 0) {
        this.commit("text");
      }
      this.finishTextEditing();
      this.applyTool("select");
      this.callbacks.onToolChange("select");
      return;
    }

    element.text = value;
    element.updatedAt = nowIso();
    const textNode = node as Konva.Text;
    textNode.text(value);
    textNode.fontSize(element.fontSize);
    textNode.fontFamily(fontFamily(element.fontFamily));
    textNode.lineHeight(element.lineHeight);
    const width = Math.max(1, textNode.width());
    const height = Math.max(1, textNode.height());
    element.width = width;
    element.height = height;
    textNode.position({
      x: element.x + width / 2,
      y: element.y + height / 2,
    });
    textNode.offset({ x: width / 2, y: height / 2 });

    this.selection.clear();
    this.selection.add(elementId);
    this.updateTransformer();
    this.commit("text");
    this.finishTextEditing();
    this.applyTool("select");
    this.callbacks.onToolChange("select");
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.resizeObserver.disconnect();
    this.stage.content.removeEventListener(
      "contextmenu",
      this.handleContextMenu,
    );
    this.stage.destroy();
    this.container.style.cursor = "";
  }

  /** Rasterize the current viewport to a small PNG data URL for thumbnails. */
  captureThumbnail(pixelRatio = THUMBNAIL_PIXEL_RATIO): string {
    const transformerWasVisible = this.transformer.visible();
    const marqueeWasVisible = this.marquee.visible();
    this.transformer.visible(false);
    this.marquee.visible(false);
    try {
      return this.stage.toDataURL({ pixelRatio });
    } finally {
      this.transformer.visible(transformerWasVisible);
      this.marquee.visible(marqueeWasVisible);
    }
  }

  private finishTextEditing(): void {
    this.editingTextId = null;
    this.stage.listening(this.active);
    this.transformer.visible(this.selectModeActive && this.selection.size > 0);
    this.callbacks.onTextEditRequest(null);
  }

  private attachEvents(): void {
    this.stage.on("pointerdown", this.handlePointerDown);
    this.stage.on("pointermove", this.handlePointerMove);
    this.stage.on("pointerup pointercancel", this.handlePointerUp);
    this.stage.on("wheel", this.handleWheel);
    this.transformer.on("transformend", this.handleTransformEnd);
    this.stage.content.addEventListener("contextmenu", this.handleContextMenu);

    for (const node of this.nodes.values()) {
      this.attachNodeEvents(node);
    }
  }

  private attachNodeEvents(node: Konva.Node): void {
    node.on("dragstart", () => this.handleNodeDragStart(node));
    node.on("dragmove", () => this.handleNodeDragMove(node));
    node.on("dragend", () => this.handleNodeDragEnd(node));
    node.on("dblclick dbltap", () => {
      const id = node.getAttr("elementId") as string | undefined;
      const element = id ? this.findElement(id) : null;
      if (element?.type === "text" && this.tool === "select") {
        this.beginTextEdit(element.id);
      }
    });
  }

  private activateFromPointer(): void {
    if (this.active) {
      return;
    }
    this.active = true;
    this.callbacks.onRequestActivate?.();
    this.updateInteractivity();
    this.applyCursor();
  }

  private handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (this.editingTextId) {
      return;
    }
    this.activateFromPointer();
    const rect = this.stage.content.getBoundingClientRect();
    const pointer = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
    const pagePoint = this.screenToPage(pointer);
    let hit: SceneElement | null = null;
    for (let index = this.elements.length - 1; index >= 0; index--) {
      const element = this.elements[index];
      if (hitElement(element, pagePoint)) {
        hit = element;
        break;
      }
    }
    if (hit && !this.selection.has(hit.id)) {
      this.selectOnly(hit.id);
    }
    this.callbacks.onContextMenuRequest?.({
      screenX: event.clientX,
      screenY: event.clientY,
      pagePoint,
      hasElement: hit !== null,
    });
  };

  private handlePointerDown = (
    event: Konva.KonvaEventObject<PointerEvent>,
  ): void => {
    if (this.editingTextId) {
      return;
    }
    if (event.evt.pointerType === "touch") {
      return;
    }
    // Right-click (and other extra buttons) belong to the context menu:
    // never draw, erase or start a marquee with them.
    if (event.evt.button !== 0 && event.evt.button !== 1) {
      return;
    }
    this.activateFromPointer();
    if (this.isTransformerTarget(event.target)) {
      return;
    }

    const middleButton = event.evt.button === 1;
    if (middleButton || this.tool === "hand") {
      const pointer = this.stage.getPointerPosition();
      if (!pointer) {
        return;
      }
      this.panStart = {
        pointer,
        camera: { x: this.cameraX, y: this.cameraY },
      };
      this.container.style.cursor = "grabbing";
      return;
    }

    const pagePoint = this.pagePoint();
    if (!pagePoint) {
      return;
    }

    if (this.tool === "select") {
      const node = this.nodeFromTarget(event.target);
      if (node) {
        const id = node.getAttr("elementId") as string;
        if (event.evt.shiftKey) {
          this.toggleSelection(id);
        } else if (!this.selection.has(id)) {
          this.selectOnly(id);
        }
        return;
      }
      this.clearSelection();
      this.marqueeStart = clampPointToPage(pagePoint, this.pageSize);
      this.marquee.setAttrs({
        x: this.marqueeStart.x,
        y: this.marqueeStart.y,
        width: 0,
        height: 0,
        visible: true,
      });
      return;
    }

    if (this.tool === "eraser") {
      this.erasing = true;
      this.eraseChanged = false;
      this.eraseAtPointer();
      return;
    }

    if (this.tool === "text") {
      event.evt.preventDefault();
      this.createTextAt(clampPointToPage(pagePoint, this.pageSize));
      return;
    }

    if (
      this.tool === "rectangle" ||
      this.tool === "diamond" ||
      this.tool === "ellipse" ||
      this.tool === "line" ||
      this.tool === "arrow" ||
      this.tool === "freedraw"
    ) {
      this.startDraw(clampPointToPage(pagePoint, this.pageSize), event);
    }
  };

  private handlePointerMove = (
    event: Konva.KonvaEventObject<PointerEvent>,
  ): void => {
    if (!this.active) {
      return;
    }

    if (this.panStart) {
      const pointer = this.stage.getPointerPosition();
      if (!pointer) {
        return;
      }
      this.cameraX =
        this.panStart.camera.x + (pointer.x - this.panStart.pointer.x);
      this.cameraY =
        this.panStart.camera.y + (pointer.y - this.panStart.pointer.y);
      this.clampCamera();
      this.applyCamera();
      return;
    }

    if (this.marqueeStart) {
      const pagePoint = this.pagePoint();
      if (!pagePoint) {
        return;
      }
      const start = this.marqueeStart;
      const rect = rectify(start.x, start.y, pagePoint.x, pagePoint.y);
      this.marquee.setAttrs({ ...rect, visible: true });
      this.layer.batchDraw();
      return;
    }

    if (this.erasing) {
      this.eraseAtPointer();
      return;
    }

    if (this.drawState) {
      this.updateDraw(event);
    }
  };

  private handlePointerUp = (): void => {
    if (this.panStart) {
      this.panStart = null;
      this.container.style.cursor = this.tool === "hand" ? "grab" : "default";
      return;
    }

    if (this.marqueeStart) {
      this.finishMarquee();
      return;
    }

    if (this.erasing) {
      this.erasing = false;
      if (this.eraseChanged) {
        this.commit("erase");
      }
      return;
    }

    if (this.drawState) {
      this.finishDraw();
    }
  };

  private handleWheel = (event: Konva.KonvaEventObject<WheelEvent>): void => {
    if (this.editingTextId) {
      return;
    }
    this.activateFromPointer();
    event.evt.preventDefault();
    const pointer = this.stage.getPointerPosition();
    if (!pointer) {
      return;
    }
    const factor = Math.exp(-event.evt.deltaY * WHEEL_ZOOM_SENSITIVITY);
    this.zoomAt(
      pointer,
      clamp(factor, WHEEL_ZOOM_MIN_FACTOR, WHEEL_ZOOM_MAX_FACTOR),
    );
  };

  private handleResize(): void {
    if (this.destroyed) {
      return;
    }
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.stage.size({ width, height });
    this.fitPage();
  }

  private handleTransformEnd = (): void => {
    if (this.selection.size === 0) {
      return;
    }
    for (const id of this.selection) {
      const node = this.nodes.get(id);
      if (node) {
        this.syncElementFromNode(node);
      }
    }
    this.updateTransformer();
    this.layer.batchDraw();
    this.commit("resize");
  };

  private handleNodeDragStart(node: Konva.Node): void {
    if (this.tool !== "select") {
      return;
    }
    const id = node.getAttr("elementId") as string;
    if (!this.selection.has(id)) {
      this.selectOnly(id);
    }
    this.transferDirection = null;
    this.callbacks.onTransferHover?.(null);
    const starts = new Map<string, Point>();
    for (const selectedId of this.selection) {
      const selectedNode = this.nodes.get(selectedId);
      if (selectedNode) {
        starts.set(selectedId, {
          x: selectedNode.x(),
          y: selectedNode.y(),
        });
      }
    }
    this.dragState = { nodeId: id, start: starts };
  }

  private handleNodeDragMove(node: Konva.Node): void {
    if (!this.dragState) {
      return;
    }
    const id = node.getAttr("elementId") as string;
    if (id === this.dragState.nodeId && this.selection.size > 1) {
      const start = this.dragState.start.get(id);
      if (start) {
        const dx = node.x() - start.x;
        const dy = node.y() - start.y;
        for (const [selectedId, position] of this.dragState.start) {
          if (selectedId === id) {
            continue;
          }
          this.nodes.get(selectedId)?.position({
            x: position.x + dx,
            y: position.y + dy,
          });
        }
      }
    }
    this.updateTransferHover();
  }

  private handleNodeDragEnd(_node: Konva.Node): void {
    if (!this.dragState) {
      return;
    }
    for (const id of this.selection) {
      const selectedNode = this.nodes.get(id);
      if (selectedNode) {
        this.syncElementFromNode(selectedNode, false);
      }
    }

    const direction = this.transferDirectionForSelection();
    if (direction) {
      const elements = this.elements.filter((element) =>
        this.selection.has(element.id),
      );
      const accepted =
        this.callbacks.onTransferRequest?.({
          elements: cloneElements(elements),
          direction,
        }) ?? false;
      if (accepted) {
        for (const id of [...this.selection]) {
          this.removeElement(id);
        }
        this.selection.clear();
        this.updateTransformer();
        this.callbacks.onSelectionChange([]);
        this.layer.batchDraw();
        this.dragState = null;
        this.transferDirection = null;
        this.callbacks.onTransferHover?.(null);
        return;
      }
    }

    for (const id of this.selection) {
      const element = this.findElement(id);
      if (element) {
        clampElementToPage(element, this.pageSize);
        this.updateNode(element);
      }
    }
    this.updateTransformer();
    this.layer.batchDraw();
    this.commit("move");
    this.dragState = null;
    this.transferDirection = null;
    this.callbacks.onTransferHover?.(null);
  }

  private updateTransferHover(): void {
    const direction = this.transferDirectionForSelection();
    if (direction === this.transferDirection) {
      return;
    }
    this.transferDirection = direction;
    this.callbacks.onTransferHover?.(direction);
  }

  private transferDirectionForSelection(): TransferDirection | null {
    if (this.selection.size === 0) {
      return null;
    }
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    for (const id of this.selection) {
      const node = this.nodes.get(id);
      const element = this.findElement(id);
      if (!node || !element) {
        continue;
      }
      const box = getElementAABB({
        ...element,
        x: node.x() - element.width / 2,
        y: node.y() - element.height / 2,
      });
      minX = Math.min(minX, box.x);
      maxX = Math.max(maxX, box.x + box.width);
    }
    if (minX === Number.POSITIVE_INFINITY) {
      return null;
    }
    const centerX = (minX + maxX) / 2;
    if (centerX > this.pageSize.width) {
      return "right";
    }
    if (centerX < 0) {
      return "left";
    }
    return null;
  }

  private startDraw(
    start: Point,
    event: Konva.KonvaEventObject<PointerEvent>,
  ): void {
    this.selection.clear();
    this.updateTransformer();

    if (this.tool === "freedraw") {
      const pressure = pointerPressure(event.evt);
      const element: FreedrawElement = {
        ...createElementBase("freedraw", {
          x: start.x,
          y: start.y,
          width: 1,
          height: 1,
          strokeWidth: FREEDRAW_STROKE_WIDTH,
        }),
        type: "freedraw",
        points: [{ x: 0, y: 0, pressure: pressure.pressure }],
        simulatePressure: pressure.simulate,
      };
      this.elements.push(element);
      this.createNode(element);
      this.drawState = {
        kind: "free",
        elementId: element.id,
        start,
        last: start,
        raw: [{ x: start.x, y: start.y, pressure: pressure.pressure }],
      };
      return;
    }

    if (this.tool === "line" || this.tool === "arrow") {
      const element: LinearElement = {
        ...createElementBase(this.tool, {
          x: start.x,
          y: start.y,
          width: 1,
          height: 1,
          strokeWidth: elementDefaults.strokeWidth,
        }),
        type: this.tool,
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
        startArrowhead: null,
        endArrowhead: this.tool === "arrow" ? "arrow" : null,
      };
      this.elements.push(element);
      this.createNode(element);
      this.drawState = {
        kind: "linear",
        elementId: element.id,
        start,
        last: start,
      };
      return;
    }

    const shapeType =
      this.tool === "rectangle"
        ? "rectangle"
        : this.tool === "diamond"
          ? "diamond"
          : "ellipse";
    const element: ShapeElement = {
      ...createElementBase(shapeType, {
        x: start.x,
        y: start.y,
        width: 1,
        height: 1,
        strokeWidth: elementDefaults.strokeWidth,
      }),
      type: shapeType,
      radius: DEFAULT_RECT_RADIUS,
    };
    this.elements.push(element);
    this.createNode(element);
    this.drawState = {
      kind: "shape",
      elementId: element.id,
      start,
      last: start,
    };
  }

  private updateDraw(event: Konva.KonvaEventObject<PointerEvent>): void {
    if (!this.drawState) {
      return;
    }
    const state = this.drawState;
    const element = this.findElement(state.elementId);
    if (!element) {
      return;
    }

    if (state.kind === "free" && element.type === "freedraw") {
      const samples = this.freedrawSamples(event);
      if (samples.length === 0) {
        return;
      }
      if (!state.raw) {
        state.raw = [];
      }
      const raw = state.raw;
      let previous =
        raw.length > 0 ? raw[raw.length - 1].pressure : DEFAULT_PRESSURE;
      for (const sample of samples) {
        const pressure = element.simulatePressure
          ? DEFAULT_PRESSURE
          : sample.pressure > 0
            ? sample.pressure
            : previous;
        raw.push({ x: sample.point.x, y: sample.point.y, pressure });
        previous = pressure;
      }
      state.last = samples[samples.length - 1].point;
      const bounds = boundsFromPoints(raw, 1);
      element.x = bounds.x;
      element.y = bounds.y;
      element.width = bounds.width;
      element.height = bounds.height;
      element.points = bounds.points.map((point, index) => ({
        ...point,
        pressure: raw[index]?.pressure ?? DEFAULT_PRESSURE,
      }));
      this.renderFreedrawNode(element);
      this.layer.batchDraw();
      return;
    }

    const pagePoint = this.pagePoint();
    if (!pagePoint) {
      return;
    }
    const end = clampPointToPage(pagePoint, this.pageSize);
    state.last = end;

    if (
      state.kind === "linear" &&
      (element.type === "line" || element.type === "arrow")
    ) {
      const points = [
        { x: state.start.x, y: state.start.y },
        { x: end.x, y: end.y },
      ];
      const bounds = boundsFromPoints(points, 1);
      element.x = bounds.x;
      element.y = bounds.y;
      element.width = bounds.width;
      element.height = bounds.height;
      element.points = bounds.points;
      this.updateNode(element);
      this.layer.batchDraw();
      return;
    }

    if (
      element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "ellipse"
    ) {
      const rect = rectify(state.start.x, state.start.y, end.x, end.y);
      element.x = rect.x;
      element.y = rect.y;
      element.width = Math.max(1, rect.width);
      element.height = Math.max(1, rect.height);
      this.updateNode(element);
      this.layer.batchDraw();
    }
  }

  private freedrawSamples(
    event: Konva.KonvaEventObject<PointerEvent>,
  ): { point: Point; pressure: number }[] {
    const primary = this.pagePoint();
    if (!primary) {
      return [];
    }
    const rect = this.stage.content.getBoundingClientRect();
    const coalesced =
      typeof event.evt.getCoalescedEvents === "function"
        ? event.evt.getCoalescedEvents()
        : [];
    const samples = coalesced
      .filter(
        (sample) =>
          sample.clientX !== event.evt.clientX ||
          sample.clientY !== event.evt.clientY,
      )
      .map((sample) => ({
        point: clampPointToPage(
          this.screenToPage({
            x: sample.clientX - rect.left,
            y: sample.clientY - rect.top,
          }),
          this.pageSize,
        ),
        pressure: sample.pressure,
      }));
    samples.push({
      point: clampPointToPage(primary, this.pageSize),
      pressure: event.evt.pressure,
    });
    return samples;
  }

  private finishDraw(): void {
    const state = this.drawState;
    this.drawState = null;
    if (!state) {
      return;
    }
    const element = this.findElement(state.elementId);
    if (!element) {
      return;
    }

    if (state.kind === "free" && element.type === "freedraw") {
      if ((state.raw?.length ?? 0) < 2) {
        this.removeElement(element.id);
        this.layer.batchDraw();
        return;
      }
      this.renderFreedrawNode(element);
      this.updateNode(element);
      this.selectOnly(element.id);
      this.commit("create");
      return;
    }

    if (
      state.kind === "linear" &&
      (element.type === "line" || element.type === "arrow")
    ) {
      if (distance(state.start, state.last) < elementDefaults.minSize) {
        this.removeElement(element.id);
        this.layer.batchDraw();
        return;
      }
      this.selectOnly(element.id);
      this.commit("create");
      this.applyTool("select");
      this.callbacks.onToolChange("select");
      return;
    }

    if (
      element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "ellipse"
    ) {
      if (
        element.width < elementDefaults.minSize &&
        element.height < elementDefaults.minSize
      ) {
        this.removeElement(element.id);
        this.layer.batchDraw();
        return;
      }
      this.selectOnly(element.id);
      this.commit("create");
      this.applyTool("select");
      this.callbacks.onToolChange("select");
    }
  }

  private createTextAt(point: Point): void {
    const element: TextElement = {
      ...createElementBase("text", {
        x: point.x,
        y: point.y,
        width: 1,
        height: elementDefaults.font.size * elementDefaults.font.lineHeight,
        strokeWidth: TEXT_STROKE_WIDTH,
      }),
      type: "text",
      text: "",
      fontFamily: "virgil",
      fontSize: elementDefaults.font.size,
      lineHeight: elementDefaults.font.lineHeight,
    };
    this.elements.push(element);
    this.createNode(element);
    this.beginTextEdit(element.id);
  }

  private finishMarquee(): void {
    const start = this.marqueeStart;
    this.marqueeStart = null;
    this.marquee.visible(false);
    this.layer.batchDraw();
    if (!start) {
      return;
    }
    const pagePoint = this.pagePoint();
    if (!pagePoint) {
      return;
    }
    const rect = rectify(start.x, start.y, pagePoint.x, pagePoint.y);
    if (rect.width < MARQUEE_DEAD_ZONE && rect.height < MARQUEE_DEAD_ZONE) {
      this.clearSelection();
      return;
    }
    const ids = this.elements
      .filter((element) => rectsIntersect(getElementAABB(element), rect))
      .map((element) => element.id);
    this.setSelection(ids);
  }

  private eraseAtPointer(): void {
    const pointer = this.stage.getPointerPosition();
    if (!pointer) {
      return;
    }
    const target = this.stage.getIntersection(pointer);
    const node = target ? this.nodeFromTarget(target) : null;
    if (!node) {
      return;
    }
    const id = node.getAttr("elementId") as string | undefined;
    if (!id) {
      return;
    }
    this.removeElement(id);
    this.eraseChanged = true;
    this.layer.batchDraw();
  }

  private notifyZoom(): void {
    this.callbacks.onZoomChange?.(this.getZoomPercent());
  }

  private zoomAtCenter(factor: number): void {
    this.zoomAt(
      { x: this.stage.width() / 2, y: this.stage.height() / 2 },
      factor,
    );
  }

  private zoomAt(pointer: Point, factor: number): void {
    const pagePoint = this.screenToPage(pointer);
    const nextScale = clamp(
      this.cameraScale * factor,
      this.fitScale,
      canvasDefaults.maxZoom,
    );
    this.cameraScale = nextScale;
    this.cameraX = pointer.x - pagePoint.x * nextScale;
    this.cameraY = pointer.y - pagePoint.y * nextScale;
    this.clampCamera();
    this.applyCamera();
    this.syncTransformerStyle();
    this.notifyZoom();
  }

  private clampCamera(): void {
    const scaledWidth = this.pageSize.width * this.cameraScale;
    const scaledHeight = this.pageSize.height * this.cameraScale;
    const stageWidth = this.stage.width();
    const stageHeight = this.stage.height();

    if (scaledWidth <= stageWidth) {
      this.cameraX = (stageWidth - scaledWidth) / 2;
    } else {
      this.cameraX = clamp(this.cameraX, stageWidth - scaledWidth, 0);
    }

    if (scaledHeight <= stageHeight) {
      this.cameraY = (stageHeight - scaledHeight) / 2;
    } else {
      this.cameraY = clamp(this.cameraY, stageHeight - scaledHeight, 0);
    }
  }

  private applyCamera(): void {
    this.stage.scale({ x: this.cameraScale, y: this.cameraScale });
    this.stage.position({ x: this.cameraX, y: this.cameraY });
    this.stage.batchDraw();
  }

  private syncTransformerStyle(): void {
    const scale = this.cameraScale;
    const selected = [...this.selection]
      .map((id) => this.findElement(id))
      .filter((element): element is SceneElement => Boolean(element));
    const imageOnly = selected.length === 1 && selected[0].type === "image";
    const padding = imageOnly ? 0 : transformerDefaults.padding / scale;

    this.transformer.anchorSize(transformerDefaults.handleSize / scale);
    this.transformer.anchorStrokeWidth(
      transformerDefaults.handleStrokeWidth / scale,
    );
    this.transformer.anchorCornerRadius(
      transformerDefaults.handleCornerRadius / scale,
    );
    this.transformer.borderStrokeWidth(
      transformerDefaults.borderStrokeWidth / scale,
    );
    this.transformer.borderDash(
      transformerDefaults.borderDash.map((value) => value / scale),
    );
    this.transformer.padding(padding);
    this.transformer.rotateAnchorOffset(
      (transformerDefaults.rotationGap + transformerDefaults.handleSize / 2) /
        scale,
    );
    this.transformer.forceUpdate();
  }

  private clampTransformerBox(oldBox: Konva.Box, newBox: Konva.Box): Konva.Box {
    const topLeft = this.pageToScreen({ x: 0, y: 0 });
    const bottomRight = this.pageToScreen({
      x: this.pageSize.width,
      y: this.pageSize.height,
    });
    const minX = Math.min(topLeft.x, bottomRight.x);
    const minY = Math.min(topLeft.y, bottomRight.y);
    const maxX = Math.max(topLeft.x, bottomRight.x);
    const maxY = Math.max(topLeft.y, bottomRight.y);

    if (
      newBox.width < MIN_TRANSFORM_BOX_SIZE ||
      newBox.height < MIN_TRANSFORM_BOX_SIZE
    ) {
      return oldBox;
    }

    if (Math.abs(newBox.rotation - oldBox.rotation) > ROTATION_EPSILON) {
      return newBox;
    }

    const x = clamp(newBox.x, minX, maxX - MIN_TRANSFORM_BOX_SIZE);
    const y = clamp(newBox.y, minY, maxY - MIN_TRANSFORM_BOX_SIZE);
    const width = Math.min(newBox.width, maxX - x);
    const height = Math.min(newBox.height, maxY - y);
    return { ...newBox, x, y, width, height };
  }

  private screenToPage(point: Point): Point {
    return {
      x: (point.x - this.cameraX) / this.cameraScale,
      y: (point.y - this.cameraY) / this.cameraScale,
    };
  }

  private pageToScreen(point: Point): Point {
    return {
      x: point.x * this.cameraScale + this.cameraX,
      y: point.y * this.cameraScale + this.cameraY,
    };
  }

  private pagePoint(): Point | null {
    const pointer = this.stage.getPointerPosition();
    if (!pointer) {
      return null;
    }
    return this.screenToPage(pointer);
  }

  private viewportPageCenter(): Point {
    return this.screenToPage({
      x: this.stage.width() / 2,
      y: this.stage.height() / 2,
    });
  }

  private applyTool(tool: Tool): void {
    this.tool = tool;
    this.updateInteractivity();
    this.applyCursor();
  }

  private applyCursor(): void {
    if (this.tool === "hand") {
      this.container.style.cursor = "grab";
      return;
    }
    if (
      this.tool === "rectangle" ||
      this.tool === "diamond" ||
      this.tool === "ellipse" ||
      this.tool === "line" ||
      this.tool === "arrow" ||
      this.tool === "freedraw"
    ) {
      this.container.style.cursor = "crosshair";
      return;
    }
    if (this.tool === "text") {
      this.container.style.cursor = "text";
      return;
    }
    if (this.tool === "eraser") {
      this.container.style.cursor = "cell";
      return;
    }
    this.container.style.cursor = "default";
  }

  private get selectModeActive(): boolean {
    return this.active && this.tool === "select";
  }

  private updateInteractivity(): void {
    const listening = this.tool === "select" || this.tool === "eraser";
    for (const node of this.nodes.values()) {
      node.listening(listening);
      node.draggable(this.tool === "select");
    }
    this.transformer.visible(this.selectModeActive && this.selection.size > 0);
    this.transformer.listening(this.selectModeActive);
    this.layer.batchDraw();
  }

  private selectOnly(id: string): void {
    this.setSelection([id]);
  }

  private toggleSelection(id: string): void {
    if (this.selection.has(id)) {
      this.selection.delete(id);
    } else {
      this.selection.add(id);
    }
    this.updateTransformer();
    this.callbacks.onSelectionChange([...this.selection]);
  }

  private clearSelection(): void {
    if (this.selection.size === 0) {
      return;
    }
    this.selection.clear();
    this.updateTransformer();
    this.callbacks.onSelectionChange([]);
  }

  private setSelection(ids: string[]): void {
    this.selection = new Set(ids.filter((id) => this.nodes.has(id)));
    this.updateTransformer();
    this.callbacks.onSelectionChange([...this.selection]);
  }

  private updateTransformer(): void {
    const selected = [...this.selection]
      .map((id) => this.nodes.get(id))
      .filter((node): node is Konva.Node => Boolean(node));
    this.transformer.nodes(selected);
    this.syncTransformerStyle();
    this.transformer.visible(this.selectModeActive && selected.length > 0);
    this.layer.batchDraw();
  }

  private rebuildNodes(): void {
    this.content.destroyChildren();
    this.nodes.clear();
    this.selection.clear();
    this.transformer.nodes([]);
    for (const element of this.elements) {
      this.createNode(element);
    }
    this.layer.batchDraw();
  }

  private createNode(element: SceneElement): void {
    let node: Konva.Node;
    const common = {
      id: element.id,
      x: element.x + element.width / 2,
      y: element.y + element.height / 2,
      offsetX: element.width / 2,
      offsetY: element.height / 2,
      rotation: radToDeg(element.angle),
      draggable: this.active && this.tool === "select",
      listening:
        this.active && (this.tool === "select" || this.tool === "eraser"),
      elementId: element.id,
      element,
    };

    if (
      element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "ellipse"
    ) {
      node = new Konva.Shape({
        ...common,
        width: element.width,
        height: element.height,
        fill: "#000000",
        stroke: "#000000",
        strokeWidth: 1,
        hitStrokeWidth: Math.max(MIN_HIT_STROKE_WIDTH, element.strokeWidth * 4),
        sceneFunc: (context: Konva.Context, shape: Konva.Shape) => {
          const current = shape.getAttr("element") as ShapeElement;
          drawRoughDrawable(
            context as unknown as RoughContext,
            getShapeDrawable(current),
          );
        },
        hitFunc: (context: Konva.Context, shape: Konva.Shape) => {
          const current = shape.getAttr("element") as ShapeElement;
          context.beginPath();
          if (current.type === "rectangle") {
            const radius = Math.min(
              current.radius,
              current.width / 2,
              current.height / 2,
            );
            context.moveTo(radius, 0);
            context.lineTo(current.width - radius, 0);
            context.quadraticCurveTo(current.width, 0, current.width, radius);
            context.lineTo(current.width, current.height - radius);
            context.quadraticCurveTo(
              current.width,
              current.height,
              current.width - radius,
              current.height,
            );
            context.lineTo(radius, current.height);
            context.quadraticCurveTo(
              0,
              current.height,
              0,
              current.height - radius,
            );
            context.lineTo(0, radius);
            context.quadraticCurveTo(0, 0, radius, 0);
          } else if (current.type === "diamond") {
            context.moveTo(current.width / 2, 0);
            context.lineTo(current.width, current.height / 2);
            context.lineTo(current.width / 2, current.height);
            context.lineTo(0, current.height / 2);
          } else {
            context.ellipse(
              current.width / 2,
              current.height / 2,
              current.width / 2,
              current.height / 2,
              0,
              0,
              Math.PI * 2,
            );
          }
          context.closePath();
          context.fillStrokeShape(shape);
        },
      });
    } else if (element.type === "line" || element.type === "arrow") {
      node = new Konva.Shape({
        ...common,
        width: element.width,
        height: element.height,
        fill: "#000000",
        stroke: "#000000",
        strokeWidth: MIN_HIT_STROKE_WIDTH,
        hitStrokeWidth: Math.max(MIN_HIT_STROKE_WIDTH, element.strokeWidth * 4),
        sceneFunc: (context: Konva.Context, shape: Konva.Shape) => {
          const current = shape.getAttr("element") as LinearElement;
          for (const drawable of getLinearDrawables(current)) {
            drawRoughDrawable(context as unknown as RoughContext, drawable);
          }
        },
        hitFunc: (context: Konva.Context, shape: Konva.Shape) => {
          const current = shape.getAttr("element") as LinearElement;
          if (current.points.length === 0) {
            return;
          }
          context.beginPath();
          context.moveTo(current.points[0].x, current.points[0].y);
          for (let index = 1; index < current.points.length; index += 1) {
            context.lineTo(current.points[index].x, current.points[index].y);
          }
          context.strokeShape(shape);
        },
      });
    } else if (element.type === "freedraw") {
      node = new Konva.Line({
        ...common,
        points: this.freedrawOutline(element),
        closed: true,
        fill: element.strokeColor,
        fillEnabled: true,
        stroke: element.strokeColor,
        strokeEnabled: true,
        strokeWidth: 0,
        lineJoin: "round",
        lineCap: "round",
        tension: 0,
        hitStrokeWidth: Math.max(
          FREEDRAW_HIT_STROKE_WIDTH,
          element.strokeWidth * 4,
        ),
        hitFunc: (context: Konva.Context, shape: Konva.Shape) => {
          const current = shape.getAttr("element") as FreedrawElement;
          if (current.points.length < 2) {
            return;
          }
          context.beginPath();
          context.moveTo(current.points[0].x, current.points[0].y);
          for (let index = 1; index < current.points.length; index += 1) {
            context.lineTo(current.points[index].x, current.points[index].y);
          }
          context.strokeShape(shape);
        },
      });
    } else if (element.type === "text") {
      node = new Konva.Text({
        ...common,
        text: element.text || " ",
        fontFamily: fontFamily(element.fontFamily),
        fontSize: element.fontSize,
        lineHeight: element.lineHeight,
        fill: element.strokeColor,
        wrap: "none",
        listening: this.active,
      });
      const textNode = node as Konva.Text;
      const width = Math.max(1, textNode.width());
      const height = Math.max(1, textNode.height());
      element.width = width;
      element.height = height;
      textNode.offset({ x: width / 2, y: height / 2 });
      textNode.position({
        x: element.x + width / 2,
        y: element.y + height / 2,
      });
    } else {
      const imageElement = element as ImageElement;
      node = new Konva.Image({
        ...common,
        image:
          this.imageCache.get(imageElement.assetId) ??
          (TRANSPARENT_PIXEL as unknown as HTMLCanvasElement),
        width: imageElement.width,
        height: imageElement.height,
      });
    }

    this.nodes.set(element.id, node);
    this.content.add(node as Konva.Shape);
    this.attachNodeEvents(node);
  }

  private updateNode(element: SceneElement): void {
    this.nodes.get(element.id)?.setAttr("element", element);
    const node = this.nodes.get(element.id);
    if (!node) {
      this.createNode(element);
      return;
    }

    node.position({
      x: element.x + element.width / 2,
      y: element.y + element.height / 2,
    });
    node.offset({ x: element.width / 2, y: element.height / 2 });
    node.rotation(radToDeg(element.angle));

    if (
      element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "ellipse" ||
      element.type === "line" ||
      element.type === "arrow" ||
      element.type === "image"
    ) {
      node.width(element.width);
      node.height(element.height);
    }
    if (element.type === "image") {
      const imageNode = node as Konva.Image;
      const image = this.imageCache.get(element.assetId);
      if (image) {
        imageNode.image(image);
      }
    }
    this.layer.batchDraw();
  }

  private syncElementFromNode(node: Konva.Node, clampToPage = true): void {
    const id = node.getAttr("elementId") as string;
    const element = this.findElement(id);
    if (!element) {
      return;
    }

    const scaleX = snapScale(Math.abs(node.scaleX()));
    const scaleY = snapScale(Math.abs(node.scaleY()));
    const center = { x: node.x(), y: node.y() };
    const angle = degToRad(node.rotation());

    if (element.type === "text") {
      const scale = Math.max(scaleX, scaleY, MIN_TEXT_SCALE);
      node.scale({ x: 1, y: 1 });
      const textNode = node as Konva.Text;
      element.fontSize = Math.max(MIN_FONT_SIZE, element.fontSize * scale);
      textNode.fontSize(element.fontSize);
      const width = Math.max(1, textNode.width());
      const height = Math.max(1, textNode.height());
      element.width = width;
      element.height = height;
      element.x = center.x - width / 2;
      element.y = center.y - height / 2;
      element.angle = angle;
      element.updatedAt = nowIso();
      textNode.position({ x: center.x, y: center.y });
      textNode.offset({ x: width / 2, y: height / 2 });
      textNode.rotation(node.rotation());
      if (clampToPage) {
        clampElementToPage(element, this.pageSize);
      }
      this.updateNode(element);
      return;
    }

    const oldWidth = Math.max(1, element.width);
    const oldHeight = Math.max(1, element.height);
    const width = Math.max(1, oldWidth * scaleX);
    const height = Math.max(1, oldHeight * scaleY);

    element.width = width;
    element.height = height;
    element.x = center.x - width / 2;
    element.y = center.y - height / 2;
    element.angle = angle;
    element.updatedAt = nowIso();

    if (element.type === "line" || element.type === "arrow") {
      element.points = element.points.map((point) => ({
        x: point.x * (width / oldWidth),
        y: point.y * (height / oldHeight),
      }));
    } else if (element.type === "freedraw") {
      element.points = element.points.map((point) => ({
        ...point,
        x: point.x * (width / oldWidth),
        y: point.y * (height / oldHeight),
      }));
      const freedrawNode = node as Konva.Line;
      freedrawNode.points(this.freedrawOutline(element));
    }

    node.scale({ x: 1, y: 1 });
    node.width(width);
    node.height(height);
    node.offset({ x: width / 2, y: height / 2 });
    node.position({ x: center.x, y: center.y });
    if (clampToPage) {
      clampElementToPage(element, this.pageSize);
    }
    this.updateNode(element);
  }

  private renderFreedrawNode(element: FreedrawElement): void {
    const node = this.nodes.get(element.id) as Konva.Line | undefined;
    if (!node) {
      return;
    }
    node.points(this.freedrawOutline(element));
    node.closed(true);
    node.fill(element.strokeColor);
    node.fillEnabled(true);
    node.strokeEnabled(true);
    node.strokeWidth(0);
    node.position({
      x: element.x + element.width / 2,
      y: element.y + element.height / 2,
    });
    node.offset({
      x: element.width / 2,
      y: element.height / 2,
    });
  }

  private freedrawOutline(element: FreedrawElement): number[] {
    if (element.points.length < 2) {
      return flatten(element.points);
    }
    const outline = getStroke(
      element.points.map((point) => [point.x, point.y, point.pressure]),
      {
        size: Math.max(2, element.strokeWidth * STROKE_SIZE_FACTOR),
        thinning: FREEHAND_THINNING,
        smoothing: FREEHAND_SMOOTHING,
        streamline: FREEHAND_STREAMLINE,
        simulatePressure: element.simulatePressure,
        last: true,
      },
    );
    return outline.flatMap((point) => [point[0], point[1]]);
  }

  private applyImageToNodes(
    assetId: string,
    image: HTMLImageElement | null,
  ): void {
    if (!image) {
      return;
    }
    for (const element of this.elements) {
      if (element.type === "image" && element.assetId === assetId) {
        const node = this.nodes.get(element.id) as Konva.Image | undefined;
        node?.image(image);
      }
    }
    this.layer.batchDraw();
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not load image"));
      image.src = url;
    });
  }

  private removeElement(id: string): void {
    this.elements = this.elements.filter((element) => element.id !== id);
    const children: Konva.Node[] = this.content.getChildren();
    for (const node of children) {
      if (node.getAttr("elementId") === id) {
        node.destroy();
      }
    }
    this.nodes.delete(id);
    this.selection.delete(id);
    this.updateTransformer();
  }

  private findElement(id: string): SceneElement | undefined {
    return this.elements.find((element) => element.id === id);
  }

  private commit(reason: Parameters<EngineCallbacks["onCommit"]>[1]): void {
    const deduped = dedupeElementsById(this.elements);
    if (deduped.length !== this.elements.length) {
      this.elements = deduped;
      this.rebuildNodes();
    }
    this.callbacks.onCommit(cloneElements(this.elements), reason);
    this.callbacks.onSelectionChange([...this.selection]);
  }

  private isTransformerTarget(target: Konva.Node): boolean {
    let current: Konva.Node | null = target;
    while (current) {
      if (current === this.transformer) {
        return true;
      }
      current = current.getParent();
    }
    return false;
  }

  private nodeFromTarget(target: Konva.Node): Konva.Node | null {
    let current: Konva.Node | null = target;
    while (current && current !== this.stage) {
      if (current.getAttr("elementId")) {
        return current;
      }
      current = current.getParent();
    }
    return null;
  }
}
