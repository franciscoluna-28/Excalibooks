-- +goose Up
CREATE TABLE users (
    user_id    text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notebooks (
    notebook_id  text PRIMARY KEY,
    user_id      text NOT NULL REFERENCES users (user_id) ON DELETE RESTRICT,
    display_name text NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    edited_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notebook_pages (
    notebook_page_id text PRIMARY KEY,
    notebook_id      text NOT NULL REFERENCES notebooks (notebook_id) ON DELETE CASCADE,
    page_number      integer NOT NULL CHECK (page_number BETWEEN 1 AND 200),
    content          jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at       timestamptz NOT NULL DEFAULT now(),
    edited_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_notebook_pages_slot UNIQUE (notebook_id, page_number),
    CONSTRAINT uq_notebook_pages_owner UNIQUE (notebook_id, notebook_page_id)
);

CREATE TABLE images (
    image_id         text PRIMARY KEY,
    notebook_id      text NOT NULL,
    notebook_page_id text NOT NULL,
    content_type     text NOT NULL,
    byte_size        bigint NOT NULL CHECK (byte_size > 0),
    s3_key           text NOT NULL UNIQUE,
    created_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT fk_images_notebook_page
        FOREIGN KEY (notebook_id, notebook_page_id)
        REFERENCES notebook_pages (notebook_id, notebook_page_id)
        ON DELETE CASCADE
);

CREATE INDEX idx_notebooks_user_edited ON notebooks (user_id, edited_at DESC);
CREATE INDEX idx_images_page ON images (notebook_id, notebook_page_id);

-- +goose Down
DROP TABLE images;
DROP TABLE notebook_pages;
DROP TABLE notebooks;
DROP TABLE users;
