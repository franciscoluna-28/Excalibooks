import { describe, expect, it } from "vitest";

import { createElementBase, createPageDoc } from "@/whiteboard/defaults";
import { renderPageToSvg } from "@/whiteboard/svg";
import type {
  FreedrawElement,
  SceneElement,
  ShapeElement,
  TextElement,
} from "@/whiteboard/types";

function rectangle(overrides: Partial<ShapeElement> = {}): ShapeElement {
  return {
    ...createElementBase("rectangle", { x: 10, y: 20, width: 100, height: 60 }),
    type: "rectangle",
    radius: 4,
    ...overrides,
  };
}

describe("renderPageToSvg", () => {
  it("renders an empty page shell", async () => {
    const page = createPageDoc("book", 1);
    const svg = await renderPageToSvg(page);

    expect(svg).toContain("<svg");
    expect(svg).toContain(
      `viewBox="0 0 ${page.size.width} ${page.size.height}"`,
    );
    expect(svg).toContain('width="100%"');
    expect(svg).toContain('height="100%"');
    expect(svg).toContain("</svg>");
  });

  it("renders a rectangle path", async () => {
    const page = createPageDoc("book", 1, {
      elements: [rectangle()],
    });
    const svg = await renderPageToSvg(page);

    expect(svg).toContain("<path");
    expect(svg).toContain("d=");
  });

  it("renders text content escaped", async () => {
    const text: TextElement = {
      ...createElementBase("text", { x: 5, y: 5, width: 40, height: 24 }),
      type: "text",
      text: "Hello <World> & Co",
      fontFamily: "virgil",
      fontSize: 20,
      lineHeight: 1.25,
    };
    const page = createPageDoc("book", 1, { elements: [text] });
    const svg = await renderPageToSvg(page);

    expect(svg).toContain("Hello &lt;World&gt; &amp; Co");
    expect(svg).not.toContain("<World>");
  });

  it("renders freedraw as a filled path", async () => {
    const freedraw: FreedrawElement = {
      ...createElementBase("freedraw", { x: 0, y: 0, width: 50, height: 50 }),
      type: "freedraw",
      points: [
        { x: 0, y: 0, pressure: 0.5 },
        { x: 20, y: 10, pressure: 0.6 },
        { x: 40, y: 30, pressure: 0.7 },
      ],
      simulatePressure: true,
      strokeWidth: 2,
    };
    const page = createPageDoc("book", 1, { elements: [freedraw] });
    const svg = await renderPageToSvg(page);

    expect(svg).toContain("<path");
    expect(svg).toContain("Z");
  });

  it("uses placeholder when image asset cannot be resolved", async () => {
    const image = {
      ...createElementBase("image", { x: 0, y: 0, width: 80, height: 60 }),
      type: "image" as const,
      assetId: "missing-asset",
      naturalWidth: 80,
      naturalHeight: 60,
    };
    const page = createPageDoc("book", 1, {
      elements: [image as SceneElement],
    });
    const svg = await renderPageToSvg(page, {
      resolveAsset: async () => null,
    });

    expect(svg).toContain("<rect");
    expect(svg).not.toContain('href="data:');
  });

  it("embeds resolved image data urls", async () => {
    const image = {
      ...createElementBase("image", { x: 0, y: 0, width: 80, height: 60 }),
      type: "image" as const,
      assetId: "asset-1",
      naturalWidth: 80,
      naturalHeight: 60,
    };
    const page = createPageDoc("book", 1, {
      elements: [image as SceneElement],
    });
    const svg = await renderPageToSvg(page, {
      resolveAsset: async () => "data:image/png;base64,AAAA",
    });

    expect(svg).toContain('href="data:image/png;base64,AAAA"');
  });
});
