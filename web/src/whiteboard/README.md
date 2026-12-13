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
history.ts     per-page snapshot history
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
- `undo()`, `redo()`, `deleteSelection()`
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
- The page is fixed-size. The camera is clamped to the page and cannot zoom out
  past the fit scale.
- Pointer input on an inactive page activates it and executes the current tool
  immediately; there is no separate activation click.
- Images are never embedded in page JSON; they are `assetId` references.
- Page commits are debounced by the UI layer before writing to storage.

## Experiment route

`/experiment` is the harness:

- two literal pages per spread
- editable page titles above each page; blank titles display `Page N`
- Back/Next navigation
- pencil-first toolbar with pencil, eraser, hand, select, image, send to back,
  bring to front, undo, redo, zoom out, and zoom in
- active-page zoom percentage in the bottom-left as a read-only indicator
- IndexedDB persistence
- no API calls

## Licensing

Konva, roughjs, and perfect-freehand are MIT. Virgil is OFL-1.1 via
`@fontsource/virgil`.
