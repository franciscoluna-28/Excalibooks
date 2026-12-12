package store

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrNotFound = errors.New("not found")

type DBTX interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	CopyFrom(ctx context.Context, tableName pgx.Identifier, columnNames []string, rowSrc pgx.CopyFromSource) (int64, error)
}

type Store struct {
	pool      *pgxpool.Pool
	Users     *UserRepository
	Notebooks *NotebookRepository
	Pages     *PageRepository
	Images    *ImageRepository
}

func New(pool *pgxpool.Pool) *Store {
	return newStore(pool, pool)
}

func newStore(pool *pgxpool.Pool, db DBTX) *Store {
	return &Store{
		pool:      pool,
		Users:     &UserRepository{db: db},
		Notebooks: &NotebookRepository{db: db},
		Pages:     &PageRepository{db: db},
		Images:    &ImageRepository{db: db},
	}
}

func (s *Store) WithTx(ctx context.Context, fn func(tx *Store) error) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if err := fn(newStore(s.pool, tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
