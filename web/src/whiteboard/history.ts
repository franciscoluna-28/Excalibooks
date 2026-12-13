import { APP_DEFAULTS } from "./defaults";
import type { SceneElement } from "./types";

export interface SpreadSnapshot {
  activePageNumber: number;
  pages: Record<number, SceneElement[]>;
}

export function cloneElements(
  elements: readonly SceneElement[],
): SceneElement[] {
  if (typeof structuredClone === "function") {
    return structuredClone(elements) as SceneElement[];
  }
  return JSON.parse(JSON.stringify(elements)) as SceneElement[];
}

export function cloneSpreadSnapshot(snapshot: SpreadSnapshot): SpreadSnapshot {
  const pages: Record<number, SceneElement[]> = {};
  for (const [pageNumber, elements] of Object.entries(snapshot.pages)) {
    pages[Number(pageNumber)] = cloneElements(elements);
  }
  return {
    activePageNumber: snapshot.activePageNumber,
    pages,
  };
}

export class SpreadHistory {
  private past: SpreadSnapshot[] = [];
  private future: SpreadSnapshot[] = [];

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

  push(snapshot: SpreadSnapshot): void {
    this.past.push(cloneSpreadSnapshot(snapshot));
    if (this.past.length > APP_DEFAULTS.history.maxSnapshots) {
      this.past.shift();
    }
    this.future = [];
  }

  undo(current: SpreadSnapshot): SpreadSnapshot | null {
    const previous = this.past.pop();
    if (!previous) {
      return null;
    }
    this.future.push(cloneSpreadSnapshot(current));
    return cloneSpreadSnapshot(previous);
  }

  redo(current: SpreadSnapshot): SpreadSnapshot | null {
    const next = this.future.pop();
    if (!next) {
      return null;
    }
    this.past.push(cloneSpreadSnapshot(current));
    return cloneSpreadSnapshot(next);
  }
}
