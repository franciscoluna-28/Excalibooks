package store

import "context"

type UserRepository struct {
	db DBTX
}

func (r *UserRepository) Ensure(ctx context.Context, userID string) error {
	_, err := r.db.Exec(ctx,
		`INSERT INTO users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
		userID,
	)
	return err
}
