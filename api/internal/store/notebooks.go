package store

import (
	"context"

	"excalibooks/api/internal/domain"
)

type NotebookRepository struct {
	db DBTX
}

func (r *NotebookRepository) Create(ctx context.Context, notebook domain.Notebook) (domain.Notebook, error) {
	row := r.db.QueryRow(ctx, `
		INSERT INTO notebooks (notebook_id, user_id, display_name)
		VALUES ($1, $2, $3)
		RETURNING notebook_id, user_id, display_name, created_at, edited_at`,
		notebook.ID, notebook.UserID, notebook.DisplayName,
	)

	var out domain.Notebook
	if err := row.Scan(&out.ID, &out.UserID, &out.DisplayName, &out.CreatedAt, &out.EditedAt); err != nil {
		return domain.Notebook{}, err
	}
	return out, nil
}

func (r *NotebookRepository) ExistsForUser(ctx context.Context, notebookID, userID string) (bool, error) {
	var exists bool
	err := r.db.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM notebooks WHERE notebook_id = $1 AND user_id = $2
		)`,
		notebookID, userID,
	).Scan(&exists)
	return exists, err
}

func (r *NotebookRepository) TouchEditedAt(ctx context.Context, notebookID string) error {
	_, err := r.db.Exec(ctx,
		`UPDATE notebooks SET edited_at = now() WHERE notebook_id = $1`,
		notebookID,
	)
	return err
}
