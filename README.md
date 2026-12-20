# Excalibooks

Open source notebooks built from Excalidraw pages. See [Excalibooks.md](Excalibooks.md).

The app is local-first: notebooks, pages, and images persist in IndexedDB in
the browser. A backend for sync/multi-device is planned — see
[docs/sync-notes.md](docs/sync-notes.md) for the design archive.

## Layout

- `web/` — Next.js frontend (the app)
- `docs/` — design notes

## Run locally

```sh
cd web
npm install
npm run dev
```

Or from the repo root (checks `web/node_modules`, then runs the dev server):

```powershell
.\dev.cmd
```

The app is at `http://localhost:3000`.

## Tests

```sh
cd web
npm run lint        # biome check
npm test            # vitest unit tests
npm run test:e2e    # Playwright (starts its own dev server)
npm run build       # next build (includes typecheck)
```
