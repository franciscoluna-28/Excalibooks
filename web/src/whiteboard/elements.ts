import type { SceneElement } from "./types";

export function getPageContentText(elements: readonly SceneElement[]): string {
  return elements
    .flatMap((element) => (element.type === "text" ? [element.text] : []))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function dedupeElementsById(
  elements: readonly SceneElement[],
): SceneElement[] {
  const seen = new Set<string>();
  const unique: SceneElement[] = [];

  for (let index = elements.length - 1; index >= 0; index -= 1) {
    const element = elements[index];
    if (seen.has(element.id)) {
      continue;
    }
    seen.add(element.id);
    unique.push(element);
  }

  return unique.reverse();
}

export function mergeTransferredElements(
  target: readonly SceneElement[],
  transferred: readonly SceneElement[],
): SceneElement[] {
  const transferredIds = new Set(transferred.map((element) => element.id));
  const retained = target.filter((element) => !transferredIds.has(element.id));

  return dedupeElementsById([...retained, ...transferred]);
}
