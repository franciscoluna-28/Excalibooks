type SnapshotListener = (pageNumber: number, svg: string) => void;

const listeners = new Set<SnapshotListener>();

/**
 * Subscribe to page snapshot captures. Returns an unsubscribe function.
 */
export function subscribeSnapshot(cb: SnapshotListener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/**
 * Notify subscribers that a page's snapshot SVG was captured and saved.
 */
export function publishSnapshot(pageNumber: number, svg: string): void {
  for (const cb of listeners) {
    cb(pageNumber, svg);
  }
}
