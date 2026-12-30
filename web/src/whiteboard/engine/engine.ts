import type Konva from "konva";

import { preparePaste } from "../clipboard";
import { APP_DEFAULTS, createElementBase, nowIso } from "../defaults";
import {
  clamp,
  clampElementToPage,
  clampPointToPage,
  degToRad,
  getElementAABB,
  hitElement,
  MIN_ELEMENT_DIMENSION,
  rectify,
  rectsIntersect,
} from "../geometry";
import { cloneElements } from "../history";
import type {
  EngineCallbacks,
  ImageElement,
  PageDoc,
  PageSize,
  Point,
  SceneElement,
  TextEditRequest,
  TextElement,
  Tool,
  TransferDirection,
} from "../types";
import { Camera } from "./camera";
import {
  appendFreedrawSamples,
  collectFreedrawSamples,
  createDrawElement,
  type DrawState,
  type DrawTool,
  isDrawComplete,
  pointerPressure,
  updateLinearBounds,
  updateShapeBounds,
} from "./draw-session";
import {
  InteractionController,
  type InteractionHost,
  type PointerInput,
} from "./interaction";
import {
  KonvaView,
  MIN_STAGE_DIMENSION,
  THUMBNAIL_PIXEL_RATIO,
  textWrapWidth,
} from "./konva-view";
import { SceneDocument } from "./scene";
import { TOOL_META } from "./tools";

const { element: elementDefaults, defaultTool } = APP_DEFAULTS;

const ZOOM_STEP = 1.2;
const WHEEL_ZOOM_SENSITIVITY = 0.0015;
const WHEEL_ZOOM_MIN_FACTOR = 0.5;
const WHEEL_ZOOM_MAX_FACTOR = 2;
const IMAGE_MAX_PAGE_FRACTION = 0.6;
const TEXT_STROKE_WIDTH = 0.5;
const MARQUEE_DEAD_ZONE = 2;
const MIN_TEXT_SCALE = 0.01;
const MIN_FONT_SIZE = 6;
const SCALE_SNAP_EPSILON = 1e-3;
const NO_IMAGE_STROKE_WIDTH = 0;
const MAX_IMAGE_SCALE = 1;

export interface WhiteboardEngineOptions {
  container: HTMLDivElement;
  page: PageDoc;
  callbacks: EngineCallbacks;
  active?: boolean;
  tool?: Tool;
}

function snapScale(scale: number): number {
  return Math.abs(scale - 1) < SCALE_SNAP_EPSILON ? 1 : scale;
}

function toPointerInput(
  event: Konva.KonvaEventObject<PointerEvent>,
): PointerInput {
  const pointer = event.evt;
  return {
    pointerType: pointer.pointerType,
    button: pointer.button,
    shiftKey: pointer.shiftKey,
    clientX: pointer.clientX,
    clientY: pointer.clientY,
    pressure: pointer.pressure,
    target: event.target,
    preventDefault: () => pointer.preventDefault(),
    getCoalescedEvents:
      typeof pointer.getCoalescedEvents === "function"
        ? () => pointer.getCoalescedEvents()
        : undefined,
  };
}

export class WhiteboardEngine {
  private readonly container: HTMLDivElement;
  private readonly callbacks: EngineCallbacks;
  private readonly pageSize: PageSize;
  private readonly resizeObserver: ResizeObserver;

  private readonly scene: SceneDocument;
  private tool: Tool;
  private active: boolean;

  private editingTextId: string | null = null;
  private destroyed = false;

  private readonly view: KonvaView;
  private readonly camera: Camera;
  private readonly pointer: InteractionController;
  private hoveredNodeId: string | null = null;

  constructor(options: WhiteboardEngineOptions) {
    this.container = options.container;
    this.callbacks = options.callbacks;
    this.pageSize = options.page.size;
    this.camera = new Camera(this.pageSize);
    this.scene = new SceneDocument(options.page);
    this.tool = options.tool ?? defaultTool;
    this.active = options.active ?? true;

    this.container.style.touchAction = "none";
    this.container.style.userSelect = "none";

    this.view = new KonvaView({
      container: this.container,
      pageSize: this.pageSize,
      background: options.page.background,
      camera: this.camera,
      events: {
        dragStart: (node) => this.handleNodeDragStart(node),
        dragMove: (node) => this.handleNodeDragMove(node),
        dragEnd: (node) => this.handleNodeDragEnd(node),
        pointerEnter: (node) => this.handleNodePointerEnter(node),
        pointerLeave: (node) => this.handleNodePointerLeave(node),
        doubleClick: (elementId) => this.handleNodeDoubleClick(elementId),
      },
    });
    this.view.setStyle(this.nodeStyle());
    this.pointer = new InteractionController(this.createInteractionHost());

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
    this.camera.fit({
      width: this.view.stage.width(),
      height: this.view.stage.height(),
    });
    this.applyCamera();
    this.view.syncTransformerStyle();
    this.notifyZoom();
  }

  zoomIn(): void {
    this.zoomAtCenter(ZOOM_STEP);
  }

  zoomOut(): void {
    this.zoomAtCenter(1 / ZOOM_STEP);
  }

  getZoomPercent(): number {
    return this.camera.zoomPercent();
  }

  deleteSelection(): void {
    if (this.scene.selection.size === 0) {
      return;
    }
    for (const id of [...this.scene.selection]) {
      this.removeElement(id);
    }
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
    if (this.scene.selection.size === 0) {
      return;
    }
    if (!this.scene.reorderSelected(toFront)) {
      return;
    }
    this.rebuildNodes();
    this.setSelection([...this.scene.selection]);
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
    this.setSelection(this.scene.elements.map((element) => element.id));
  }

  pasteElements(elements: readonly SceneElement[], at?: Point): void {
    const pasted = preparePaste(elements, at ?? null, this.pageSize);
    if (pasted.length === 0) {
      return;
    }
    this.scene.addAll(pasted);
    this.rebuildNodes();
    this.setSelection(pasted.map((element) => element.id));
    this.commit("create");
  }

  private selectedElements(): SceneElement[] {
    return this.scene.selectedElements();
  }

  replaceElements(elements: SceneElement[], selectedIds: string[] = []): void {
    this.scene.replaceAll(elements);
    this.rebuildNodes();
    this.setSelection(selectedIds);
    this.view.batchDraw();
  }

  async insertImage(input: {
    assetId: string;
    url: string;
    width: number;
    height: number;
  }): Promise<void> {
    const image = await this.loadImage(input.url);
    if (this.destroyed) {
      return;
    }
    this.view.cacheImage(input.assetId, image);

    const maxWidth = this.pageSize.width * IMAGE_MAX_PAGE_FRACTION;
    const maxHeight = this.pageSize.height * IMAGE_MAX_PAGE_FRACTION;
    const scale = Math.min(
      MAX_IMAGE_SCALE,
      maxWidth / Math.max(MIN_ELEMENT_DIMENSION, input.width),
      maxHeight / Math.max(MIN_ELEMENT_DIMENSION, input.height),
    );
    const width = Math.max(MIN_ELEMENT_DIMENSION, input.width * scale);
    const height = Math.max(MIN_ELEMENT_DIMENSION, input.height * scale);
    const center = this.viewportPageCenter();
    const x = clamp(center.x - width / 2, 0, this.pageSize.width - width);
    const y = clamp(center.y - height / 2, 0, this.pageSize.height - height);

    const element: ImageElement = {
      ...createElementBase("image", {
        x,
        y,
        width,
        height,
        strokeWidth: NO_IMAGE_STROKE_WIDTH,
        strokeColor: "#000000",
      }),
      type: "image",
      assetId: input.assetId,
      naturalWidth: input.width,
      naturalHeight: input.height,
    };

    this.scene.add(element);
    this.createNode(element);
    this.selectOnly(element.id);
    this.commit("image");
    this.switchToSelect();
  }

  registerImageAsset(assetId: string, url: string): void {
    const cached = this.view.image(assetId);
    if (cached) {
      this.view.applyImage(assetId, cached, this.scene.elements);
      return;
    }
    void this.loadImage(url).then((image) => {
      if (this.destroyed) {
        return;
      }
      this.view.cacheImage(assetId, image);
      this.view.applyImage(assetId, image, this.scene.elements);
    });
  }

  beginTextEdit(elementId: string): void {
    const element = this.findElement(elementId);
    if (!element || element.type !== "text" || this.editingTextId) {
      return;
    }
    const node = this.view.node(elementId);
    if (!node) {
      return;
    }

    const autoResize = element.autoResize !== false;
    this.editingTextId = elementId;
    node.visible(false);
    this.view.stage.listening(false);
    this.view.transformer.visible(false);

    const request: TextEditRequest = {
      elementId,
      value: element.text,
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
      angle: element.angle,
      fontSize: element.fontSize,
      lineHeight: element.lineHeight,
      wrapWidth: autoResize
        ? textWrapWidth(this.pageSize, element.x)
        : Math.max(MIN_ELEMENT_DIMENSION, element.width),
      autoResize,
      color: element.strokeColor,
      fontFamily: element.fontFamily,
      zoom: this.camera.scale,
      cameraX: this.camera.x,
      cameraY: this.camera.y,
    };
    this.callbacks.onTextEditRequest(request);
  }

  commitText(elementId: string, value: string): void {
    const element = this.findElement(elementId);
    if (!element || element.type !== "text") {
      this.finishTextEditing();
      return;
    }
    const node = this.view.node(elementId);
    if (!node) {
      this.finishTextEditing();
      return;
    }

    node.visible(true);
    this.view.stage.listening(this.active);
    this.view.transformer.visible(this.active);

    if (value.trim().length === 0) {
      this.removeElement(elementId);
      this.scene.clearSelection();
      this.updateTransformer();
      if (element.text.length > 0) {
        this.commit("text");
      }
      this.finishTextEditing();
      this.switchToSelect();
      return;
    }

    element.text = value;
    element.updatedAt = nowIso();
    const measured = this.view.update(element);
    if (measured) {
      this.applyTextSize(element, measured);
      clampElementToPage(element, this.pageSize);
      this.view.update(element);
    }

    this.scene.setSelection([elementId]);
    this.updateTransformer();
    this.commit("text");
    this.finishTextEditing();
    this.switchToSelect();
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.resizeObserver.disconnect();
    this.view.stage.content.removeEventListener(
      "contextmenu",
      this.handleContextMenu,
    );
    this.view.stage.destroy();
    this.container.style.cursor = "";
  }

  /** Rasterize the current viewport to a small PNG data URL for thumbnails. */
  captureThumbnail(pixelRatio = THUMBNAIL_PIXEL_RATIO): string {
    const transformerWasVisible = this.view.transformer.visible();
    const marqueeWasVisible = this.view.marquee.visible();
    this.view.transformer.visible(false);
    this.view.marquee.visible(false);
    try {
      return this.view.stage.toDataURL({ pixelRatio });
    } finally {
      this.view.transformer.visible(transformerWasVisible);
      this.view.marquee.visible(marqueeWasVisible);
    }
  }

  private finishTextEditing(): void {
    this.editingTextId = null;
    this.view.stage.listening(this.active);
    this.view.transformer.visible(
      this.selectModeActive && this.scene.selection.size > 0,
    );
    this.callbacks.onTextEditRequest(null);
  }

  private attachEvents(): void {
    this.view.stage.on("pointerdown", this.handlePointerDown);
    this.view.stage.on("pointermove", this.handlePointerMove);
    this.view.stage.on("pointerup pointercancel", this.handlePointerUp);
    this.view.stage.on("wheel", this.handleWheel);
    this.view.transformer.on("transformend", this.handleTransformEnd);
    this.view.stage.content.addEventListener(
      "contextmenu",
      this.handleContextMenu,
    );
  }

  private handleNodeDoubleClick(elementId: string): void {
    const element = this.findElement(elementId);
    if (element?.type === "text" && this.tool === "select") {
      this.beginTextEdit(element.id);
    }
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
    const rect = this.view.stage.content.getBoundingClientRect();
    const pointer = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
    const pagePoint = this.screenToPage(pointer);
    let hit: SceneElement | null = null;
    for (let index = this.scene.elements.length - 1; index >= 0; index--) {
      const element = this.scene.elements[index];
      if (hitElement(element, pagePoint)) {
        hit = element;
        break;
      }
    }
    if (hit && !this.scene.selection.has(hit.id)) {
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
    this.pointer.pointerDown(toPointerInput(event));
  };

  private handlePointerMove = (
    event: Konva.KonvaEventObject<PointerEvent>,
  ): void => {
    this.pointer.pointerMove(toPointerInput(event));
  };

  private handlePointerUp = (): void => {
    this.pointer.pointerUp();
  };

  private handleWheel = (event: Konva.KonvaEventObject<WheelEvent>): void => {
    if (this.editingTextId) {
      return;
    }
    this.activateFromPointer();
    event.evt.preventDefault();
    const pointer = this.view.stage.getPointerPosition();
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
    const width = Math.max(MIN_STAGE_DIMENSION, this.container.clientWidth);
    const height = Math.max(MIN_STAGE_DIMENSION, this.container.clientHeight);
    this.view.stage.size({ width, height });
    this.fitPage();
  }

  private handleTransformEnd = (): void => {
    if (this.scene.selection.size === 0) {
      return;
    }
    for (const id of this.scene.selection) {
      const node = this.view.node(id);
      if (node) {
        this.syncElementFromNode(node);
      }
    }
    this.updateTransformer();
    this.view.batchDraw();
    this.commit("resize");
  };

  private handleNodeDragStart(node: Konva.Node): void {
    if (this.tool !== "select") {
      return;
    }
    const id = node.getAttr("elementId") as string;
    if (!this.scene.selection.has(id)) {
      this.selectOnly(id);
    }
    this.callbacks.onTransferHover?.(null);
    const starts = new Map<string, Point>();
    for (const selectedId of this.scene.selection) {
      const selectedNode = this.view.node(selectedId);
      if (selectedNode) {
        starts.set(selectedId, {
          x: selectedNode.x(),
          y: selectedNode.y(),
        });
      }
    }
    this.pointer.beginDrag(id, starts);
  }

  private handleNodeDragMove(node: Konva.Node): void {
    const state = this.pointer.state;
    if (state.mode !== "drag") {
      return;
    }
    const id = node.getAttr("elementId") as string;
    if (id === state.nodeId && this.scene.selection.size > 1) {
      const start = state.start.get(id);
      if (start) {
        const dx = node.x() - start.x;
        const dy = node.y() - start.y;
        for (const [selectedId, position] of state.start) {
          if (selectedId === id) {
            continue;
          }
          this.view.node(selectedId)?.position({
            x: position.x + dx,
            y: position.y + dy,
          });
        }
      }
    }
    this.updateTransferHover();
  }

  private handleNodeDragEnd(_node: Konva.Node): void {
    const state = this.pointer.state;
    if (state.mode !== "drag") {
      return;
    }
    for (const id of this.scene.selection) {
      const selectedNode = this.view.node(id);
      if (selectedNode) {
        this.syncElementFromNode(selectedNode, false);
      }
    }

    const direction = this.transferDirectionForSelection();
    if (direction) {
      const elements = this.scene.selectedElements();
      const accepted =
        this.callbacks.onTransferRequest?.({
          elements: cloneElements(elements),
          direction,
        }) ?? false;
      if (accepted) {
        for (const id of [...this.scene.selection]) {
          this.removeElement(id);
        }
        this.scene.clearSelection();
        this.updateTransformer();
        this.view.batchDraw();
        this.pointer.endDrag();
        this.callbacks.onTransferHover?.(null);
        this.applyCursor();
        return;
      }
    }

    for (const id of this.scene.selection) {
      const element = this.findElement(id);
      if (element) {
        clampElementToPage(element, this.pageSize);
        this.view.update(element);
      }
    }
    this.updateTransformer();
    this.view.batchDraw();
    this.commit("move");
    this.pointer.endDrag();
    this.callbacks.onTransferHover?.(null);
    this.applyCursor();
  }

  private handleNodePointerEnter(node: Konva.Node): void {
    this.hoveredNodeId = node.getAttr("elementId") as string;
    this.applyCursor();
  }

  private handleNodePointerLeave(node: Konva.Node): void {
    const id = node.getAttr("elementId") as string;
    if (this.hoveredNodeId === id) {
      this.hoveredNodeId = null;
    }
    this.applyCursor();
  }

  private updateTransferHover(): void {
    const direction = this.transferDirectionForSelection();
    const state = this.pointer.state;
    const current = state.mode === "drag" ? state.transfer : null;
    if (direction === current) {
      return;
    }
    this.pointer.setTransfer(direction);
    this.callbacks.onTransferHover?.(direction);
  }

  private transferDirectionForSelection(): TransferDirection | null {
    if (this.scene.selection.size === 0) {
      return null;
    }
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    for (const id of this.scene.selection) {
      const node = this.view.node(id);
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

  private startDraw(start: Point, input: PointerInput): DrawState {
    this.scene.clearSelection();
    this.updateTransformer();

    const { element, kind, raw } = createDrawElement(
      this.tool as DrawTool,
      start,
      pointerPressure(input),
    );
    this.scene.add(element);
    this.createNode(element);
    return {
      kind,
      elementId: element.id,
      start,
      last: start,
      ...(raw ? { raw } : {}),
    };
  }

  private updateDraw(state: DrawState, input: PointerInput): void {
    const element = this.findElement(state.elementId);
    if (!element) {
      return;
    }

    if (state.kind === "free" && element.type === "freedraw") {
      const samples = this.freedrawSamples(input);
      if (samples.length === 0) {
        return;
      }
      if (!state.raw) {
        state.raw = [];
      }
      const raw = state.raw;
      appendFreedrawSamples(element, raw, samples);
      state.last = samples[samples.length - 1].point;
      this.view.renderFreedraw(element);
      this.view.batchDraw();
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
      updateLinearBounds(element, state.start, end);
      this.view.update(element);
      this.view.batchDraw();
      return;
    }

    if (
      element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "ellipse"
    ) {
      updateShapeBounds(element, state.start, end);
      this.view.update(element);
      this.view.batchDraw();
    }
  }

  private freedrawSamples(
    input: PointerInput,
  ): { point: Point; pressure: number }[] {
    const primary = this.pagePoint();
    if (!primary) {
      return [];
    }
    const rect = this.view.stage.content.getBoundingClientRect();
    return collectFreedrawSamples({
      primary,
      current: input,
      coalesced: input.getCoalescedEvents?.() ?? [],
      origin: { x: rect.left, y: rect.top },
      toPage: (point) => this.screenToPage(point),
      pageSize: this.pageSize,
    });
  }

  private finishDraw(state: DrawState): void {
    const element = this.findElement(state.elementId);
    if (!element) {
      return;
    }

    if (!isDrawComplete(state, element)) {
      this.removeElement(element.id);
      this.view.batchDraw();
      return;
    }

    if (state.kind === "free" && element.type === "freedraw") {
      this.view.renderFreedraw(element);
      this.view.update(element);
    }
    this.selectOnly(element.id);
    this.commit("create");
    this.returnToSelectAfterCreate();
  }

  /** Create policy: shapes/lines/arrow return to select; freedraw stays. */
  private returnToSelectAfterCreate(): void {
    if (TOOL_META[this.tool].returnsToSelect) {
      this.switchToSelect();
    }
  }

  private switchToSelect(): void {
    this.applyTool("select");
    this.callbacks.onToolChange("select");
  }

  private createTextAt(point: Point): void {
    const element: TextElement = {
      ...createElementBase("text", {
        x: point.x,
        y: point.y,
        width: MIN_ELEMENT_DIMENSION,
        height: elementDefaults.font.size * elementDefaults.font.lineHeight,
        strokeWidth: TEXT_STROKE_WIDTH,
      }),
      type: "text",
      text: "",
      fontFamily: "virgil",
      fontSize: elementDefaults.font.size,
      lineHeight: elementDefaults.font.lineHeight,
      autoResize: true,
    };
    this.scene.add(element);
    this.createNode(element);
    this.beginTextEdit(element.id);
  }

  private showMarquee(start: Point, current: Point): void {
    const rect = rectify(start.x, start.y, current.x, current.y);
    this.view.marquee.setAttrs({ ...rect, visible: true });
    this.view.batchDraw();
  }

  private commitMarquee(start: Point): void {
    this.view.marquee.visible(false);
    this.view.batchDraw();
    const pagePoint = this.pagePoint();
    if (!pagePoint) {
      return;
    }
    const rect = rectify(start.x, start.y, pagePoint.x, pagePoint.y);
    if (rect.width < MARQUEE_DEAD_ZONE && rect.height < MARQUEE_DEAD_ZONE) {
      this.clearSelection();
      return;
    }
    const ids = this.scene.elements
      .filter((element) => rectsIntersect(getElementAABB(element), rect))
      .map((element) => element.id);
    this.setSelection(ids);
  }

  private eraseAtPointer(): boolean {
    const pointer = this.view.stage.getPointerPosition();
    if (!pointer) {
      return false;
    }
    const id = this.view.elementIdUnderPointer(pointer);
    if (!id) {
      return false;
    }
    this.removeElement(id);
    this.view.batchDraw();
    return true;
  }

  private commitErase(): void {
    this.commit("erase");
  }

  /** Binds the interaction machine to this engine's Konva-backed operations. */
  private createInteractionHost(): InteractionHost {
    return {
      tool: () => this.tool,
      isActive: () => this.active,
      isEditingText: () => this.editingTextId !== null,
      pageSize: () => this.pageSize,
      activateFromPointer: () => this.activateFromPointer(),
      screenPointer: () => this.view.stage.getPointerPosition(),
      pagePoint: () => this.pagePoint(),
      hitElementId: (target) => this.view.elementIdAt(target as Konva.Node),
      isTransformerTarget: (target) =>
        this.view.isTransformerTarget(target as Konva.Node),
      selectAt: (elementId, shiftKey) => {
        if (shiftKey) {
          this.toggleSelection(elementId);
        } else if (!this.scene.selection.has(elementId)) {
          this.selectOnly(elementId);
        }
      },
      clearSelection: () => this.clearSelection(),
      beginPan: () => {
        this.container.style.cursor = "grabbing";
      },
      cameraOrigin: () => ({ x: this.camera.x, y: this.camera.y }),
      setCamera: (x, y) => {
        this.camera.x = x;
        this.camera.y = y;
        this.camera.clamp({
          width: this.view.stage.width(),
          height: this.view.stage.height(),
        });
        this.applyCamera();
      },
      endPan: () => this.applyCursor(),
      showMarquee: (start, current) => this.showMarquee(start, current),
      commitMarquee: (start) => this.commitMarquee(start),
      eraseAtPointer: () => this.eraseAtPointer(),
      commitErase: () => this.commitErase(),
      startDraw: (start, input) => this.startDraw(start, input),
      updateDraw: (state, input) => this.updateDraw(state, input),
      finishDraw: (state) => this.finishDraw(state),
      createTextAt: (point) => this.createTextAt(point),
    };
  }

  private notifyZoom(): void {
    this.callbacks.onZoomChange?.(this.getZoomPercent());
  }

  private zoomAtCenter(factor: number): void {
    this.zoomAt(
      { x: this.view.stage.width() / 2, y: this.view.stage.height() / 2 },
      factor,
    );
  }

  private zoomAt(pointer: Point, factor: number): void {
    this.camera.zoomBy(pointer, factor, {
      width: this.view.stage.width(),
      height: this.view.stage.height(),
    });
    this.applyCamera();
    this.view.syncTransformerStyle();
    this.notifyZoom();
  }

  private applyCamera(): void {
    this.view.stage.scale({ x: this.camera.scale, y: this.camera.scale });
    this.view.stage.position({ x: this.camera.x, y: this.camera.y });
    this.view.stage.batchDraw();
  }

  private screenToPage(point: Point): Point {
    return this.camera.screenToPage(point);
  }

  private pagePoint(): Point | null {
    const pointer = this.view.stage.getPointerPosition();
    if (!pointer) {
      return null;
    }
    return this.screenToPage(pointer);
  }

  private viewportPageCenter(): Point {
    return this.screenToPage({
      x: this.view.stage.width() / 2,
      y: this.view.stage.height() / 2,
    });
  }

  private applyTool(tool: Tool): void {
    this.tool = tool;
    this.updateInteractivity();
    this.applyCursor();
  }

  private applyCursor(): void {
    const moving =
      this.tool === "select" &&
      (this.hoveredNodeId !== null || this.pointer.state.mode === "drag");
    this.container.style.cursor = moving ? "move" : TOOL_META[this.tool].cursor;
  }

  private get selectModeActive(): boolean {
    return this.active && this.tool === "select";
  }

  private nodeStyle(): {
    draggable: boolean;
    listening: boolean;
    active: boolean;
  } {
    const meta = TOOL_META[this.tool];
    return {
      draggable: this.active && meta.nodeDraggable,
      listening: this.active && meta.nodeListening,
      active: this.active,
    };
  }

  private updateInteractivity(): void {
    const meta = TOOL_META[this.tool];
    this.view.setStyle(this.nodeStyle());
    this.view.applyNodeInteractivity(meta.nodeListening, meta.nodeDraggable);
    this.view.transformer.visible(
      this.selectModeActive && this.scene.selection.size > 0,
    );
    this.view.transformer.listening(this.selectModeActive);
    this.view.batchDraw();
  }

  private selectOnly(id: string): void {
    this.setSelection([id]);
  }

  private toggleSelection(id: string): void {
    this.scene.toggleSelection(id);
    this.updateTransformer();
  }

  private clearSelection(): void {
    if (this.scene.selection.size === 0) {
      return;
    }
    this.scene.clearSelection();
    this.updateTransformer();
  }

  private setSelection(ids: string[]): void {
    this.scene.setSelection(ids);
    this.updateTransformer();
  }

  private updateTransformer(): void {
    this.view.updateTransformer(this.scene.selection, this.selectModeActive);
  }

  private rebuildNodes(): void {
    this.scene.clearSelection();
    const measured = this.view.rebuild(this.scene.elements);
    for (const element of this.scene.elements) {
      const size = measured.get(element.id);
      if (element.type === "text" && size) {
        this.applyTextSize(element, size);
      }
    }
  }

  private createNode(element: SceneElement): void {
    const measured = this.view.create(element);
    if (measured && element.type === "text") {
      this.applyTextSize(element, measured);
    }
  }

  private applyTextSize(
    element: TextElement,
    measured: { width: number; height: number; wrapped?: boolean },
  ): void {
    element.width = measured.width;
    element.height = measured.height;
    if (measured.wrapped) {
      element.autoResize = false;
    }
  }

  private loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not load image"));
      image.src = url;
    });
  }

  /**
   * Writes a Konva node's transform back onto its element after a
   * transformer resize/rotate -- the remaining node-to-model bridge.
   */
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
      const fixedWidth = element.autoResize === false;
      element.fontSize = Math.max(MIN_FONT_SIZE, element.fontSize * scale);
      if (fixedWidth) {
        element.width = Math.max(MIN_ELEMENT_DIMENSION, element.width * scaleX);
      }
      element.x = center.x - element.width / 2;
      element.y = center.y - element.height / 2;
      element.angle = angle;
      element.updatedAt = nowIso();
      const measured = this.view.update(element);
      if (measured) {
        this.applyTextSize(element, measured);
        element.x = center.x - measured.width / 2;
        element.y = center.y - measured.height / 2;
      }
      if (clampToPage) {
        clampElementToPage(element, this.pageSize);
      }
      this.view.update(element);
      return;
    }

    const oldWidth = Math.max(MIN_ELEMENT_DIMENSION, element.width);
    const oldHeight = Math.max(MIN_ELEMENT_DIMENSION, element.height);
    const width = Math.max(MIN_ELEMENT_DIMENSION, oldWidth * scaleX);
    const height = Math.max(MIN_ELEMENT_DIMENSION, oldHeight * scaleY);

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
      this.view.renderFreedraw(element);
    }

    node.scale({ x: 1, y: 1 });
    node.width(width);
    node.height(height);
    node.offset({ x: width / 2, y: height / 2 });
    node.position({ x: center.x, y: center.y });
    if (clampToPage) {
      clampElementToPage(element, this.pageSize);
    }
    this.view.update(element);
  }

  private removeElement(id: string): void {
    this.scene.remove(id);
    this.view.removeNode(id);
    this.updateTransformer();
  }

  private findElement(id: string): SceneElement | undefined {
    return this.scene.find(id);
  }

  private commit(reason: Parameters<EngineCallbacks["onCommit"]>[1]): void {
    this.callbacks.onCommit(this.scene.snapshot(), reason);
  }
}
