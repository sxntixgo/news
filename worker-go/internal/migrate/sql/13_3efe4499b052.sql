-- Source: migrations/versions/3efe4499b052_user_last_seen.py
-- Generated with: alembic upgrade f1a7d92c4e83:3efe4499b052 --sql

ALTER TABLE users ADD COLUMN last_seen_at TIMESTAMP WITH TIME ZONE;
