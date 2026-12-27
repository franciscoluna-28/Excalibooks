import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { KonvaView } from "@/whiteboard/engine/konva-view";

const SAMPLE_PHOTO = readFileSync(
  join(__dirname, "fixtures", "sample-photo.jpg"),
);
const THUMB = `data:image/jpeg;base64,${SAMPLE_PHOTO.toString("base64")}`;

type VisibilityMock = {
  visible: (value?: boolean) => boolean;
};

function visibility(initial: boolean): VisibilityMock {
  let current = initial;
  return {
    visible(value?: boolean) {
      if (value !== undefined) {
        current = value;
      }
      return current;
    },
  };
}

function fakeView(options?: { toDataURL?: ReturnType<typeof vi.fn> }) {
  const transformer = visibility(true);
  const marquee = visibility(false);
  const toDataURL = options?.toDataURL ?? vi.fn(() => THUMB);

  const view = {
    transformer,
    marquee,
    stage: { toDataURL },
    captureThumbnail: KonvaView.prototype.captureThumbnail,
  };

  return { view, transformer, marquee, toDataURL };
}

describe("KonvaView.captureThumbnail", () => {
  it("returns the real sample photo as a jpeg data URL at the default pixel ratio", () => {
    const { view, toDataURL } = fakeView();

    const thumb = view.captureThumbnail();

    expect(thumb).toBe(THUMB);
    expect(thumb.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(thumb.length).toBeGreaterThan(100_000);
    expect(toDataURL).toHaveBeenCalledWith({ pixelRatio: 0.25 });
  });

  it("honors an explicit pixel ratio", () => {
    const { view, toDataURL } = fakeView();

    view.captureThumbnail(0.5);

    expect(toDataURL).toHaveBeenCalledWith({ pixelRatio: 0.5 });
  });

  it("hides selection UI while capturing and restores it after", () => {
    const { view, transformer, marquee } = fakeView({
      toDataURL: vi.fn(() => {
        expect(transformer.visible()).toBe(false);
        expect(marquee.visible()).toBe(false);
        return THUMB;
      }),
    });

    view.captureThumbnail();

    expect(transformer.visible()).toBe(true);
    expect(marquee.visible()).toBe(false);
  });

  it("restores prior visibility even when toDataURL throws", () => {
    const { view, transformer, marquee } = fakeView({
      toDataURL: vi.fn(() => {
        throw new Error("canvas exploded");
      }),
    });

    expect(() => view.captureThumbnail()).toThrow("canvas exploded");
    expect(transformer.visible()).toBe(true);
    expect(marquee.visible()).toBe(false);
  });

  it("restores transformer hidden state that was already hidden", () => {
    const { view, transformer } = fakeView();
    transformer.visible(false);

    view.captureThumbnail();

    expect(transformer.visible()).toBe(false);
  });
});
