# Sync & backend notes (design archive)

The app is **local-first today**: every notebook, page, and image lives in
IndexedDB (`web/src/whiteboard/storage.ts`) and the UI reports "Saved locally".
The Go API was removed from the working tree while the frontend stabilizes;
this document preserves its design so a future sync layer can rebuild on it.

The removed code is in git history under `api/` (Go, Postgres, MinIO,
OpenAPI spec at `api/openapi/openapi.yaml`, migrations in `api/migrations/`).

## Product intent for the backend

- Sync / multi-device access to notebooks after the frontend is stable.
- Server holds canonical page JSON (Postgres) and image blobs (S3-compatible
  object storage, MinIO locally).
- No real auth yet: the API upserted a fixed `DEFAULT_USER_ID` (`local`) on
  startup and every notebook was owned by that user. Real authentication is
  future work.

## API surface (as removed)

- `GET /api/me` — current user
- `POST /api/notebooks` — create a notebook with 200 pages
- `PUT /api/notebooks/{notebookID}/pages/{pageNumber}` — update page content
- `POST /api/notebooks/{notebookID}/pages/{pageNumber}/images` — upload one
  image (multipart `file`)
- `PATCH /api/notebooks/{notebookID}/pages/{pageNumber}/images/{imageID}` —
  tombstone or restore (`{ "deleted": true|false }`)

The Next.js dev server used to proxy `/api/*` to `http://localhost:8080`; the
frontend never called it once persistence moved to IndexedDB.

## Image tombstones

Deleting an image did not unlink the object store. After a successful page
save, the frontend reconciled the persisted reference set and `PATCH`ed the
image with `{ "deleted": true }` (or `false` on undo). A background sweeper
deleted rows whose `deleted_at` was older than `IMAGE_CLEANUP_GRACE`, every
`IMAGE_CLEANUP_INTERVAL`. It never read page JSON or listed the bucket.

## Failure models we prevent

- **Delete/undo races on images.** Deleting an image only sets a tombstone
  after the page save succeeds. Undo before the grace window sends
  `deleted:false` and keeps the image. The sweeper reclaims only after the
  grace.
- **Save failure vs tombstone.** Tombstones are sent only after a successful
  page save, so a failed save never marks an image as unused while the stored
  scene still references it.
- **Object-store orphans from deleted images.** The tombstone row retained the
  `s3_key` until the grace expired, so the sweeper could delete the object
  without listing the bucket or guessing store state.
- **No expensive jsonb scans.** The sweeper worked only from the tombstone
  index; reference changes are written by the frontend, trading extra writes
  for cheap reads at scale.

Accepted at the time:

- An image uploaded but never referenced (save never lands) stayed live; no
  orphan job until it caused a real problem.
- Deleting a whole page/notebook relied on cascade and left objects; a
  board-deletion tombstone pass was future work.
- Two tabs could overwrite the same page; a single-writer page session lease
  was future work.
- The sweeper claimed the row first, then deleted the object. If the delete
  itself failed, the object was logged and left; no retry queue yet.

## Configuration (as removed)

| Variable                        | Default                                              |
| ------------------------------- | ---------------------------------------------------- |
| `DATABASE_URL`                  | `postgres://excalibooks:excalibooks@localhost:5432/excalibooks?sslmode=disable` |
| `PORT`                          | `8080`                                               |
| `DEFAULT_USER_ID`               | `local`                                              |
| `S3_ENDPOINT`                   | `http://127.0.0.1:9000`                              |
| `S3_REGION`                     | `us-east-1`                                          |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | `excalibooks`                             |
| `S3_BUCKET`                     | `excalibooks`                                        |
| `S3_USE_PATH_STYLE`             | `true`                                               |
| `S3_PUBLIC_BASE_URL`            | `S3_ENDPOINT`                                        |
| `IMAGE_CLEANUP_INTERVAL`        | `48h`                                                |
| `IMAGE_CLEANUP_GRACE`           | `24h`                                                |

## When reattaching

- Start from the API surface above, but re-derive it against the local-first
  document model (`web/src/whiteboard/DOCUMENT_MODEL.md`) instead of assuming
  server authority: decide who wins on conflict before porting handlers
  verbatim.
- The tombstone sweeper design above still applies to any server-side object
  storage; the failure-model list is the acceptance checklist for that work.
