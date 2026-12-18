import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createElementBase, createPageDoc } from "@/whiteboard/defaults";
import { renderPageToSvg } from "@/whiteboard/svg";
import type {
  FreedrawElement,
  SceneElement,
  ShapeElement,
  TextElement,
} from "@/whiteboard/types";

const SAMPLE_PHOTO_PATH = join(__dirname, "fixtures", "sample-photo.jpg");
const SAMPLE_PHOTO = readFileSync(SAMPLE_PHOTO_PATH);
const SAMPLE_PHOTO_DATA_URL = `data:image/jpeg;base64,${SAMPLE_PHOTO.toString("base64")}`;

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

  it("embeds the real sample photo as a jpeg data url", async () => {
    expect(SAMPLE_PHOTO.length).toBeGreaterThan(100_000);

    const image = {
      ...createElementBase("image", { x: 40, y: 60, width: 320, height: 240 }),
      type: "image" as const,
      assetId: "sample-photo",
      naturalWidth: 320,
      naturalHeight: 240,
    };
    const page = createPageDoc("book", 1, {
      elements: [image as SceneElement],
    });

    const svg = await renderPageToSvg(page, {
      resolveAsset: async (assetId) =>
        assetId === "sample-photo" ? SAMPLE_PHOTO_DATA_URL : null,
    });

    expect(svg).toContain('href="data:image/jpeg;base64,');
    expect(svg).toContain(SAMPLE_PHOTO_DATA_URL);
    expect(svg).not.toContain("#e5e5e5");
    expect(svg).toContain('preserveAspectRatio="none"');
  });

  it("embeds the real photo for every image element sharing its asset", async () => {
    // Keep this payload small: three full-size photos would exceed
    // MAX_SVG_BYTES and hit the placeholder fallback (covered below).
    const tinyJpeg =
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGcP//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAQUCf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQMBAT8Bf//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQIBAT8Bf//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEABj8Cf//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAT8hf//Z";
    const makeImage = (x: number, y: number) =>
      ({
        ...createElementBase("image", { x, y, width: 100, height: 80 }),
        type: "image" as const,
        assetId: "sample-photo",
        naturalWidth: 100,
        naturalHeight: 80,
      }) satisfies SceneElement;

    const page = createPageDoc("book", 1, {
      elements: [makeImage(0, 0), makeImage(200, 0), makeImage(400, 0)],
    });

    let resolveCalls = 0;
    const svg = await renderPageToSvg(page, {
      resolveAsset: async () => {
        resolveCalls += 1;
        return tinyJpeg;
      },
    });

    expect(resolveCalls).toBe(1);
    expect(svg.split(tinyJpeg).length - 1).toBe(3);
  });

  it("falls back to placeholders when real photos exceed the size budget", async () => {
    // One full photo is under the limit; force overflow with extra copies.
    const elements = Array.from(
      { length: 4 },
      (_, index) =>
        ({
          ...createElementBase("image", {
            x: index * 10,
            y: 0,
            width: 50,
            height: 50,
          }),
          type: "image" as const,
          assetId: `photo-${index}`,
          naturalWidth: 50,
          naturalHeight: 50,
        }) satisfies SceneElement,
    );
    const page = createPageDoc("book", 1, { elements });

    const svg = await renderPageToSvg(page, {
      resolveAsset: async () => SAMPLE_PHOTO_DATA_URL,
    });

    // 4 × ~360KB base64 ≫ 512KB — every image becomes a grey placeholder.
    expect(svg).not.toContain("data:image/jpeg;base64,");
    expect((svg.match(/#e5e5e5/g) ?? []).length).toBe(4);
    expect(SAMPLE_PHOTO.length).toBeGreaterThan(100_000);
  });
});
