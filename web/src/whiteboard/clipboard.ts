import { makeId } from "./defaults";
import { clampElementsToPage, getElementsAABB } from "./geometry";
import { cloneElements } from "./history";
import type { PageSize, Point, SceneElement } from "./types";

/**
 * In-memory clipboard for whiteboard elements.
 *
 * Deliberately NOT the system clipboard: contents live in a module-level
 * variable, so they are shared across pages of the notebook but are lost on
 * page reload and are not visible to other tabs or applications.
 */
let clipboard: SceneElement[] | null = null;

export function copyElements(elements: readonly SceneElement[]): void {
  if (elements.length === 0) {
    // Copying nothing keeps the current clipboard (Excalidraw behavior),
    // so a stray ⌘C with an empty selection cannot wipe a copied element.
    return;
  }
  clipboard = cloneElements(elements);
}

export function readClipboard(): SceneElement[] | null {
  return clipboard ? cloneElements(clipboard) : null;
}

export function hasClipboard(): boolean {
  return clipboard !== null && clipboard.length > 0;
}

export function clearClipboard(): void {
  clipboard = null;
}

const PASTE_OFFSET = 10;

/**
 * Returns pasted copies of `elements` with fresh ids, preserving z-order.
 *
 * With `at`, the selection's top-left corner lands on that page point;
 * otherwise the original position is kept with a small offset so repeated
 * pastes do not stack exactly. The result is always clamped onto the page.
 */
export function preparePaste(
  elements: readonly SceneElement[],
  at: Point | null,
  pageSize: PageSize,
): SceneElement[] {
  if (elements.length === 0) {
    return [];
  }
  const pasted = cloneElements(elements).map((element) => ({
    ...element,
    id: makeId(),
    createdAt: element.createdAt,
    updatedAt: element.updatedAt,
  }));

  const box = getElementsAABB(pasted);
  if (box) {
    const targetX = at ? at.x : box.x + PASTE_OFFSET;
    const targetY = at ? at.y : box.y + PASTE_OFFSET;
    const dx = targetX - box.x;
    const dy = targetY - box.y;
    for (const element of pasted) {
      element.x += dx;
      element.y += dy;
    }
  }

  clampElementsToPage(pasted, pageSize);
  return pasted;
}
