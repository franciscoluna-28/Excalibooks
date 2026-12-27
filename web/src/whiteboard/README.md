# Whiteboard library

A bounded, notebook-style whiteboard built on **Konva** with an
**Excalidraw-inspired aesthetic**:

- Konva: scene graph, rendering, hit-testing, selection, transformer, text,
  images, events.
- roughjs: hand-drawn rectangles, diamonds, ellipses, lines, and arrows.
- perfect-freehand: pressure-sensitive freedraw outlines.
- Virgil (`@fontsource/virgil`): Excalidraw-style handwriting.

The library is split so the document contract is independent of the renderer:

```text
types.ts          document and engine contracts only (no runtime imports)
defaults.ts       page sizes, defaults, factories
geometry.ts       pure bounds, clamping, hit-testing, transforms
history.ts        spread-level snapshot history
rough.ts          roughjs drawable generation and Konva-context rendering
storage.ts        WhiteboardStorage + IndexedDB implementation
store.ts          whiteboard store (zustand) + commander bindings
assets.ts         asset blob → object URL cache
clipboard.ts      in-memory element clipboard + paste preparation
engine/           Konva integration, one concern per module:
  scene.ts            SceneDocument: elements + selection, invariants
  camera.ts           fit/zoom/screen↔page math (pure)
  tools.ts            per-tool behavior registry (cursor, draws, policy)
  draw-session.ts     draw state machine: create/update/complete (pure)
  freedraw-outline.ts perfect-freehand outline math (pure)
  interaction.ts      pointer state machine: pan/marquee/draw/erase/drag
  konva-view.ts       Konva scene graph, nodes, transformer, thumbnails
  engine.ts           facade: composition + public API
  index.ts            public exports
index.ts          public exports
```

Invariants are enforced by the owning module, not by convention:

- `SceneDocument` keeps element ids unique and the selection a subset of
  the scene on every mutation, and hands out cloned snapshots only.
- `Interaction` is a discriminated union, so exactly one pointer
  interaction can be active at a time.
- `Camera` clamps itself on every fit/zoom/pan.
- `TOOL_META` is the single source of per-tool behavior.

## Engine usage

```ts
const engine = new WhiteboardEngine({
  container: element,
  page: pageDoc,
  active: true,
  tool: "select",
  callbacks: {
    onCommit(elements, reason) {
      // pageDoc.elements = elements; schedule persistence
    },
    onTextEditRequest(request) {
      // render a textarea over request.rect, then call engine.commitText
    },
    onToolChange(tool) {
      // the engine switched itself back to select after a create
    },
    onContextMenuRequest(request) {
      // right-click: request.screenX/screenY for the menu position,
      // request.pagePoint for paste target, request.hasElement for the variant
    },
  },
});
```

Public methods:

- `setTool(tool)`, `setActive(active)`
- `fitPage()`
- `deleteSelection()`
- `copySelection()`, `cutSelection()`, `pasteElements(elements, at?)`
- `selectAll()`
- `bringSelectionToFront()`, `sendSelectionToBack()`
- `replaceElements(elements, selectedIds?)`
- `insertImage({ assetId, url, width, height })`
- `registerImageAsset(assetId, url)`
- `beginTextEdit(elementId)`, `commitText(elementId, value)`
- `destroy()`

## Storage

`storage.ts` defines the `WhiteboardStorage` strategy interface;
`IndexedDbStorage` is the production implementation (IndexedDB). The store
receives it as a constructor argument (`createWhiteboardStore(storage)`), so
swapping backends never touches store or engine code. The engine never
imports storage — it commits through callbacks, and the store is the
**single writer**:

```mermaid
flowchart TD
    E["WhiteboardEngine<br/>(SceneDocument)"] -->|"onCommit snapshot"| R["React<br/>use-page-engine → PageCanvas"]
    R -->|"commander.commitPage"| S["zustand store<br/>single source of truth"]
    S -->|"debounced savePage · flush on tab hide"| W["WhiteboardStorage (strategy)"]
    W --> IDB["IndexedDbStorage → IndexedDB"]
    UI["sidebar · image loading"] -.->|"read-only: summaries, thumbnails, asset blobs"| W
```

- **Writes** all go through the store: debounced page saves, notebook
  metadata, page snapshots (thumbnails), and assets — flushed on
  `visibilitychange`/`pagehide`.
- **Reads** bypass the store: the sidebar loads summaries and thumbnails
  directly, and `use-page-engine` resolves image blobs to object URLs.
- Undo history, save debounce, and `summariesVersion` bumps are store policy;
  storage only reads and writes records.

## Clipboard

`clipboard.ts` holds copied elements in a module-level variable: in-memory only,
shared across pages of the notebook, and lost on page reload. It deliberately
does not touch `navigator.clipboard`, so copy/paste never needs permission and
never leaks scene data to other tabs or applications. `preparePaste` gives
pasted copies fresh ids, preserves z-order, places them at the given page point
(or a 10px offset) and clamps them onto the page.

## Context menu & shortcuts â€” key choices

- **Never read the clipboard during render.** `reactCompiler: true` treats a
  zero-arg call like `hasClipboard()` as pure and caches it in a memo slot with
  no dependencies â€” computed once at mount (empty) and frozen forever, which
  kept Paste permanently disabled. The menu reads it in the `onOpenChange`
  handler and stores it in `useState`, which the compiler tracks as reactive.
  The same rule applies to any future impure render-time read.
- **Copying nothing never clears the clipboard.** `copyElements([])` is a
  no-op, so a stray `âŒ˜C` with an empty selection cannot wipe a copied element.
- **Right-click never draws.** Konva fires `pointerdown` for any button, so the
  engine ignores everything except left (0) and middle (1); right-click belongs
  to the context menu alone. The menu's hit-test is pure geometry
  (`hitElement`, topmost first), independent of the active tool's Konva
  listening state.
- **The menu variant follows the hit target, not the selection.** Right-click
  on an element selects it first (keeping an existing multi-selection it is
  part of) and shows cut/copy/paste, z-order and delete; right-click on blank
  space leaves the selection alone and shows only paste and select all.
- **Paste targets differ by origin.** Menu paste lands on the right-click page
  point; keyboard paste keeps the original position with a 10px offset so
  repeats do not stack exactly. Both are clamped onto the page.
- **Shortcuts mirror Excalidraw's help dialog** for the features this app
  ships (clipboard, delete, select all, undo/redo, z-order edges, zoom) and
  skip nothing else. Z-order uses `âŒ˜âŒ¥]`/`âŒ˜âŒ¥[` on macOS and `âŒ˜â‡§]`/`âŒ˜â‡§[` on
  Windows, matched via `event.code` so layout and modifier-driven `event.key`
  changes cannot break it. Handlers ignore keystrokes aimed at
  inputs/textareas/contenteditable.

## Behavioral defaults

- Pencil (`freedraw`) is the default tool.
- After creating a shape, line, or arrow, the engine selects it and returns to
  `select`. Freedraw stays active.
- Stylus input uses `PointerEvent.pressure`; mouse input simulates pressure.
- Drawing and selection ignore touch pointers to avoid palm marks.
- The page is fixed-size. The camera is clamped to the page and zoom-out stops
  at the fit scale, so the whole page always fits.
- Pointer input on an inactive page activates it and executes the current tool
  immediately; there is no separate activation click.
- Selection chrome follows Excalidraw: a 1px dashed selection border, compact
  white square handles, and a filled circular rotation handle, all stable on
  screen at any zoom. Images use the same zero-padding selection box as
  Excalidraw.
- Images are never embedded in page JSON; they are `assetId` references.
- Undo/redo is spread-level: one snapshot covers both visible pages and the
  active page. A cross-page transfer is one undoable action.
- Dragging a selected element past an adjacent page boundary transfers it on
  drop when the selection center crosses. The target page is highlighted.
- Page commits are debounced by the store before writing to storage.

## App route

`/` is the harness:

- two literal pages per spread
- editable page titles above each page; blank titles display `Page N`
- Back/Next navigation
- sidebar notebook switcher: create notebooks via a minimal title modal,
  switch between them (each restores its last spread and page), rename
  inline like the page titles; first run seeds the default
  `local-notebook`
- pencil-first toolbar with pencil, eraser, hand, select, image, send to back,
  bring to front, undo, redo, zoom out, and zoom in
- right-click context menu: cut/copy/paste, bring to front/send to back, delete
  on an element; paste and select all on blank space
- Excalidraw keyboard shortcuts: `âŒ˜/Ctrl+X C V A Z`, `Delete`/`Backspace`,
  `âŒ˜/Ctrl+â‡§Z` (and `âŒ˜/Ctrl+Y` on Windows) redo, `âŒ˜/Ctrl+â‡§]`/`âŒ˜/Ctrl+âŒ¥]`
  z-order edges, `âŒ˜/Ctrl++ - 0` zoom
- active-page zoom percentage in the bottom-left as a read-only indicator
- IndexedDB persistence
- no API calls

Shape, line, arrow, and text creation tools are intentionally hidden in the MVP
toolbar. Their element types and renderer support remain, so existing pages with
that content continue to display and remain selectable.

## Licensing

Konva, roughjs, and perfect-freehand are MIT. Virgil is OFL-1.1 via
`@fontsource/virgil`.
