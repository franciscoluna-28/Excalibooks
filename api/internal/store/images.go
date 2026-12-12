package store

import (
	"context"
	"time"

	"excalibooks/api/internal/domain"
)

type ImageRepository struct {
	db DBTX
}

func (r *ImageRepository) Create(ctx context.Context, image domain.Image) (domain.Image, error) {
	row := r.db.QueryRow(ctx, `
		INSERT INTO images (image_id, notebook_id, notebook_page_id, content_type, byte_size, s3_key)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING image_id, notebook_id, notebook_page_id, content_type, byte_size, s3_key, created_at`,
		image.ID, image.NotebookID, image.NotebookPageID, image.ContentType, image.ByteSize, image.S3Key,
	)

	var out domain.Image
	if err := row.Scan(&out.ID, &out.NotebookID, &out.NotebookPageID, &out.ContentType, &out.ByteSize, &out.S3Key, &out.CreatedAt); err != nil {
		return domain.Image{}, err
	}
	return out, nil
}

func (r *ImageRepository) SetDeletedForUser(ctx context.Context, imageID, notebookID string, pageNumber int, userID string, deleted bool) error {
	tag, err := r.db.Exec(ctx, `
		UPDATE images i
		SET deleted_at = CASE WHEN $5 THEN COALESCE(i.deleted_at, now()) ELSE NULL END
		FROM notebook_pages p, notebooks n
		WHERE i.image_id = $1
			AND i.notebook_page_id = p.notebook_page_id
			AND p.notebook_id = $2
			AND p.page_number = $3
			AND n.notebook_id = p.notebook_id
			AND n.user_id = $4`,
		imageID, notebookID, pageNumber, userID, deleted,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *ImageRepository) ClaimExpired(ctx context.Context, before time.Time) ([]domain.Image, error) {
	rows, err := r.db.Query(ctx, `
		DELETE FROM images
		WHERE deleted_at IS NOT NULL AND deleted_at < $1
		RETURNING image_id, notebook_id, notebook_page_id, content_type, byte_size, s3_key, created_at, deleted_at`,
		before,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var images []domain.Image
	for rows.Next() {
		var image domain.Image
		if err := rows.Scan(&image.ID, &image.NotebookID, &image.NotebookPageID, &image.ContentType, &image.ByteSize, &image.S3Key, &image.CreatedAt, &image.DeletedAt); err != nil {
			return nil, err
		}
		images = append(images, image)
	}
	return images, rows.Err()
}
