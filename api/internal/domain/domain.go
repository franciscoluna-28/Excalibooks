package domain

import (
	"encoding/json"
	"time"
)

type User struct {
	ID        string
	CreatedAt time.Time
}

type Notebook struct {
	ID          string
	UserID      string
	DisplayName string
	CreatedAt   time.Time
	EditedAt    time.Time
}

type NotebookPage struct {
	ID         string
	NotebookID string
	PageNumber int
	Content    json.RawMessage
	CreatedAt  time.Time
	EditedAt   time.Time
}
