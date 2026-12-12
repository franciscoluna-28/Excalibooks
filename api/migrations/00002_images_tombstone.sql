-- +goose Up
ALTER TABLE images ADD COLUMN deleted_at timestamptz;
CREATE INDEX idx_images_deleted_at ON images (deleted_at) WHERE deleted_at IS NOT NULL;

-- +goose Down
DROP INDEX idx_images_deleted_at;
ALTER TABLE images DROP COLUMN deleted_at;
