package httpapi

import "excalibooks/api/internal/store"

type Deps struct {
	Store  *store.Store
	UserID string
}
