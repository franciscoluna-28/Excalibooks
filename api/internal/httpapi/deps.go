package httpapi

import (
	"excalibooks/api/internal/storage"
	"excalibooks/api/internal/store"
)

type Deps struct {
	Store   *store.Store
	Storage *storage.S3
	UserID  string
}
