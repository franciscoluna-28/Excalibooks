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

func (r *PageRepository) GetForUser(ctx context.Context, notebookID string, pageNumber int, userID string) (domain.NotebookPage, error) {
	row := r.db.QueryRow(ctx, `
		SELECT p.notebook_page_id, p.notebook_id, p.page_number, p.content, p.created_at, p.edited_at
		FROM notebook_pages p
		JOIN notebooks n ON n.notebook_id = p.notebook_id
		WHERE p.notebook_id = $1 AND p.page_number = $2 AND n.user_id = $3`,
		notebookID, pageNumber, userID,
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

func (r *PageRepository) GetIDForUser(ctx context.Context, notebookID string, pageNumber int, userID string) (string, error) {
	var pageID string
	err := r.db.QueryRow(ctx, `
		SELECT p.notebook_page_id
		FROM notebook_pages p
		JOIN notebooks n ON n.notebook_id = p.notebook_id
		WHERE p.notebook_id = $1 AND p.page_number = $2 AND n.user_id = $3`,
		notebookID, pageNumber, userID,
	).Scan(&pageID)

	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", ErrNotFound
		}
		return "", err
	}
	return pageID, nil
}

func (r *PageRepository) UpdateContentByID(ctx context.Context, pageID string, content json.RawMessage) (domain.NotebookPage, error) {
	row := r.db.QueryRow(ctx, `
		UPDATE notebook_pages
		SET content = $2, edited_at = now()
		WHERE notebook_page_id = $1
		RETURNING notebook_page_id, notebook_id, page_number, content, created_at, edited_at`,
		pageID, content,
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
