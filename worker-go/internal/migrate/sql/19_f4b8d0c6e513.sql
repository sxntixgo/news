-- Single sign-on finds people by the identity provider's subject (user_sso) and its verified
-- e-mail (users.email), so a new provider, or the person made again there, finds the same
-- account. A user name only bridges accounts that were never linked, once: their first
-- sign-in after this links them.

ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT DEFAULT '' NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email) WHERE email <> '';
CREATE TABLE IF NOT EXISTS user_sso (
    subject TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_user_sso_user_id ON user_sso (user_id);
