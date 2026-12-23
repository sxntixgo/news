-- Source revision: Alembic a7c3d5e9f1b2_feed_folders.py (migrations/ was deleted with Python on 2026-12-22)
-- Generated with: alembic upgrade 3efe4499b052:a7c3d5e9f1b2 --sql

CREATE TABLE folders (
    id SERIAL NOT NULL,
    name TEXT NOT NULL,
    CONSTRAINT pk_folders PRIMARY KEY (id)
);

CREATE UNIQUE INDEX uq_folders_lower_name ON folders (lower(name));

ALTER TABLE feeds ADD COLUMN folder_id INTEGER;

ALTER TABLE feeds ADD CONSTRAINT fk_feeds_folder_id_folders FOREIGN KEY(folder_id) REFERENCES folders (id) ON DELETE SET NULL;
