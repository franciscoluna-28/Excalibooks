import { describe, expect, it, vi } from "vitest";

import { WhiteboardEngine } from "@/whiteboard/engine";

describe("WhiteboardEngine image insertion", () => {
  it("does not touch the view if the engine is destroyed while loading", async () => {
    let resolveImage!: (image: HTMLImageElement) => void;
    const imageLoading = new Promise<HTMLImageElement>((resolve) => {
      resolveImage = resolve;
    });
    const cacheImage = vi.fn();
    const engine = Object.assign(Object.create(WhiteboardEngine.prototype), {
      destroyed: false,
      loadImage: () => imageLoading,
      view: { cacheImage },
    }) as {
      destroyed: boolean;
      insertImage: (input: {
        assetId: string;
        url: string;
        width: number;
        height: number;
      }) => Promise<void>;
    };

    const insertion = engine.insertImage({
      assetId: "asset",
      url: "blob:image",
      width: 100,
      height: 100,
    });
    engine.destroyed = true;
    resolveImage({} as HTMLImageElement);
    await insertion;

    expect(cacheImage).not.toHaveBeenCalled();
  });
});
