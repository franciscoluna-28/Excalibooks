import { clampPointToPage } from "../geometry";
import type { PageSize, Point, Tool, TransferDirection } from "../types";
import type { DrawState } from "./draw-session";
import { TOOL_META } from "./tools";

// PointerEvent.button codes: primary is 0; auxiliary/middle is 1.
const PRIMARY_POINTER_BUTTON = 0;
const MIDDLE_POINTER_BUTTON = 1;

/**
 * The single active pointer interaction. A discriminated union makes
 * "exactly one interaction at a time" structural: pan, marquee, draw,
 * erase and node-drag cannot overlap.
 */
export type Interaction =
  | { mode: "idle" }
  | { mode: "pan"; pointer: Point; camera: Point }
  | { mode: "marquee"; start: Point }
  | { mode: "draw"; state: DrawState }
  | { mode: "erase"; changed: boolean }
  | {
      mode: "drag";
      nodeId: string;
      start: Map<string, Point>;
      transfer: TransferDirection | null;
    };

/** Konva-free pointer event data; the engine adapts `KonvaEventObject`. */
export interface PointerInput {
  pointerType: string;
  button: number;
  shiftKey: boolean;
  clientX: number;
  clientY: number;
  pressure: number;
  /** Opaque event target — the host resolves it to an element or transformer. */
  target: unknown;
  preventDefault(): void;
  getCoalescedEvents?(): {
    clientX: number;
    clientY: number;
    pressure: number;
  }[];
}

/**
 * Everything the interaction machine needs from the engine. The engine
 * supplies a host object; tests supply a fake — the machine itself stays
 * Konva-free and node-testable.
 */
export interface InteractionHost {
  tool(): Tool;
  isActive(): boolean;
  isEditingText(): boolean;
  pageSize(): PageSize;

  activateFromPointer(): void;
  screenPointer(): Point | null;
  pagePoint(): Point | null;
  hitElementId(target: unknown): string | null;
  isTransformerTarget(target: unknown): boolean;
  selectAt(elementId: string, shiftKey: boolean): void;
  clearSelection(): void;

  beginPan(): void;
  cameraOrigin(): Point;
  setCamera(x: number, y: number): void;
  endPan(): void;

  showMarquee(start: Point, current: Point): void;
  commitMarquee(start: Point): void;

  eraseAtPointer(): boolean;
  commitErase(): void;

  startDraw(start: Point, input: PointerInput): DrawState;
  updateDraw(state: DrawState, input: PointerInput): void;
  finishDraw(state: DrawState): void;
  createTextAt(point: Point): void;
}

/**
 * Owns the current {@link Interaction} and drives its transitions from
 * plain pointer input. Konva event plumbing and element/node work stay on
 * the engine side of the host interface.
 */
export class InteractionController {
  private current: Interaction = { mode: "idle" };

  constructor(private readonly host: InteractionHost) {}

  get state(): Interaction {
    return this.current;
  }

  pointerDown(input: PointerInput): void {
    if (this.host.isEditingText()) {
      return;
    }
    // Right-click (and other extra buttons) belong to the context menu:
    // never draw, erase or start a marquee with them.
    if (input.pointerType === "touch") {
      return;
    }
    if (
      input.button !== PRIMARY_POINTER_BUTTON &&
      input.button !== MIDDLE_POINTER_BUTTON
    ) {
      return;
    }
    this.host.activateFromPointer();
    if (this.host.isTransformerTarget(input.target)) {
      return;
    }

    const pageSize = this.host.pageSize();

    if (input.button === MIDDLE_POINTER_BUTTON || this.host.tool() === "hand") {
      const pointer = this.host.screenPointer();
      if (!pointer) {
        return;
      }
      this.current = { mode: "pan", pointer, camera: this.host.cameraOrigin() };
      this.host.beginPan();
      return;
    }

    const pagePoint = this.host.pagePoint();
    if (!pagePoint) {
      return;
    }

    const tool = this.host.tool();

    if (tool === "select") {
      const elementId = this.host.hitElementId(input.target);
      if (elementId) {
        this.host.selectAt(elementId, input.shiftKey);
        return;
      }
      this.host.clearSelection();
      const start = clampPointToPage(pagePoint, pageSize);
      this.current = { mode: "marquee", start };
      this.host.showMarquee(start, start);
      return;
    }

    if (tool === "eraser") {
      this.current = { mode: "erase", changed: this.host.eraseAtPointer() };
      return;
    }

    if (tool === "text") {
      input.preventDefault();
      this.host.createTextAt(clampPointToPage(pagePoint, pageSize));
      return;
    }

    if (TOOL_META[tool].draws) {
      const start = clampPointToPage(pagePoint, pageSize);
      this.current = { mode: "draw", state: this.host.startDraw(start, input) };
    }
  }

  pointerMove(input: PointerInput): void {
    if (!this.host.isActive()) {
      return;
    }
    switch (this.current.mode) {
      case "pan": {
        const pointer = this.host.screenPointer();
        if (!pointer) {
          return;
        }
        const { pointer: start, camera } = this.current;
        this.host.setCamera(
          camera.x + (pointer.x - start.x),
          camera.y + (pointer.y - start.y),
        );
        return;
      }
      case "marquee": {
        const pagePoint = this.host.pagePoint();
        if (!pagePoint) {
          return;
        }
        this.host.showMarquee(this.current.start, pagePoint);
        return;
      }
      case "erase": {
        const changed = this.host.eraseAtPointer();
        this.current = {
          mode: "erase",
          changed: this.current.changed || changed,
        };
        return;
      }
      case "draw":
        this.host.updateDraw(this.current.state, input);
        return;
      default:
        return;
    }
  }

  pointerUp(): void {
    switch (this.current.mode) {
      case "pan":
        this.current = { mode: "idle" };
        this.host.endPan();
        return;
      case "marquee": {
        const { start } = this.current;
        this.current = { mode: "idle" };
        this.host.commitMarquee(start);
        return;
      }
      case "erase": {
        const { changed } = this.current;
        this.current = { mode: "idle" };
        if (changed) {
          this.host.commitErase();
        }
        return;
      }
      case "draw": {
        const { state } = this.current;
        this.current = { mode: "idle" };
        this.host.finishDraw(state);
        return;
      }
      default:
        // "drag" ends from Konva's dragend, not from pointerup.
        return;
    }
  }

  /** Node drag starts come from Konva drag events, bridged by the engine. */
  beginDrag(nodeId: string, start: Map<string, Point>): void {
    this.current = { mode: "drag", nodeId, start, transfer: null };
  }

  setTransfer(transfer: TransferDirection | null): void {
    if (this.current.mode === "drag") {
      this.current = { ...this.current, transfer };
    }
  }

  endDrag(): void {
    if (this.current.mode === "drag") {
      this.current = { mode: "idle" };
    }
  }
}
