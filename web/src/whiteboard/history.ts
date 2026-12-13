import type { SceneElement } from "./types";

const MAX_HISTORY = 80;

export function cloneElements(
  elements: readonly SceneElement[],
): SceneElement[] {
  if (typeof structuredClone === "function") {
    return structuredClone(elements) as SceneElement[];
  }
  return JSON.parse(JSON.stringify(elements)) as SceneElement[];
}

export class SnapshotHistory {
  private past: SceneElement[][] = [];
  private future: SceneElement[][] = [];

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }

  push(snapshot: readonly SceneElement[]): void {
    this.past.push(cloneElements(snapshot));
    if (this.past.length > MAX_HISTORY) {
      this.past.shift();
    }
    this.future = [];
  }

  undo(current: readonly SceneElement[]): SceneElement[] | null {
    const previous = this.past.pop();
    if (!previous) {
      return null;
    }
    this.future.push(cloneElements(current));
    return cloneElements(previous);
  }

  redo(current: readonly SceneElement[]): SceneElement[] | null {
    const next = this.future.pop();
    if (!next) {
      return null;
    }
    this.past.push(cloneElements(current));
    return cloneElements(next);
  }
}
