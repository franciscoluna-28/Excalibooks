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

### Default user

There are no sessions yet. On startup the API upserts the `DEFAULT_USER_ID` user
(`INSERT ... ON CONFLICT DO NOTHING`) before serving, so `/api/me` always returns
a user. Every notebook is owned by that user. This is a placeholder for real
authentication.

## Endpoints

- `GET /api/me` — current user
- `POST /api/notebooks` — create a notebook with 200 pages
- `PUT /api/notebooks/{notebookID}/pages/{pageNumber}` — update page content

## API code generation

```sh
cd api
make generate
```
