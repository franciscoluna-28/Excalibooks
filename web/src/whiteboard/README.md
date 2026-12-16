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
types.ts       document and engine contracts only (no runtime imports)
defaults.ts    page sizes, defaults, factories
geometry.ts    pure bounds, clamping, hit-testing, transforms
history.ts     spread-level snapshot history
rough.ts       roughjs drawable generation and Konva-context rendering
storage.ts     WhiteboardStorage + IndexedDB implementation
assets.ts      asset blob → object URL cache
engine.ts      Konva integration, tools, camera, text, resize, commit flow
index.ts       public exports
```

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
    onSelectionChange(ids) {},
    onTextEditRequest(request) {
      // render a textarea over request.rect, then call engine.commitText
    },
    onToolChange(tool) {
      // the engine switched itself back to select after a create
    },
  },
});
```

Public methods:

- `setTool(tool)`, `setActive(active)`
- `fitPage()`
- `deleteSelection()`
- `bringSelectionToFront()`, `sendSelectionToBack()`
- `replaceElements(elements, selectedIds?)`
- `insertImage({ assetId, url, width, height })`
- `registerImageAsset(assetId, url)`
- `beginTextEdit(elementId)`, `commitText(elementId, value)`
- `destroy()`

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
- Page commits are debounced by the UI layer before writing to storage.

## Experiment route

`/` (with `/experiment` redirecting to it) is the harness:

- two literal pages per spread
- editable page titles above each page; blank titles display `Page N`
- Back/Next navigation
- pencil-first toolbar with pencil, eraser, hand, select, image, send to back,
  bring to front, undo, redo, zoom out, and zoom in
- active-page zoom percentage in the bottom-left as a read-only indicator
- IndexedDB persistence
- no API calls

Shape, line, arrow, and text creation tools are intentionally hidden in the MVP
toolbar. Their element types and renderer support remain, so existing pages with
that content continue to display and remain selectable.

## Licensing

Konva, roughjs, and perfect-freehand are MIT. Virgil is OFL-1.1 via
`@fontsource/virgil`.
