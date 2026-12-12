# Excalibooks

Open source notebooks built from Excalidraw pages. See [Excalibooks.md](Excalibooks.md).

## Layout

- `api/` — Go API (Postgres + MinIO)
- `web/` — Next.js frontend

## Run locally

One command (Windows PowerShell):

```powershell
.\dev.cmd
```

It checks Docker, starts Postgres and MinIO, applies migrations, then runs the
API (`go run`) and the Next.js dev server (`npm run dev`). The app is at
`http://localhost:3000` and the API at `http://localhost:8080`.

Manual steps:

```sh
docker compose up -d postgres minio
cd api
make migrate-up
make run
# in another terminal
cd web
npm run dev
```

## Configuration

| Variable          | Default                                                                        | Description                       |
| ----------------- | ------------------------------------------------------------------------------ | --------------------------------- |
| `DATABASE_URL`    | `postgres://excalibooks:excalibooks@localhost:5432/excalibooks?sslmode=disable` | Postgres connection string        |
| `PORT`            | `8080`                                                                         | HTTP port                         |
| `DEFAULT_USER_ID` | `local`                                                                        | Fixed user used for all requests  |
| `S3_ENDPOINT`     | `http://127.0.0.1:9000`                                                        | S3-compatible endpoint            |
| `S3_REGION`       | `us-east-1`                                                                    | S3 region                         |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | `excalibooks`                                                     | S3 credentials                    |
| `S3_BUCKET`       | `excalibooks`                                                                  | Image bucket                      |
| `S3_USE_PATH_STYLE` | `true`                                                                       | Path-style URLs (local MinIO)     |
| `S3_PUBLIC_BASE_URL` | `S3_ENDPOINT`                                                              | Public base URL for image links   |
| `IMAGE_CLEANUP_INTERVAL` | `48h` | Tombstone sweep interval |
| `IMAGE_CLEANUP_GRACE` | `24h` | How long tombstones survive before reclaim |

`dev.ps1` creates the bucket and makes it public-read on startup.

### Default user

There is no auth yet. On startup the API upserts the `DEFAULT_USER_ID` user
(`INSERT ... ON CONFLICT DO NOTHING`) before serving, so `/api/me` always returns
a user. Every notebook is owned by that user. This is a placeholder for real
authentication.

## Endpoints

- `GET /api/me` — current user
- `POST /api/notebooks` — create a notebook with 200 pages
- `PUT /api/notebooks/{notebookID}/pages/{pageNumber}` — update page content
- `POST /api/notebooks/{notebookID}/pages/{pageNumber}/images` — upload one image (multipart `file`)
- `PATCH /api/notebooks/{notebookID}/pages/{pageNumber}/images/{imageID}` — tombstone or restore (`{ "deleted": true|false }`)

## Image tombstones

Deleting an image does not unlink the S3 object. After a successful page save,
the frontend reconciles the persisted reference set and `PATCH`es the image with
`{ "deleted": true }` (or `false` on undo). A background sweeper deletes rows
whose `deleted_at` is older than `IMAGE_CLEANUP_GRACE`, every
`IMAGE_CLEANUP_INTERVAL`. It never reads page JSON or lists S3.

## Failure models we prevent

- **Delete/undo races on images.** Deleting an image only sets a tombstone after
  the page save succeeds. Undo before the grace window sends `deleted:false` and
  keeps the image. The sweeper reclaims only after the grace.
- **Save failure vs tombstone.** Tombstones are sent only after a successful page
  save, so a failed save never marks an image as unused while the stored scene
  still references it.
- **S3 orphans from deleted images.** The tombstone row retains the `s3_key` until
  the grace expires, so the sweeper can delete the object without listing the
  bucket or guessing S3 state.
- **No expensive jsonb scans.** The sweeper works only from the tombstone index;
  reference changes are written by the frontend, trading extra writes for cheap
  reads at scale.

Accepted for now:

- An image uploaded but never referenced (save never lands) stays live; there is
  no orphan job until it causes a real problem.
- Deleting a whole page/notebook relies on cascade and leaves S3 objects; a
  board-deletion tombstone pass is future work.
- Two tabs can still overwrite the same page; a single-writer page session lease
  is future work.
- The sweeper claims the row first, then deletes the object. If the S3 delete
  itself fails, the object is logged and left; there is no retry queue or orphan
  job yet.

## API code generation

```sh
cd api
make generate
```
