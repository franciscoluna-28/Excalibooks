import { getStroke } from "perfect-freehand";
import type { Drawable, OpSet } from "roughjs/bin/core";

import { getLinearDrawables, getShapeDrawable } from "./rough";
import type {
  FreedrawElement,
  HandFont,
  ImageElement,
  LinearElement,
  PageDoc,
  SceneElement,
  ShapeElement,
  TextElement,
} from "./types";

const MAX_SVG_BYTES = 512 * 1024;

export type AssetDataResolver = (assetId: string) => Promise<string | null>;

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function fontFamily(font: HandFont): string {
  if (font === "sans") {
    return "Inter, system-ui, sans-serif";
  }
  if (font === "mono") {
    return "ui-monospace, SFMono-Regular, Menlo, monospace";
  }
  return '"Virgil", cursive';
}

function opSetToPath(set: OpSet): string {
  const parts: string[] = [];
  for (const op of set.ops) {
    if (op.op === "move") {
      parts.push(`M ${op.data[0]} ${op.data[1]}`);
    } else if (op.op === "lineTo") {
      parts.push(`L ${op.data[0]} ${op.data[1]}`);
    } else if (op.op === "bcurveTo") {
      parts.push(
        `C ${op.data[0]} ${op.data[1]} ${op.data[2]} ${op.data[3]} ${op.data[4]} ${op.data[5]}`,
      );
    }
  }
  return parts.join(" ");
}

function drawableToPaths(drawable: Drawable): string {
  const paths: string[] = [];
  for (const set of drawable.sets) {
    const d = opSetToPath(set);
    if (!d) {
      continue;
    }
    const fill =
      set.type === "fillPath" && drawable.options.fill
        ? escapeXml(String(drawable.options.fill))
        : set.type === "fillSketch" && drawable.options.fill
          ? escapeXml(String(drawable.options.fill))
          : null;
    const stroke =
      set.type === "fillSketch"
        ? null
        : escapeXml(String(drawable.options.stroke ?? "#000000"));
    const strokeWidth =
      set.type === "fillSketch"
        ? (drawable.options.fillWeight ?? 1)
        : (drawable.options.strokeWidth ?? 1);
    const dash = drawable.options.strokeLineDash?.join(" ") ?? null;
    paths.push(
      `<path d="${d}" fill="${fill ?? "none"}" stroke="${stroke ?? "none"}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${
        dash ? ` stroke-dasharray="${dash}"` : ""
      } />`,
    );
  }
  return paths.join("");
}

function rotationTransform(
  element: {
    x: number;
    y: number;
    width: number;
    height: number;
    angle: number;
  },
  inner: string,
): string {
  if (!element.angle) {
    return inner;
  }
  const cx = element.width / 2;
  const cy = element.height / 2;
  const deg = (element.angle * 180) / Math.PI;
  return `<g transform="translate(${element.x} ${element.y}) rotate(${deg} ${cx} ${cy})">${inner}</g>`;
}

function renderShape(element: ShapeElement): string {
  const drawable = getShapeDrawable(element);
  const paths = drawableToPaths(drawable);
  if (element.type === "ellipse") {
    const shifted = `<g transform="translate(${element.width / 2} ${element.height / 2})">${paths}</g>`;
    return rotationTransform(element, shifted);
  }
  return rotationTransform(element, paths);
}

function renderLinear(element: LinearElement): string {
  const drawables = getLinearDrawables(element);
  const inner = drawables.map(drawableToPaths).join("");
  return rotationTransform(element, inner);
}

function renderFreedraw(element: FreedrawElement): string {
  if (element.points.length < 2) {
    return "";
  }
  const outline = getStroke(
    element.points.map((point) => [point.x, point.y, point.pressure]),
    {
      size: Math.max(2, element.strokeWidth * 4.25),
      thinning: 0.6,
      smoothing: 0.5,
      streamline: 0.5,
      simulatePressure: element.simulatePressure,
      last: true,
    },
  );
  if (outline.length === 0) {
    return "";
  }
  const d = `${outline
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point[0]} ${point[1]}`)
    .join(" ")} Z`;
  const color = escapeXml(element.strokeColor);
  const inner = `<path d="${d}" fill="${color}" stroke="${color}" stroke-width="0" stroke-linejoin="round" />`;
  return rotationTransform(element, inner);
}

function renderText(element: TextElement): string {
  const content = escapeXml(element.text || " ");
  const fill = escapeXml(element.strokeColor);
  const family = escapeXml(fontFamily(element.fontFamily));
  const inner = `<text x="0" y="${element.fontSize}" font-family="${family}" font-size="${element.fontSize}" fill="${fill}" dominant-baseline="alphabetic">${content}</text>`;
  return rotationTransform(element, inner);
}

function renderImagePlaceholder(element: ImageElement): string {
  const fill = "#e5e5e5";
  const stroke = "#a3a3a3";
  const inner = `<rect x="0" y="0" width="${element.width}" height="${element.height}" fill="${fill}" stroke="${stroke}" stroke-width="1" rx="2" />`;
  return rotationTransform(element, inner);
}

function renderImage(element: ImageElement, href: string | null): string {
  if (!href) {
    return renderImagePlaceholder(element);
  }
  const inner = `<image x="0" y="0" width="${element.width}" height="${element.height}" href="${escapeXml(href)}" preserveAspectRatio="none" />`;
  return rotationTransform(element, inner);
}

async function resolveImageHrefs(
  elements: readonly SceneElement[],
  resolveAsset?: (assetId: string) => Promise<string | null>,
): Promise<Map<string, string | null>> {
  const hrefs = new Map<string, string | null>();
  if (!resolveAsset) {
    return hrefs;
  }
  const ids = new Set(
    elements
      .filter((element): element is ImageElement => element.type === "image")
      .map((element) => element.assetId),
  );
  await Promise.all(
    [...ids].map(async (assetId) => {
      try {
        hrefs.set(assetId, await resolveAsset(assetId));
      } catch {
        hrefs.set(assetId, null);
      }
    }),
  );
  return hrefs;
}

export async function renderPageToSvg(
  page: PageDoc,
  options: {
    resolveAsset?: AssetDataResolver;
  } = {},
): Promise<string> {
  const hrefs = await resolveImageHrefs(page.elements, options.resolveAsset);
  const body: string[] = [];

  for (const element of page.elements) {
    if (
      element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "ellipse"
    ) {
      body.push(renderShape(element));
    } else if (element.type === "line" || element.type === "arrow") {
      body.push(renderLinear(element));
    } else if (element.type === "freedraw") {
      body.push(renderFreedraw(element));
    } else if (element.type === "text") {
      body.push(renderText(element));
    } else if (element.type === "image") {
      body.push(renderImage(element, hrefs.get(element.assetId) ?? null));
    }
  }

  const background = escapeXml(page.background || "#ffffff");
  const openTag = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${page.size.width} ${page.size.height}" preserveAspectRatio="xMidYMid meet" width="100%" height="100%">`;
  let svg = [
    openTag,
    `<rect x="0" y="0" width="${page.size.width}" height="${page.size.height}" fill="${background}" />`,
    body.join(""),
    `</svg>`,
  ].join("");

  if (svg.length > MAX_SVG_BYTES) {
    const fallbackBody: string[] = [];
    for (const element of page.elements) {
      if (element.type === "image") {
        fallbackBody.push(renderImagePlaceholder(element));
      } else if (
        element.type === "rectangle" ||
        element.type === "diamond" ||
        element.type === "ellipse"
      ) {
        fallbackBody.push(renderShape(element));
      } else if (element.type === "line" || element.type === "arrow") {
        fallbackBody.push(renderLinear(element));
      } else if (element.type === "freedraw") {
        fallbackBody.push(renderFreedraw(element));
      } else if (element.type === "text") {
        fallbackBody.push(renderText(element));
      }
    }
    svg = [
      openTag,
      `<rect x="0" y="0" width="${page.size.width}" height="${page.size.height}" fill="${background}" />`,
      fallbackBody.join(""),
      `</svg>`,
    ].join("");
  }

  return svg;
}
