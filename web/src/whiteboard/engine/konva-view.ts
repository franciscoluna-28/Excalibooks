import Konva from "konva";

import { APP_DEFAULTS } from "../defaults";
import { clamp, MIN_ELEMENT_DIMENSION, radToDeg } from "../geometry";
import {
  drawRoughDrawable,
  getLinearDrawables,
  getShapeDrawable,
  type RoughContext,
} from "../rough";
import type {
  FreedrawElement,
  ImageElement,
  LinearElement,
  PageSize,
  SceneElement,
  ShapeElement,
  TextElement,
} from "../types";
import type { Camera } from "./camera";
import { freedrawOutline } from "./freedraw-outline";

const { transformer: transformerDefaults } = APP_DEFAULTS;

export const MIN_STAGE_DIMENSION = 1;
export const MAX_TEXT_WIDTH = 800;
const MIN_HIT_STROKE_WIDTH = 14;
const FREEDRAW_HIT_STROKE_WIDTH = 24;
const MIN_TRANSFORM_BOX_SIZE = 4;
const ROTATION_EPSILON = 1e-4;
const MARQUEE_DASH = [4, 4];
const MARQUEE_FILL = "rgba(105, 101, 219, 0.08)";
const TRANSPARENT_PIXEL_SIZE = 1;
const SELECTION_OUTLINE_STROKE_WIDTH = 1;
const KONVA_SHAPE_STROKE_WIDTH = 1;
const HIT_STROKE_WIDTH_MULTIPLIER = 4;
const NO_KONVA_STROKE_WIDTH = 0;
export const THUMBNAIL_PIXEL_RATIO = 0.25;

/** Per-tool node interactivity applied when nodes are created. */
export interface NodeStyle {
  draggable: boolean;
  listening: boolean;
  /** Text nodes listen whenever the page is active, whatever the tool. */
  active: boolean;
}

export interface MeasuredSize {
  width: number;
  height: number;
  wrapped?: boolean;
}

export interface KonvaNodeEvents {
  dragStart(node: Konva.Node): void;
  dragMove(node: Konva.Node): void;
  dragEnd(node: Konva.Node): void;
  pointerEnter(node: Konva.Node): void;
  pointerLeave(node: Konva.Node): void;
  doubleClick(elementId: string): void;
}

export interface KonvaViewOptions {
  container: HTMLDivElement;
  pageSize: PageSize;
  background: string;
  camera: Camera;
  events: KonvaNodeEvents;
}

const TRANSPARENT_PIXEL = (() => {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = TRANSPARENT_PIXEL_SIZE;
  canvas.height = TRANSPARENT_PIXEL_SIZE;
  return canvas;
})();

export function fontFamily(font: TextElement["fontFamily"]): string {
  if (font === "sans") {
    return "Inter, system-ui, sans-serif";
  }
  if (font === "mono") {
    return "ui-monospace, SFMono-Regular, Menlo, monospace";
  }
  return APP_DEFAULTS.element.font.family;
}

export function textWrapWidth(pageSize: PageSize, x: number): number {
  return Math.max(
    MIN_ELEMENT_DIMENSION,
    Math.min(MAX_TEXT_WIDTH, pageSize.width - x),
  );
}

/**
 * Owns the whole Konva scene graph: stage, layers, element nodes,
 * selection transformer, marquee and the image cache. It renders what a
 * {@link SceneDocument} holds but never mutates document state — the one
 * exception is reporting measured text size back through `create`.
 */
export class KonvaView {
  readonly stage: Konva.Stage;
  readonly layer: Konva.Layer;
  readonly transformer: Konva.Transformer;
  readonly marquee: Konva.Rect;

  private readonly content: Konva.Group;
  private readonly nodes = new Map<string, Konva.Node>();
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly events: KonvaNodeEvents;
  private readonly camera: Camera;
  private readonly pageSize: PageSize;
  private style: NodeStyle = {
    draggable: false,
    listening: false,
    active: false,
  };

  constructor(options: KonvaViewOptions) {
    this.camera = options.camera;
    this.pageSize = options.pageSize;
    this.events = options.events;

    this.stage = new Konva.Stage({
      container: options.container,
      width: Math.max(MIN_STAGE_DIMENSION, options.container.clientWidth),
      height: Math.max(MIN_STAGE_DIMENSION, options.container.clientHeight),
    });
    this.layer = new Konva.Layer();
    this.content = new Konva.Group();
    const backgroundRect = new Konva.Rect({
      x: 0,
      y: 0,
      width: this.pageSize.width,
      height: this.pageSize.height,
      fill: options.background,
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
          transformerDefaults.handleHitSize / this.camera.scale,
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
      strokeWidth: SELECTION_OUTLINE_STROKE_WIDTH,
      dash: [...MARQUEE_DASH],
      fill: MARQUEE_FILL,
      visible: false,
      listening: false,
    });

    this.layer.add(backgroundRect);
    this.layer.add(this.content);
    this.layer.add(this.transformer);
    this.layer.add(this.marquee);
    this.stage.add(this.layer);
  }

  destroy(): void {
    this.stage.destroy();
  }

  resize(width: number, height: number): void {
    this.stage.size({ width, height });
  }

  batchDraw(): void {
    this.layer.batchDraw();
  }

  applyCamera(camera: Camera): void {
    this.stage.scale({ x: camera.scale, y: camera.scale });
    this.stage.position({ x: camera.x, y: camera.y });
    this.stage.batchDraw();
  }

  setStyle(style: NodeStyle): void {
    this.style = style;
  }

  node(id: string): Konva.Node | undefined {
    return this.nodes.get(id);
  }

  /** Rebuilds every node from the scene; callers clear selection first. */
  rebuild(elements: readonly SceneElement[]): Map<string, MeasuredSize> {
    this.content.destroyChildren();
    this.nodes.clear();
    this.transformer.nodes([]);
    const measured = new Map<string, MeasuredSize>();
    for (const element of elements) {
      const size = this.create(element);
      if (size) {
        measured.set(element.id, size);
      }
    }
    this.layer.batchDraw();
    return measured;
  }

  /**
   * Creates the Konva node for an element. For text the node measures its
   * own size; the returned dimensions must be written back to the element
   * by the caller (the engine), keeping measurement out of the document.
   */
  create(element: SceneElement): MeasuredSize | null {
    const style = this.style;
    let node: Konva.Node;
    let measured: MeasuredSize | null = null;
    const common = {
      id: element.id,
      x: element.x + element.width / 2,
      y: element.y + element.height / 2,
      offsetX: element.width / 2,
      offsetY: element.height / 2,
      rotation: radToDeg(element.angle),
      draggable: style.draggable,
      listening: style.listening,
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
        strokeWidth: KONVA_SHAPE_STROKE_WIDTH,
        hitStrokeWidth: Math.max(
          MIN_HIT_STROKE_WIDTH,
          element.strokeWidth * HIT_STROKE_WIDTH_MULTIPLIER,
        ),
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
        hitStrokeWidth: Math.max(
          MIN_HIT_STROKE_WIDTH,
          element.strokeWidth * HIT_STROKE_WIDTH_MULTIPLIER,
        ),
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
        points: freedrawOutline(element),
        closed: true,
        fill: element.strokeColor,
        fillEnabled: true,
        stroke: element.strokeColor,
        strokeEnabled: true,
        strokeWidth: NO_KONVA_STROKE_WIDTH,
        lineJoin: "round",
        lineCap: "round",
        tension: 0,
        hitStrokeWidth: Math.max(
          FREEDRAW_HIT_STROKE_WIDTH,
          element.strokeWidth * HIT_STROKE_WIDTH_MULTIPLIER,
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
      const textElement = element;
      node = new Konva.Text({
        ...common,
        text: textElement.text || " ",
        fontFamily: fontFamily(textElement.fontFamily),
        fontSize: textElement.fontSize,
        lineHeight: textElement.lineHeight,
        fill: textElement.strokeColor,
        wrap: "none",
        listening: style.active,
      });
      measured = this.layoutTextNode(node as Konva.Text, textElement);
    } else {
      const imageElement = element as ImageElement;
      node = new Konva.Image({
        ...common,
        image:
          this.images.get(imageElement.assetId) ??
          (TRANSPARENT_PIXEL as unknown as HTMLCanvasElement),
        width: imageElement.width,
        height: imageElement.height,
      });
    }

    this.nodes.set(element.id, node);
    this.content.add(node as Konva.Shape);
    this.attachNodeEvents(node);
    return measured;
  }

  update(element: SceneElement): MeasuredSize | null {
    const node = this.nodes.get(element.id);
    if (!node) {
      this.create(element);
      return null;
    }
    node.setAttr("element", element);
    if (element.type === "text") {
      const measured = this.layoutTextNode(node as Konva.Text, element);
      this.layer.batchDraw();
      return measured;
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
      const image = this.images.get(element.assetId);
      if (image) {
        imageNode.image(image);
      }
    }
    this.layer.batchDraw();
    return null;
  }

  private layoutTextNode(node: Konva.Text, element: TextElement): MeasuredSize {
    node.text(element.text || " ");
    node.fontFamily(fontFamily(element.fontFamily));
    node.fontSize(element.fontSize);
    node.lineHeight(element.lineHeight);
    node.fill(element.strokeColor);
    node.setAttr("width", undefined);
    node.setAttr("height", undefined);
    node.wrap("none");

    const naturalWidth = Math.max(MIN_ELEMENT_DIMENSION, node.width());
    const fixedWidth = element.autoResize === false;
    const limit = fixedWidth
      ? Math.max(MIN_ELEMENT_DIMENSION, element.width)
      : textWrapWidth(this.pageSize, element.x);
    const wrapped = fixedWidth || naturalWidth > limit;
    const width = wrapped ? limit : naturalWidth;
    node.wrap(wrapped ? "word" : "none");
    node.width(width);

    const height = Math.max(MIN_ELEMENT_DIMENSION, node.height());
    node.offset({ x: width / 2, y: height / 2 });
    node.position({
      x: element.x + width / 2,
      y: element.y + height / 2,
    });
    node.rotation(radToDeg(element.angle));
    return { width, height, wrapped };
  }

  removeNode(id: string): void {
    const node = this.nodes.get(id);
    if (node) {
      node.destroy();
      this.nodes.delete(id);
    }
  }

  renderFreedraw(element: FreedrawElement): void {
    const node = this.nodes.get(element.id) as Konva.Line | undefined;
    if (!node) {
      return;
    }
    node.points(freedrawOutline(element));
    node.closed(true);
    node.fill(element.strokeColor);
    node.fillEnabled(true);
    node.strokeEnabled(true);
    node.strokeWidth(NO_KONVA_STROKE_WIDTH);
    node.position({
      x: element.x + element.width / 2,
      y: element.y + element.height / 2,
    });
    node.offset({
      x: element.width / 2,
      y: element.height / 2,
    });
  }

  hasImage(assetId: string): boolean {
    return this.images.has(assetId);
  }

  image(assetId: string): HTMLImageElement | undefined {
    return this.images.get(assetId);
  }

  cacheImage(assetId: string, image: HTMLImageElement): void {
    this.images.set(assetId, image);
  }

  applyImage(
    assetId: string,
    image: HTMLImageElement,
    elements: readonly SceneElement[],
  ): void {
    for (const element of elements) {
      if (element.type === "image" && element.assetId === assetId) {
        const node = this.nodes.get(element.id) as Konva.Image | undefined;
        node?.image(image);
      }
    }
    this.layer.batchDraw();
  }

  /** Replaces the transformer's targets and refreshes its chrome. */
  updateTransformer(
    selection: Iterable<string>,
    selectModeActive: boolean,
  ): void {
    const selected = [...selection]
      .map((id) => this.nodes.get(id))
      .filter((node): node is Konva.Node => Boolean(node));
    this.transformer.nodes(selected);
    this.syncTransformerStyle();
    this.transformer.visible(selectModeActive && selected.length > 0);
    this.layer.batchDraw();
  }

  syncTransformerStyle(): void {
    const scale = this.camera.scale;
    const selected = this.transformer.nodes().map((node) => {
      const element = node.getAttr("element") as SceneElement | undefined;
      return element;
    });
    const imageOnly = selected.length === 1 && selected[0]?.type === "image";
    const padding = imageOnly ? 0 : transformerDefaults.padding / scale;
    const textOnly = selected.length === 1 && selected[0]?.type === "text";

    this.transformer.enabledAnchors(
      textOnly
        ? ["top-left", "top-right", "bottom-left", "bottom-right"]
        : [
            "top-left",
            "top-center",
            "top-right",
            "middle-right",
            "bottom-right",
            "bottom-center",
            "bottom-left",
            "middle-left",
          ],
    );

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

  applyNodeInteractivity(listening: boolean, draggable: boolean): void {
    for (const node of this.nodes.values()) {
      node.listening(listening);
      node.draggable(draggable);
    }
  }

  elementIdAt(target: Konva.Node): string | null {
    let current: Konva.Node | null = target;
    while (current && current !== this.stage) {
      const id = current.getAttr("elementId");
      if (id) {
        return id as string;
      }
      current = current.getParent();
    }
    return null;
  }

  elementIdUnderPointer(pointer: { x: number; y: number }): string | null {
    const target = this.stage.getIntersection(pointer);
    return target ? this.elementIdAt(target) : null;
  }

  isTransformerTarget(target: Konva.Node): boolean {
    let current: Konva.Node | null = target;
    while (current) {
      if (current === this.transformer) {
        return true;
      }
      current = current.getParent();
    }
    return false;
  }

  /** Rasterize the viewport to a small PNG data URL for thumbnails. */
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

  private attachNodeEvents(node: Konva.Node): void {
    node.on("pointerenter", () => this.events.pointerEnter(node));
    node.on("pointerleave", () => this.events.pointerLeave(node));
    node.on("dragstart", () => this.events.dragStart(node));
    node.on("dragmove", () => this.events.dragMove(node));
    node.on("dragend", () => this.events.dragEnd(node));
    node.on("dblclick dbltap", () => {
      const id = node.getAttr("elementId") as string | undefined;
      if (id) {
        this.events.doubleClick(id);
      }
    });
  }

  private clampTransformerBox(oldBox: Konva.Box, newBox: Konva.Box): Konva.Box {
    const topLeft = this.camera.pageToScreen({ x: 0, y: 0 });
    const bottomRight = this.camera.pageToScreen({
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
}
