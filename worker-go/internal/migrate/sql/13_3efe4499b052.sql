-- Source revision: Alembic 3efe4499b052_user_last_seen.py (migrations/ was deleted with Python on 2026-12-22)
-- Generated with: alembic upgrade f1a7d92c4e83:3efe4499b052 --sql

ALTER TABLE users ADD COLUMN last_seen_at TIMESTAMP WITH TIME ZONE;
