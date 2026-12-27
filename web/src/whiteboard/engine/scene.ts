import { dedupeElementsById } from "../elements";
import { cloneElements } from "../history";
import type { PageDoc, SceneElement } from "../types";

/**
 * Page document state: the z-ordered element array plus the runtime
 * selection. Pure data — no Konva, no callbacks, no rendering.
 *
 * Invariants enforced here:
 * - element ids are unique at all times (a re-add keeps the last copy,
 *   matching the documented dedupe-on-commit rule);
 * - the selection only ever contains ids present in `elements`;
 * - `snapshot()` hands out clones, never the live array.
 */
export class SceneDocument {
  private items: SceneElement[];
  private sel = new Set<string>();

  constructor(page: PageDoc) {
    this.items = dedupeElementsById(cloneElements(page.elements));
  }

  /** Live element array in z-order (oldest first). Read-only for callers. */
  get elements(): readonly SceneElement[] {
    return this.items;
  }

  /** Current selection; a `ReadonlySet` so callers cannot mutate it. */
  get selection(): ReadonlySet<string> {
    return this.sel;
  }

  find(id: string): SceneElement | undefined {
    return this.items.find((element) => element.id === id);
  }

  selectedElements(): SceneElement[] {
    return this.items.filter((element) => this.sel.has(element.id));
  }

  /** Appends an element; re-adding an existing id replaces it in place. */
  add(element: SceneElement): void {
    const index = this.items.findIndex(
      (existing) => existing.id === element.id,
    );
    if (index >= 0) {
      this.items[index] = element;
    } else {
      this.items.push(element);
    }
  }

  addAll(elements: readonly SceneElement[]): void {
    for (const element of elements) {
      this.add(element);
    }
  }

  /** Removes an element and drops it from the selection. */
  remove(id: string): boolean {
    const next = this.items.filter((element) => element.id !== id);
    if (next.length === this.items.length) {
      return false;
    }
    this.items = next;
    this.sel.delete(id);
    return true;
  }

  /** Replaces the whole scene (deduped and cloned) — undo/redo and load. */
  replaceAll(elements: readonly SceneElement[]): void {
    this.items = dedupeElementsById(cloneElements(elements));
    this.sanitizeSelection();
  }

  /**
   * Moves the selected elements to the front or back, preserving their
   * relative order. Returns false when the order did not change.
   */
  reorderSelected(toFront: boolean): boolean {
    const selected: SceneElement[] = [];
    const rest: SceneElement[] = [];
    for (const element of this.items) {
      if (this.sel.has(element.id)) {
        selected.push(element);
      } else {
        rest.push(element);
      }
    }
    if (selected.length === 0) {
      return false;
    }
    const next = toFront ? [...rest, ...selected] : [...selected, ...rest];
    if (next.every((element, index) => element.id === this.items[index]?.id)) {
      return false;
    }
    this.items = next;
    return true;
  }

  /** Replaces the selection, keeping only ids that exist in the scene. */
  setSelection(ids: readonly string[]): void {
    const existing = new Set(this.items.map((element) => element.id));
    this.sel = new Set(ids.filter((id) => existing.has(id)));
  }

  toggleSelection(id: string): void {
    if (this.sel.has(id)) {
      this.sel.delete(id);
    } else {
      this.sel.add(id);
    }
  }

  clearSelection(): void {
    this.sel.clear();
  }

  selectAll(): void {
    this.sel = new Set(this.items.map((element) => element.id));
  }

  /** Cloned element array for commits and clipboard — never live data. */
  snapshot(): SceneElement[] {
    return cloneElements(this.items);
  }

  private sanitizeSelection(): void {
    this.setSelection([...this.sel]);
  }
}
