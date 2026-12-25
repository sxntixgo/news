-- SSO an admin configures in the app, and accounts SSO sign-in creates (gokit v0.4.0).
-- sso_settings is exactly gokit's sqlsso.Schema(sqlstore.Postgres, "sso_settings"):
-- one row, the client secret sealed with a key derived from FLASK_SECRET_KEY.
-- users.sso_managed marks accounts the first SSO sign-in created: their role
-- follows the identity provider's groups (news-admins / news-users) at every SSO
-- sign-in; accounts with a password keep the role set in the app.

CREATE TABLE IF NOT EXISTS sso_settings (
	id integer PRIMARY KEY CHECK (id = 1),
	enabled boolean NOT NULL DEFAULT false,
	issuer text NOT NULL DEFAULT '',
	client_id text NOT NULL DEFAULT '',
	client_secret_sealed text,
	button_label text NOT NULL DEFAULT '',
	scopes text NOT NULL DEFAULT '',
	updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_by text NOT NULL DEFAULT ''
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS sso_managed BOOLEAN DEFAULT false NOT NULL;
