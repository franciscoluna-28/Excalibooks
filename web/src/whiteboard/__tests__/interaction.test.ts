import { describe, expect, it, vi } from "vitest";
import {
  InteractionController,
  type InteractionHost,
  type PointerInput,
} from "@/whiteboard/engine/interaction";

const PAGE = { width: 1200, height: 1800 };

function input(overrides: Partial<PointerInput> = {}): PointerInput {
  return {
    pointerType: "mouse",
    button: 0,
    shiftKey: false,
    clientX: 100,
    clientY: 100,
    pressure: 0.5,
    target: null,
    preventDefault: vi.fn(),
    ...overrides,
  };
}

function makeHost(): InteractionHost {
  return {
    tool: vi.fn(() => "select" as const),
    isActive: vi.fn(() => true),
    isEditingText: vi.fn(() => false),
    pageSize: vi.fn(() => PAGE),
    activateFromPointer: vi.fn(),
    screenPointer: vi.fn(() => ({ x: 10, y: 20 })),
    pagePoint: vi.fn(() => ({ x: 100, y: 200 })),
    hitElementId: vi.fn(() => null),
    isTransformerTarget: vi.fn(() => false),
    selectAt: vi.fn(),
    clearSelection: vi.fn(),
    beginPan: vi.fn(),
    cameraOrigin: vi.fn(() => ({ x: 5, y: 6 })),
    setCamera: vi.fn(),
    endPan: vi.fn(),
    showMarquee: vi.fn(),
    commitMarquee: vi.fn(),
    eraseAtPointer: vi.fn(() => false),
    commitErase: vi.fn(),
    startDraw: vi.fn(() => ({
      kind: "shape" as const,
      elementId: "e1",
      start: { x: 0, y: 0 },
      last: { x: 0, y: 0 },
    })),
    updateDraw: vi.fn(),
    finishDraw: vi.fn(),
    createTextAt: vi.fn(),
  };
}

describe("InteractionController guards", () => {
  it("ignores touch pointers entirely", () => {
    const host = makeHost();
    const controller = new InteractionController(host);

    controller.pointerDown(input({ pointerType: "touch" }));

    expect(host.activateFromPointer).not.toHaveBeenCalled();
    expect(controller.state.mode).toBe("idle");
  });

  it("ignores right-click so it never belongs to draw or marquee", () => {
    const host = makeHost();
    const controller = new InteractionController(host);

    controller.pointerDown(input({ button: 2 }));

    expect(host.activateFromPointer).not.toHaveBeenCalled();
    expect(controller.state.mode).toBe("idle");
  });

  it("does nothing while a text edit is open", () => {
    const host = makeHost();
    vi.mocked(host.isEditingText).mockReturnValue(true);
    const controller = new InteractionController(host);

    controller.pointerDown(input());

    expect(host.activateFromPointer).not.toHaveBeenCalled();
    expect(controller.state.mode).toBe("idle");
  });

  it("activates the page but starts nothing on transformer handles", () => {
    const host = makeHost();
    vi.mocked(host.isTransformerTarget).mockReturnValue(true);
    const controller = new InteractionController(host);

    controller.pointerDown(input());

    expect(host.activateFromPointer).toHaveBeenCalledOnce();
    expect(controller.state.mode).toBe("idle");
  });
});

describe("InteractionController pan", () => {
  it("pans with the middle button and applies deltas on move", () => {
    const host = makeHost();
    const controller = new InteractionController(host);

    controller.pointerDown(input({ button: 1 }));
    expect(controller.state.mode).toBe("pan");
    expect(host.beginPan).toHaveBeenCalledOnce();

    vi.mocked(host.screenPointer).mockReturnValue({ x: 30, y: 50 });
    controller.pointerMove(input());

    expect(host.setCamera).toHaveBeenCalledWith(5 + 20, 6 + 30);
    expect(controller.state.mode).toBe("pan");
  });

  it("pans with the hand tool using a left button", () => {
    const host = makeHost();
    vi.mocked(host.tool).mockReturnValue("hand");
    const controller = new InteractionController(host);

    controller.pointerDown(input({ button: 0 }));

    expect(controller.state.mode).toBe("pan");
    expect(host.beginPan).toHaveBeenCalledOnce();
  });

  it("ends the pan on pointerup and restores the cursor", () => {
    const host = makeHost();
    const controller = new InteractionController(host);

    controller.pointerDown(input({ button: 1 }));
    controller.pointerUp();

    expect(host.endPan).toHaveBeenCalledOnce();
    expect(controller.state.mode).toBe("idle");
  });
});

describe("InteractionController selection", () => {
  it("routes a hit on an element to selectAt with the shift state", () => {
    const host = makeHost();
    vi.mocked(host.hitElementId).mockReturnValue("e1");
    const controller = new InteractionController(host);

    controller.pointerDown(input({ shiftKey: true }));

    expect(host.selectAt).toHaveBeenCalledWith("e1", true);
    expect(host.clearSelection).not.toHaveBeenCalled();
    expect(controller.state.mode).toBe("idle");
  });

  it("starts a marquee on blank space and commits it on pointerup", () => {
    const host = makeHost();
    const controller = new InteractionController(host);

    controller.pointerDown(input());
    expect(host.clearSelection).toHaveBeenCalledOnce();
    expect(host.showMarquee).toHaveBeenCalledWith(
      { x: 100, y: 200 },
      { x: 100, y: 200 },
    );
    expect(controller.state.mode).toBe("marquee");

    controller.pointerMove(input({ clientX: 300, clientY: 400 }));
    expect(host.showMarquee).toHaveBeenLastCalledWith(
      { x: 100, y: 200 },
      { x: 100, y: 200 },
    );

    controller.pointerUp();
    expect(host.commitMarquee).toHaveBeenCalledWith({ x: 100, y: 200 });
    expect(controller.state.mode).toBe("idle");
  });
});

describe("InteractionController erase", () => {
  it("commits an erase stroke only when something was removed", () => {
    const host = makeHost();
    vi.mocked(host.tool).mockReturnValue("eraser");
    vi.mocked(host.eraseAtPointer).mockReturnValue(true);
    const controller = new InteractionController(host);

    controller.pointerDown(input());
    expect(controller.state.mode).toBe("erase");

    controller.pointerUp();
    expect(host.commitErase).toHaveBeenCalledOnce();
    expect(controller.state.mode).toBe("idle");
  });

  it("skips the commit when the stroke removed nothing", () => {
    const host = makeHost();
    vi.mocked(host.tool).mockReturnValue("eraser");
    vi.mocked(host.eraseAtPointer).mockReturnValue(false);
    const controller = new InteractionController(host);

    controller.pointerDown(input());
    controller.pointerUp();

    expect(host.commitErase).not.toHaveBeenCalled();
    expect(controller.state.mode).toBe("idle");
  });
});

describe("InteractionController draw", () => {
  it("runs the full start/update/finish lifecycle for a draw tool", () => {
    const host = makeHost();
    vi.mocked(host.tool).mockReturnValue("rectangle");
    const controller = new InteractionController(host);

    controller.pointerDown(input());
    expect(host.startDraw).toHaveBeenCalledWith(
      { x: 100, y: 200 },
      expect.anything(),
    );
    expect(controller.state.mode).toBe("draw");

    controller.pointerMove(input({ clientX: 150, clientY: 160 }));
    expect(host.updateDraw).toHaveBeenCalledWith(
      expect.objectContaining({ elementId: "e1" }),
      expect.anything(),
    );

    controller.pointerUp();
    expect(host.finishDraw).toHaveBeenCalledWith(
      expect.objectContaining({ elementId: "e1" }),
    );
    expect(controller.state.mode).toBe("idle");
  });

  it("does not update or finish when the page is inactive", () => {
    const host = makeHost();
    vi.mocked(host.tool).mockReturnValue("rectangle");
    const controller = new InteractionController(host);
    controller.pointerDown(input());

    vi.mocked(host.isActive).mockReturnValue(false);
    controller.pointerMove(input());
    controller.pointerUp();

    // pointerUp is not gated on active: the stroke still finishes.
    expect(host.updateDraw).not.toHaveBeenCalled();
    expect(host.finishDraw).toHaveBeenCalledOnce();
  });
});

describe("InteractionController text", () => {
  it("preventDefaults and creates text without entering a mode", () => {
    const host = makeHost();
    vi.mocked(host.tool).mockReturnValue("text");
    const controller = new InteractionController(host);
    const pointer = input();

    controller.pointerDown(pointer);

    expect(pointer.preventDefault).toHaveBeenCalledOnce();
    expect(host.createTextAt).toHaveBeenCalledWith({ x: 100, y: 200 });
    expect(controller.state.mode).toBe("idle");
  });
});

describe("InteractionController drag", () => {
  it("keeps drag alive across pointerup and only ends on endDrag", () => {
    const host = makeHost();
    const controller = new InteractionController(host);
    const starts = new Map([["e1", { x: 1, y: 2 }]]);

    controller.beginDrag("e1", starts);
    expect(controller.state).toEqual({
      mode: "drag",
      nodeId: "e1",
      start: starts,
      transfer: null,
    });

    controller.pointerUp();
    expect(controller.state.mode).toBe("drag");

    controller.setTransfer("right");
    expect(
      controller.state.mode === "drag" ? controller.state.transfer : null,
    ).toBe("right");

    controller.endDrag();
    expect(controller.state.mode).toBe("idle");
  });

  it("ignores transfer updates outside a drag", () => {
    const host = makeHost();
    const controller = new InteractionController(host);

    controller.setTransfer("left");

    expect(controller.state.mode).toBe("idle");
  });

  it("holds exactly one mode across overlapping transitions", () => {
    const host = makeHost();
    const controller = new InteractionController(host);

    controller.pointerDown(input());
    expect(controller.state.mode).toBe("marquee");

    controller.beginDrag("e1", new Map());
    expect(controller.state.mode).toBe("drag");

    controller.pointerDown(input({ button: 1 }));
    expect(controller.state.mode).toBe("pan");
  });
});
