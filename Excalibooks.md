### Excalibooks

Excalibooks is an open source system based on Excalidraw that allows to divide multiple Excalidraw whiteboards into "Notebooks". Notebooks are collections of Excalidraw whiteboards assembled like an actual book. We're not meant to replace Excalidraw or create a custom diagramming tool. This way we can have "books" for:

- Math sessions
- System design sessions
- Personal note taking sessions

The whiteboard is great for planning, but the knowledge persists on the notebook.

### Functional requirements

- The user must be able to create a notebook with a display name 
- A notebook can contain up to 200 pages per MVP
- A notebook page is just a excalidraw whiteboard

### Tech Stack

- Frontend: Next.js, local-first persistence in IndexedDB
- Sync backend (planned): Golang, Postgres, Minio for media — see [docs/sync-notes.md](docs/sync-notes.md)