-- Source: migrations/versions/ab6a87caa616_extract_source.py
-- Generated with: alembic upgrade 1a4ea49edd9e:ab6a87caa616 --sql

ALTER TABLE articles ADD COLUMN extract_source TEXT;
