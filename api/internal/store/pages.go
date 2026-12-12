package store

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"

	"excalibooks/api/internal/domain"
)

type PageRepository struct {
	db DBTX
}

func (r *PageRepository) BulkCreate(ctx context.Context, pages []domain.NotebookPage) error {
	rows := make([][]any, len(pages))
	for i, page := range pages {
		rows[i] = []any{page.ID, page.NotebookID, page.PageNumber, page.Content}
	}

	_, err := r.db.CopyFrom(ctx,
		pgx.Identifier{"notebook_pages"},
		[]string{"notebook_page_id", "notebook_id", "page_number", "content"},
		pgx.CopyFromRows(rows),
	)
	return err
}

func (r *PageRepository) UpdateContent(ctx context.Context, notebookID string, pageNumber int, content json.RawMessage) (domain.NotebookPage, error) {
	row := r.db.QueryRow(ctx, `
		UPDATE notebook_pages
		SET content = $1, edited_at = now()
		WHERE notebook_id = $2 AND page_number = $3
		RETURNING notebook_page_id, notebook_id, page_number, content, created_at, edited_at`,
		content, notebookID, pageNumber,
	)

	var page domain.NotebookPage
	if err := row.Scan(&page.ID, &page.NotebookID, &page.PageNumber, &page.Content, &page.CreatedAt, &page.EditedAt); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return domain.NotebookPage{}, ErrNotFound
		}
		return domain.NotebookPage{}, err
	}
	return page, nil
}
