# Whiteboard document model

This document is the contract for the whiteboard engine in `src/whiteboard`.
Types live in `types.ts`; everything else is implementation.

## Hierarchy

- **Notebook** — metadata for up to 200 pages and the current spread.
- **Page** — one fixed-size page document with its own scene.
- **Element** — a shape, line, freedraw stroke, text block, or image.
- **Asset** — an image blob stored separately from the page JSON.

The UI shows two pages at a time. Each page is an independent scene with its own
selection and camera. Undo/redo is spread-level so a transfer between the two
visible pages can be reversed atomically.

The MVP toolbar exposes pencil, eraser, hand, select, and image, with pencil as
the default. Shape, line, arrow, and text creation are hidden, but the document
model and renderer still support every element type so existing content keeps
working.

## Coordinates

- Origin is the page top-left.
- `x` grows right, `y` grows down.
- 1 unit = 1 CSS pixel at 100% zoom.
- Default page size is `1200 × 1800`.
- Element geometry is clamped to the page on create, drag, and transform.
- `angle` is radians and rotates around the element center.

## Persisted shapes

### NotebookMeta

```ts
interface NotebookMeta {
  schema: "excalibooks.notebook";
  version: 1;
  id: string;
  title: string;
  pageCount: number;
  pageSize: { width: number; height: number };
  spreadIndex: number;      // 0-based
  activePageNumber: number; // 1-based, inside the spread
  pagesSeeded?: true;       // set once the full page set has been backfilled
  createdAt: string;
  updatedAt: string;
}
```

### PageDoc

```ts
interface PageDoc {
  schema: "excalibooks.page";
  version: 1;
  notebookId: string;
  pageNumber: number;
  name?: string; // optional; blank falls back to "Page N"
  size: { width: number; height: number };
  background: string;
  elements: SceneElement[]; // array order is z-order
  updatedAt: string;
}
```

### SceneElement

All elements share:

```ts
interface ElementBase {
  id: string;
  type:
    | "rectangle" | "diamond" | "ellipse"
    | "line" | "arrow"
    | "freedraw" | "text" | "image";
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: "solid" | "hachure" | "cross-hatch";
  strokeWidth: number;
  strokeStyle: "solid" | "dashed" | "dotted";
  roughness: number;
  opacity: number;
  seed: number;
  createdAt: string;
  updatedAt: string;
}
```

Variants:

- `ShapeElement` — `rectangle`, `diamond`, `ellipse`; adds `radius`.
- `LinearElement` — `line`, `arrow`; adds relative `points` and arrowheads.
- `FreedrawElement` — relative `{ x, y, pressure }` points.
- `TextElement` — `text`, `fontFamily` (`virgil`/`sans`/`mono`), `fontSize`,
  `lineHeight`.
- `ImageElement` — `assetId`, `naturalWidth`, `naturalHeight`.

## Page names

A page has an optional `name`. Names are trimmed; an empty or whitespace-only
name is treated as unset and displayed as `Page ${pageNumber}`. The
`normalizePageName` and `getPageLabel` helpers implement this rule. Names are
saved with the page document, are not part of element history, and do not
affect page identity or order. Adding the optional field is backward compatible,
so the page schema version stays `1`.

## Invariants

- `elements` array order is z-order.
- Bring-to-front and send-to-back reorder selected elements, preserve their
  relative order, and are undoable.
- Element IDs are unique within a page. Duplicate IDs from storage are
  deduplicated on load by keeping the last (topmost) element. At runtime,
  `SceneDocument` enforces this on every mutation, and
  `mergeTransferredElements` re-applies it when pages exchange elements.
- The runtime selection only ever contains IDs present in the scene;
  `SceneDocument.setSelection` drops anything else.
- Element IDs and asset IDs are stable and never reused.
- Linear and freedraw `points` are relative to the element `x/y`.
- Text width/height are measured from the rendered Konva text.
- Image page JSON contains `assetId`, never base64 data.
- Unknown `schema` or `version` is not migrated silently.
- Selection, camera, and history are runtime-only and never persisted.
- History is spread-level and cleared when changing spreads.
- The page document is the committed source of truth in React; the engine emits
  committed element arrays through `onCommit`.
- Dragging selected elements across an adjacent page boundary transfers the
  group on drop. The target page is highlighted, and the transfer is one history
  entry covering both pages.

## Storage

`WhiteboardStorage` is the persistence boundary:

```ts
interface WhiteboardStorage {
  listNotebooks(): Promise<NotebookMeta[]>;
  loadNotebook(notebookId: string): Promise<NotebookMeta | null>;
  saveNotebook(meta: NotebookMeta): Promise<void>;
  loadPage(notebookId: string, pageNumber: number): Promise<PageDoc | null>;
  savePage(page: PageDoc): Promise<void>;
  putAsset(id: string, blob: Blob): Promise<void>;
  getAsset(id: string): Promise<Blob | null>;
  seedMissingPages(notebookId: string, pageCount: number): Promise<number>;
  getPageSummaries(notebookId: string): Promise<PageSummary[]>;
  savePageSnapshot(snapshot: PageSnapshot): Promise<void>;
  getPageSnapshot(
    notebookId: string,
    pageNumber: number,
  ): Promise<PageSnapshot | null>;
}
```

Creating a notebook is `saveNotebook` with a fresh id: the first save sees no
existing record and seeds pages `1..pageCount` in the same call.

`IndexedDbStorage` implements it with four object stores:

| Store | Key | Value |
| --- | --- | --- |
| `meta` | `notebookId` | `NotebookMeta` |
| `pages` | `${notebookId}:${pageNumber}` | `PageDoc` |
| `assets` | `assetId` | `{ id, blob, mimeType, createdAt }` |
| `snapshots` | `${notebookId}:${pageNumber}` | `PageSnapshot` |

`meta` records written by older builds under the fixed key `"notebook"` are
re-keyed to `notebookId` on the next `saveNotebook`. A notebook without
`pagesSeeded` gets its missing pages backfilled once on startup, then saves
the flag, this way the scan never runs again.

### Notebook lifecycle

- **First run (unchanged contract).** When storage holds no notebooks,
  startup creates exactly one: fixed id `local-notebook`
  (`APP_DEFAULTS.persistence.localNotebookId`), title "Untitled notebook",
  `pageCount` 200, `pagesSeeded: true` with every page written up front,
  opened at spread 0 / page 1.
- **Startup open.** `init` opens the most recently updated notebook (first
  of `listNotebooks`) and restores its persisted `spreadIndex` and
  `activePageNumber`.
- **Creating.** User-created notebooks get a fresh `makeId()` id and
  otherwise the same defaults; an optional title is normalized like a
  rename (blank falls back to "Untitled notebook"). The app seeds them
  and switches immediately.
- **Position.** Each notebook persists where you were in it —
  `spreadIndex` + `activePageNumber`, written on every navigation — so
  switching away and back, or reloading, lands on the same spread. The
  position lives on `NotebookMeta`; there is no separate position map.
- **Switching.** `switchNotebook` flushes pending debounced page saves for
  the open notebook, loads the target's meta and spread, restores its
  position, clears undo history and stale thumbnail captures, and
  supersedes in-flight switches (last call wins). Page canvases are keyed
  by `${notebookId}:${pageNumber}` so engines remount per notebook.
- **Renaming.** Titles are trimmed; blank input falls back to "Untitled
  notebook". Renames bump `updatedAt` (the notebook then sorts as recently
  used) and work for any notebook in the list, open or not.
- **State ownership.** Reactive state and actions live in `store.ts`
  (`createWhiteboardStore`, zustand). Components read slices through
  `useWhiteboardStore` and perform work through the `useWhiteboard`
  commander, which holds no state — so the state library can be swapped
  without touching consumers.

A future sync API can replace IndexedDB without changing the engine or
the document model: the archived API design accepted arbitrary page `content`
JSON (see `docs/sync-notes.md`), so mapping `PageDoc` to it does not require a
schema redesign.

## Commit flow

1. The engine mutates its local scene while the pointer is down.
2. On drag end, transform end, create, delete, text commit, image insert, or
   eraser end, it calls `onCommit(elements, reason)`.
3. The store's `commitPage` records a spread snapshot, replaces the page
   doc's `elements`, and schedules a debounced `savePage`.
4. A cross-page transfer updates both page docs under one snapshot and moves the
   selected elements to the adjacent engine.
5. Undo/redo restores a spread snapshot through `replaceElements` on both
   visible engines.
6. Image blobs are written to the `assets` store immediately on insert.
7. On load, image assets are resolved from IndexedDB to object URLs and
   registered with the engine.

## Explicit non-goals

- Collaboration, CRDTs, or multi-writer conflict resolution.
- Arrow binding, bound text, frames, embeds, or libraries.
- Infinite canvas or free page bounds.
- Image crop or asset garbage collection.
