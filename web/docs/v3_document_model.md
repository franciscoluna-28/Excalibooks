# Whiteboard document model

This document is the contract for the whiteboard engine and workspace runtime.
Document types live in `src/whiteboard/types.ts`; the workspace state machine,
runtime, and persistence boundary live in `src/workspace`.

## Hierarchy

- **Notebook** — metadata for a logical sequence of pages and the current spread.
- **Page** — one fixed-size page document with its own scene.
- **Element** — a shape, line, freedraw stroke, text block, or image.
- **Asset** — an image blob owned by a notebook, stored separately from page JSON.
- **Snapshot** — an optional page thumbnail stored separately from the page.

Missing pages are virtual blank pages. A notebook's `pageCount` defines its
logical page range; stored page records exist only when a page has meaningful
content or metadata. Reads never create blank page records.

The UI shows two pages at a time. Each page has its own scene, selection, and
camera. Undo/redo is spread-level so a transfer between the two visible pages
can be reversed atomically.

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
  createdAt: string;
  updatedAt: string;
}
```

`pagesSeeded` is intentionally gone. Pages are logical entries in
`1..pageCount`, not pre-seeded rows.

### PageDoc

```ts
interface PageDoc {
  schema: "excalibooks.page";
  version: 1;
  notebookId: string;
  pageNumber: number;
  name?: string;    // optional; blank falls back to "Page N"
  favorite?: boolean;
  size: { width: number; height: number };
  background: string;
  elements: SceneElement[]; // array order is z-order
  updatedAt: string;
}
```

### PageSummary

Sidebar rows use a lightweight projection:

```ts
interface PageSummary {
  pageNumber: number;
  name?: string;
  favorite: boolean;
  hasContent: boolean;
  updatedAt: string;
}
```

Summaries are derived from the notebook's logical page range and any stored page
records. Missing pages report empty defaults.

### PageSnapshot

```ts
interface PageSnapshot {
  schema: "excalibooks.snapshot";
  version: 1;
  notebookId: string;
  pageNumber: number;
  svg: string; // SVG markup or a data URL raster thumbnail
  sourceUpdatedAt: string;
  createdAt: string;
}
```

### AssetRecord

```ts
interface AssetRecord {
  notebookId: string;
  id: string;
  blob: Blob;
  mimeType: string;
  createdAt: string;
}
```

Assets are scoped to a notebook so deleting a notebook or page can clean up
owned blobs without scanning unrelated notebooks.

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

## Page names and favorites

A page has an optional `name`. Names are trimmed; an empty or whitespace-only
name is treated as unset and displayed as `Page ${pageNumber}`. The
`normalizePageName` and `getPageLabel` helpers implement this rule. Names are
saved with the page document, are not part of element history, and do not affect
page identity or order.

A page can be marked `favorite`. The sidebar star toggles this field. Favorites
work for pages outside the currently loaded spread: the runtime patches the page
through the repository and updates its summary.

## Invariants

- `elements` array order is z-order.
- Bring-to-front and send-to-back reorder selected elements, preserve their
  relative order, and are undoable.
- Element IDs are unique within a page. Duplicate IDs from storage are
  deduplicated in memory on load by keeping the last (topmost) element. At
  runtime, `SceneDocument` enforces this on every mutation, and
  `mergeTransferredElements` re-applies it when pages exchange elements.
- The runtime selection only ever contains IDs present in the scene;
  `SceneDocument.setSelection` drops anything else.
- Element IDs and asset IDs are stable and never reused.
- Linear and freedraw `points` are relative to the element `x/y`.
- Text width/height are measured from the rendered Konva text.
- Image page JSON contains `assetId`, never base64 data.
- Stored records are validated by `schema` and `version`. Unsupported records are
  ignored rather than migrated silently.
- Selection, camera, and history are runtime-only and never persisted.
- History is spread-level and cleared when changing spreads, notebooks, or
  structurally creating/deleting pages.
- The workspace state is the committed source of truth in React; the engine emits
  committed element arrays through `onCommit`.
- Dragging selected elements across an adjacent page boundary transfers the
  group on drop. The target page is highlighted, and the transfer is one history
  entry covering both pages.
- Deleting a page shifts later pages and snapshots left by one, updates the
  notebook's `pageCount`/position, and is atomic in storage. The last remaining
  page cannot be deleted.
- Deleting a notebook removes its pages, snapshots, and scoped assets in one
  transaction. The active notebook cannot be deleted from the UI.

## Storage

`src/workspace/db.ts` defines the typed `WhiteboardDatabase` class. The exported
`workspaceDb` instance is the application repository:

- `listNotebooks`, `getNotebook`, `createNotebookRecord`
- `saveWorkspaceChanges({ notebooks?, pages? })`
- `loadPage`, `loadSpread`, `loadPageSummaries`
- `loadSnapshots`, `saveSnapshot`
- `saveAsset`, `getAsset`
- `deleteNotebook`, `deletePage`

Normal v3 reads rely on the `idb` `DBSchema` types. Runtime guards are used only
at the legacy v2 migration boundary.

The database is `excalibooks-whiteboard` version 3:

| Store | Key | Value |
| --- | --- | --- |
| `notebooks` | `id` | `NotebookMeta` |
| `pageDocs` | `[notebookId, pageNumber]` | `PageDoc` |
| `pageSnapshots` | `[notebookId, pageNumber]` | `PageSnapshot` |
| `notebookAssets` | `[notebookId, id]` | `AssetRecord` |

### Version 2 to version 3 migration

The migration runs once inside IndexedDB's `versionchange` transaction:

- Legacy `meta` records move to `notebooks`.
- A legacy `"notebook"` key is re-keyed to the record's notebook ID.
- Valid page and snapshot records are re-keyed by
  `[notebookId, pageNumber]`.
- Blank seeded pages are dropped because missing pages are now virtual blanks.
- `pagesSeeded` is stripped from notebook records.
- Image assets are copied to `notebookAssets` for every notebook whose pages
  reference them. Assets shared by multiple notebooks remain available to each.
- Invalid records and unreferenced assets are skipped.
- Old `meta`, `pages`, `assets`, and `snapshots` stores are removed.

If any part of the upgrade fails, the upgrade transaction aborts and leaves the
version 2 database untouched.

### Page and notebook deletion

- **Delete page:** removes the page and its snapshot, shifts later page and
  snapshot keys left, updates the notebook metadata, and deletes image assets
  that belonged only to the removed page. One transaction covers all stores.
- **Delete notebook:** removes its notebook metadata, pages, snapshots, and
  scoped assets in one transaction. Another notebook's records are untouched.

## Workspace runtime

| Module | Responsibility |
| --- | --- |
| `workspace/machine.ts` | XState machine, context/events, services, guards, assign actions, selectors |
| `workspace/workspace.ts` | Actor startup, UI facade, engine registry, history, snapshots, React selector hook |
| `workspace/persistence.ts` | Coalesced, serialized notebook/page writes with retry |
| `workspace/db.ts` | Typed `WhiteboardDatabase` class |

### State machine

The XState machine states are `idle`, `booting`, `failed`, and `ready`. Ready
contains nested `idle` plus structural child states:
`openingNotebook`, `openingPage`, `creatingNotebook`, `deletingNotebook`, and
`deletingPage`.

Context contains the open notebook, loaded spread pages, summaries, thumbnails,
active page, tool, transfer target, save status, and page revisions.

Structural child states invoke async services that flush pending saves and run
repository operations. Sync edit events are accepted only in `ready.idle`;
navigation and delete events are ignored while another structural state is
active. Services and guards are defined next to the machine for direct
traceability. Assign actions update context and enqueue persistence, while
`SAVE_STATUS` events update the status UI.

### Persistence

Edits update workspace state immediately and enqueue the latest notebook/page
documents with the persistence coordinator:

- Entries are keyed by notebook ID or `[notebookId, pageNumber]`.
- Repeated edits coalesce to the latest document version.
- One debounced flush writes notebooks and pages through one transaction.
- Writes are serialized; newer edits made during an in-flight write stay dirty.
- A successful write clears a dirty entry only if its revision is unchanged.
- Failures keep dirty entries and set save status to `error`; retry flushes the
  same queue.
- Structural transitions flush pending saves before changing notebook/page.
- Snapshots and image asset blobs are written separately from page saves.

The React sidebar's dialog state lives in a tiny separate Zustand store
(`workspace-dialog-store.ts`) so opening rename/delete dialogs does not re-render
the page list.

## Notebook lifecycle

- **First run.** When no notebooks exist, boot creates exactly one with the
  fixed id `local-notebook` (`APP_DEFAULTS.persistence.localNotebookId`), title
  "Untitled notebook", and `pageCount` 200. No blank page rows are written.
- **Startup open.** Boot opens the most recently updated notebook
  (`listNotebooks` first item), loads its current spread and summaries, and
  restores persisted `spreadIndex` and `activePageNumber`.
- **Creating.** User-created notebooks get a fresh `makeId()` id and the same
  defaults. A supplied title is normalized; blank input falls back to "Untitled
  notebook". The runtime persists the notebook record and switches to its
  virtual blank spread.
- **Position.** Each notebook persists `spreadIndex` and `activePageNumber`.
  Switching away and back, or reloading, returns to the same spread.
- **Switching.** Successful transitions flush pending saves, load the target
  notebook and spread, clear history and capture state, then atomically update
  XState context. Structural operations run in dedicated child states so
  competing navigation or deletion events are ignored.
- **Renaming.** Notebook titles are normalized and `updatedAt` is refreshed.
  Renaming works from the notebook three-dot menu through a modal for any
  notebook.
- **Deleting.** Notebook actions are separate from page-row actions. Deleting a
  background notebook uses an alert-dialog confirmation and removes its stored
  records atomically.
- **Page actions.** Page rows are separate from notebook selection: they keep
  the favorite star and a hover-only page-delete action with confirmation.

## Commit flow

1. The engine mutates its local scene while the pointer is down.
2. On drag end, transform end, create, delete, text commit, image insert, or
   eraser end, it calls `onCommit(elements, reason)`.
3. The workspace facade records a spread snapshot in `SpreadHistory` and sends a
   `COMMIT_PAGE` event to the XState actor.
4. The machine's assign action updates the page document and summary and
   enqueues it; the persistence queue debounces and writes the latest page.
5. A cross-page transfer updates both page docs and the active page under one
   history snapshot and one save batch; the target engine receives the new
   elements through a page revision bump.
6. Undo/redo restores a spread snapshot, bumps revisions for changed pages, and
   schedules the restored pages for saving.
7. External page changes (undo, redo, transfer, page deletion) increment page
   revisions; `usePageEditor` syncs changed revisions into mounted engines.
8. Image blobs are written to the notebook-scoped assets store immediately on
   insert. On load, image assets resolve from IndexedDB to object URLs and are
   registered with the engine.

## Explicit non-goals

- Collaboration, CRDTs, or multi-writer conflict resolution.
- Arrow binding, bound text, frames, embeds, or libraries.
- Infinite canvas or free page bounds.
- Image crop.
- Global/background orphan-asset garbage collection (assets are cleaned when
  their page or notebook is deleted).
