-- Source revision: Alembic c8a1f5e29b74_api_tokens.py (migrations/ was deleted with Python on 2026-12-22)
-- Generated with: alembic upgrade b3f1c07d4a52:c8a1f5e29b74 --sql

CREATE TABLE api_tokens (
    id SERIAL NOT NULL,
    user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    last_used_at TIMESTAMP WITH TIME ZONE,
    revoked_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT pk_api_tokens PRIMARY KEY (id),
    CONSTRAINT fk_api_tokens_user_id_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT uq_api_tokens_token_hash UNIQUE (token_hash)
);

CREATE INDEX ix_api_tokens_user_id ON api_tokens (user_id);
