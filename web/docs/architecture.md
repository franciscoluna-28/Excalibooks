# Architecture

This document describes how the whiteboard web app is put together. For field
definitions and storage records, see
[`v3_document_model.md`](./v3_document_model.md).

## Principles

- **One source of truth.** The XState workspace actor owns the open workspace
  context. IndexedDB persists it; the engine renders and edits a page.
- **One write path.** Notebook and page writes go through one persistence queue
  with coalescing, serialized flushes, and retry.
- **Explicit transitions.** Lifecycle and structural operations are explicit
  XState states. Transitions are guarded; competing structural events are
  impossible while one is in progress.
- **I/O lives in invoked services and actions.** XState services call the
  repository; assign actions update context and enqueue persistence. The engine
  and UI never mutate workspace context directly.
- **The engine is an adapter.** It owns transient interaction state, not durable
  page documents or history.
- **Local-first, backend-ready.** IndexedDB is isolated in a typed
  `WhiteboardDatabase` class so a remote implementation can replace it.

## System map

```text
React components
  ├── useWorkspaceState(selector)     read actor snapshot
  └── workspace.command()             small facade
           │
           ▼
   XState workspace actor
     ├── idle → booting → ready ↔ failed
     ├── ready.idle
     ├── ready.openingNotebook / openingPage
     ├── ready.creatingNotebook
     └── ready.deletingNotebook / deletingPage
           ├── invoked services → WhiteboardDatabase
           ├── assign actions → persistence queue / localStorage
           └── facade imperatives → engine registry / history / snapshots
```

A separate tiny Zustand store (`workspace-dialog-store.ts`) holds notebook/page
dialog state so opening a modal does not re-render the workspace or page list.

## Modules

| Path | Responsibility |
| --- | --- |
| `workspace/machine.ts` | XState context/events/services/guards/actions and selectors |
| `workspace/workspace.ts` | Actor startup, ready-to-use facade, engine registry, history, snapshot capture, React selector hook |
| `workspace/persistence.ts` | Coalesced/serialized notebook/page writes with retry |
| `workspace/db.ts` | `WhiteboardDatabase` class, typed IndexedDB v3 stores, v2→v3 migration |
| `whiteboard/engine` | Konva scene, camera, interaction, drawing, rendering |
| `hooks/use-page-engine.ts` | Engine lifecycle and revision sync |
| `components/whiteboard/*` | Workspace UI, sidebar rows, dialogs |
| `workspace-dialog-store.ts` | UI-only modal state for notebook/page actions |

## State machine

`WorkspaceContext` contains notebooks, open notebook, loaded spread pages,
summaries, thumbnails, active page, tool, transfer target, save status, and page
revisions.

States are explicit:

- `booting`: invokes the startup service. Success enters `ready`; failure enters
  `failed`.
- `failed`: retry via `BOOT`.
- `ready.idle`: editable state. Sync events update context and enqueue saves.
- `ready.openingNotebook`, `ready.openingPage`, `ready.creatingNotebook`,
  `ready.deletingNotebook`, `ready.deletingPage`: each invokes an async service
  that flushes saves, performs repository work, and returns to `idle` on success
  or failure.

Because structural handlers exist only in `ready.idle`, a second navigation or
delete request while one is running is ignored by the machine. No generation
counters or transition flags are kept outside the machine.

`SAVE_STATUS` is handled at the `ready` level so the status UI updates during
edits and structural states. Guards reject invalid actions such as deleting the
last page or the active notebook.

## Facade and runtime

`workspace.ts` creates the actor and exposes a small facade used by the UI:

- `boot`, `openNotebook`, `goToPage`, `moveSpread`, `createNotebook`,
  `deleteNotebook`, `renameNotebook`, `deletePage`
- `commitPage`, `renamePage`, `toggleFavorite`, `setTool`, `activatePage`
- `undo`, `redo`, `retrySaves`, `insertImage`
- `registerEditor`, `withActiveEditor`

The facade owns only imperative pieces the state machine cannot hold:

- the page engine registry keyed by `notebookId:pageNumber`,
- spread-level `SpreadHistory`,
- thumbnail capture and browser lifecycle flushing,
- history snapshots for commit/transfer/undo/redo.

The persistence queue (`persistence.ts`) coalesces dirty pages/notebooks, writes
them through one transaction, keeps failed entries for retry, and emits
`SAVE_STATUS` events back to the actor.

## Storage

`WhiteboardDatabase` is the typed IndexedDB repository. The database is
`excalibooks-whiteboard` version 3:

| Store | Key | Value |
| --- | --- | --- |
| `notebooks` | `id` | `NotebookMeta` |
| `pageDocs` | `[notebookId, pageNumber]` | `PageDoc` |
| `pageSnapshots` | `[notebookId, pageNumber]` | `PageSnapshot` |
| `notebookAssets` | `[notebookId, id]` | `AssetRecord` |

Normal v3 reads rely on the `DBSchema` types. Runtime validation is limited to
the legacy v2→v3 migration, where old records are untrusted. Missing pages are
virtual blanks; reads never write. Page/notebook deletion and page shifting are
atomic transactions.

## Main flows

### Boot

`workspace.boot()` sends `BOOT` → `booting` invokes the startup service → the
service loads or creates the default notebook and loads the first spread →
`ready`. If no notebook exists, one default record is created without seeding
blank pages.

### Editing and saving

```text
engine pointer up → onCommit
  → facade captures history and sends COMMIT_PAGE
  → machine assign updates page + summary and enqueues persistence
  → persistence flushes transaction and sends SAVE_STATUS
  → useSelector updates save indicator
```

### Structural transition

```text
facade command → XState event
  → guard accepts → enter ready.openingPage/creating/deleting
  → invoked service flushes saves + runs database transaction
  → onDone assigns new context and returns to ready.idle
```

### Engine synchronization

The engine emits complete element arrays. External updates (undo, redo,
transfer, page deletion) bump page revisions; `usePageEngine` observes the
revision and calls `replaceElements`. The engine never owns the committed page.

### Sidebar actions

Notebook selection has the three-dot menu for rename/delete modals. Page rows are
separate: favorite star plus page-delete confirmation. Dialogs use the small
dialog store and shadcn/Base UI primitives.

## Extension points

- **New feature:** add an event to `machine.ts`, a transition/guard or invoked
  service, a facade method in `workspace.ts`, and tests.
- **Mid-layer:** wrap called services or `WhiteboardDatabase`; do not add UI
  callbacks to machine actions.
- **Backend:** replace the `WhiteboardDatabase` dependency passed to
  `createWorkspace`. A real backend still needs IDs/versioning, auth,
  conflict/rollback policy, asset uploads, and offline sync design.

## Testing

- Machine tests use fake services to verify states, guards, transition locking,
  and context updates.
- Facade/workspace tests cover boot, coalesced saves, retry, metadata, undo/redo,
  and page deletion.
- Database tests cover migration, virtual pages, deletion shifting, and scoped
  assets.
- Playwright e2e tests cover notebook/page actions, favorites, navigation,
  persistence, tools, and undo/redo.

## Non-goals

- Multi-user collaboration/CRDTs or distributed conflict resolution.
- Background orphan-asset garbage collection.
- Server implementation details.
- Infinite canvas or multi-window semantics.
