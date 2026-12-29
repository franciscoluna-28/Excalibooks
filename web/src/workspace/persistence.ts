import type { NotebookMeta, PageDoc } from "@/whiteboard/types";

type PersistenceStatus = "saving" | "saved" | "error";

interface Entry<T> {
  value: T;
  version: number;
}

export interface WorkspaceChanges {
  notebooks?: readonly NotebookMeta[];
  pages?: readonly PageDoc[];
}

export interface WorkspacePersistence {
  enqueue(changes: WorkspaceChanges): void;
  flush(): Promise<boolean>;
}

interface PersistenceOptions {
  saveChanges(changes: WorkspaceChanges): Promise<void>;
  debounceMs: number;
  onStatus(status: PersistenceStatus): void;
}

function pageKey(page: PageDoc): string {
  return `${page.notebookId}:${page.pageNumber}`;
}

export function createWorkspacePersistence({
  saveChanges,
  debounceMs,
  onStatus,
}: PersistenceOptions): WorkspacePersistence {
  const pages = new Map<string, Entry<PageDoc>>();
  const notebooks = new Map<string, Entry<NotebookMeta>>();
  let nextVersion = 1;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<boolean> = Promise.resolve(true);

  const hasPending = () => pages.size > 0 || notebooks.size > 0;

  const clearTimer = () => {
    if (!timer) {
      return;
    }
    clearTimeout(timer);
    timer = null;
  };

  const schedule = () => {
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, debounceMs);
  };

  const enqueue = (changes: WorkspaceChanges) => {
    const addedPages = changes.pages ?? [];
    const addedNotebooks = changes.notebooks ?? [];
    if (addedPages.length === 0 && addedNotebooks.length === 0) {
      return;
    }
    for (const page of addedPages) {
      pages.set(pageKey(page), {
        value: page,
        version: nextVersion++,
      });
    }
    for (const notebook of addedNotebooks) {
      notebooks.set(notebook.id, {
        value: notebook,
        version: nextVersion++,
      });
    }
    onStatus("saving");
    schedule();
  };

  const savePending = async (): Promise<boolean> => {
    if (!hasPending()) {
      onStatus("saved");
      return true;
    }

    const pageSnapshot = new Map(pages);
    const notebookSnapshot = new Map(notebooks);
    onStatus("saving");

    try {
      await saveChanges({
        pages: [...pageSnapshot.values()].map((entry) => entry.value),
        notebooks: [...notebookSnapshot.values()].map((entry) => entry.value),
      });
      for (const [key, entry] of pageSnapshot) {
        if (pages.get(key)?.version === entry.version) {
          pages.delete(key);
        }
      }
      for (const [key, entry] of notebookSnapshot) {
        if (notebooks.get(key)?.version === entry.version) {
          notebooks.delete(key);
        }
      }
      if (hasPending()) {
        onStatus("saving");
        schedule();
      } else {
        onStatus("saved");
      }
      return true;
    } catch {
      onStatus("error");
      return false;
    }
  };

  const flush = (): Promise<boolean> => {
    clearTimer();
    const next = queue.then(savePending);
    queue = next;
    return next;
  };

  return { enqueue, flush };
}
