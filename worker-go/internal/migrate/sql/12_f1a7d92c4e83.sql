-- Source revision: Alembic f1a7d92c4e83_article_kind.py (migrations/ was deleted with Python on 2026-12-22)
-- Generated with: alembic upgrade e5c2a83f7b19:f1a7d92c4e83 --sql

ALTER TABLE articles ADD COLUMN kind TEXT;

ALTER TABLE votes ADD COLUMN kind_snapshot TEXT;

CREATE INDEX ix_articles_kind ON articles (kind);
