-- Feedback an admin configures in the app (gokit v0.4.x feedback.Manager): the todo app's
-- address, its feedback-only API key and an On/Off switch the server enforces. Exactly
-- gokit's sqlfeedback.Schema(sqlstore.Postgres, "feedback_settings"): one row, the key
-- sealed with a key derived from FLASK_SECRET_KEY. FEEDBACK_URL and FEEDBACK_KEY are
-- used until an admin saves.

CREATE TABLE IF NOT EXISTS feedback_settings (
	id integer PRIMARY KEY CHECK (id = 1),
	enabled boolean NOT NULL DEFAULT false,
	url text NOT NULL DEFAULT '',
	key_sealed text,
	updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_by text NOT NULL DEFAULT ''
);
