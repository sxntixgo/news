-- One-time SSO codes for the phone app (server-side sessions, task S2).
-- The OIDC callback exchanges an IdP code for a user identity and then hands the
-- app a short-lived one-time code instead of a session cookie; this table holds
-- only its SHA-256 hash — like `sessions`, a stolen row is not a usable
-- credential. The code binds the identity to the PKCE challenge the app sent at
-- /login/sso, so interception alone redeems nothing: redemption also proves
-- knowledge of the verifier that hashed to it. Codes live ~2 minutes and are
-- consumed (deleted) on first use whether or not redemption succeeds; an
-- hourly sweep in internal/web prunes whatever was never used.

CREATE TABLE IF NOT EXISTS sso_codes (
	code_hash bytea PRIMARY KEY,
	user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	challenge text NOT NULL,
	expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS sso_codes_expires_at_idx ON sso_codes (expires_at);
