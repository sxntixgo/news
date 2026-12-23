package web

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sxntixgo/gokit/audit"
	"github.com/sxntixgo/gokit/session"
)

const (
	minPasswordLength = 10
	maxFailedAttempts = 5
	lockoutWindow     = 15 * time.Minute
	tokenPrefix       = "bn_"
)

// ── who is calling ─────────────────────────────────────────────────────────────

// authenticate is @api_auth: a bearer token first (a malformed header is a 401, never a fallback
// to the cookie), else the session.
func (c *ctx) authenticate() bool {
	header := c.r.Header.Get("Authorization")
	if header != "" {
		scheme, token, _ := strings.Cut(header, " ")
		if !strings.EqualFold(scheme, "bearer") || token == "" {
			c.error("Send an Authorization: Bearer <token> header.", 401)
			return false
		}
		uid := c.s.resolveToken(c.Context(), strings.TrimSpace(token))
		if uid == 0 {
			c.error("That token is not valid, or has been revoked.", 401)
			return false
		}
		c.userID = uid
		return true
	}
	uid := c.currentUserID()
	if uid == 0 {
		c.error("Sign in, or send an Authorization: Bearer header.", 401)
		return false
	}
	c.userID = uid
	return true
}

// currentUserID is auth.current_user_id(): the session's user (placed in the
// request context by gokit's session middleware), if that user still exists.
func (c *ctx) currentUserID() int64 {
	sess, ok := session.FromContext(c.r.Context())
	if !ok || sess.UserID == "" {
		return 0
	}
	uid, err := strconv.ParseInt(sess.UserID, 10, 64)
	if err != nil || uid == 0 {
		return 0
	}
	var id int64
	if err := c.s.DB.QueryRow(c.Context(), "SELECT id FROM users WHERE id = $1", uid).Scan(&id); err != nil {
		return 0
	}
	return id
}

func (c *ctx) requireAdmin() bool {
	var role string
	err := c.s.DB.QueryRow(c.Context(), "SELECT role FROM users WHERE id = $1", c.userID).Scan(&role)
	if err != nil || role != "admin" {
		c.error("Admins only.", 403)
		return false
	}
	return true
}

func tokenHash(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

// b64 is URL-safe base64 without padding, as the API-token generator uses it.
var b64 = base64.URLEncoding.WithPadding(base64.NoPadding)

func (s *Server) resolveToken(ctx context.Context, token string) int64 {
	if token == "" {
		return 0
	}
	var id, uid int64
	err := s.DB.QueryRow(ctx, "SELECT id, user_id FROM api_tokens WHERE token_hash = $1 AND revoked_at IS NULL",
		tokenHash(token)).Scan(&id, &uid)
	if err != nil {
		return 0
	}
	_, err = s.DB.Exec(ctx, "UPDATE api_tokens SET last_used_at = now() WHERE id = $1", id)
	must(err)
	return uid
}

func issueToken(ctx context.Context, q querier, userID int64, name string) string {
	var buf [32]byte
	rand.Read(buf[:])
	token := tokenPrefix + b64.EncodeToString(buf[:])
	if name == "" {
		name = "device"
	}
	_, err := q.Exec(ctx, "INSERT INTO api_tokens (user_id, token_hash, name) VALUES ($1, $2, $3)",
		userID, tokenHash(token), truncRunes(name, 60))
	must(err)
	return token
}

func truncRunes(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

// ── accounts ───────────────────────────────────────────────────────────────────

type user struct {
	ID                 int64
	Username           string
	PasswordHash       string
	Role               string
	MustChangePassword bool
}

const userCols = "id, username, password_hash, role, must_change_password"

func scanUser(row pgx.Row) (*user, error) {
	var u user
	var hash *string
	if err := row.Scan(&u.ID, &u.Username, &hash, &u.Role, &u.MustChangePassword); err != nil {
		return nil, err
	}
	if hash != nil {
		u.PasswordHash = *hash
	}
	return &u, nil
}

func (s *Server) userByID(ctx context.Context, q querier, id int64) *user {
	u, err := scanUser(q.QueryRow(ctx, "SELECT "+userCols+" FROM users WHERE id = $1", id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	must(err)
	return u
}

func (s *Server) userByName(ctx context.Context, q querier, name string) *user {
	u, err := scanUser(q.QueryRow(ctx, "SELECT "+userCols+" FROM users WHERE lower(username) = $1",
		strings.ToLower(strings.TrimSpace(name))))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	must(err)
	return u
}

func passwordProblem(password string, confirm *string) string {
	if password == "" {
		return "Password is required."
	}
	if len([]rune(password)) < minPasswordLength {
		return "Password must be at least 10 characters."
	}
	if confirm != nil && password != *confirm {
		return "Passwords do not match."
	}
	return ""
}

func attemptKey(username string) string { return strings.ToLower(strings.TrimSpace(username)) }

func (s *Server) lockedOut(ctx context.Context, username string) bool {
	var failures int
	var last *time.Time
	err := s.DB.QueryRow(ctx, "SELECT failures, last_failure_at FROM login_attempts WHERE username = $1",
		attemptKey(username)).Scan(&failures, &last)
	if err != nil || failures < maxFailedAttempts || last == nil {
		return false
	}
	return last.After(time.Now().Add(-lockoutWindow))
}

func (s *Server) recordFailure(ctx context.Context, username string) {
	_, err := s.DB.Exec(ctx, `INSERT INTO login_attempts (username, failures, last_failure_at) VALUES ($1, 1, now())
		ON CONFLICT (username) DO UPDATE SET failures = login_attempts.failures + 1, last_failure_at = now()`,
		attemptKey(username))
	must(err)
}

func (s *Server) clearFailures(ctx context.Context, q querier, username string) {
	_, err := q.Exec(ctx, "DELETE FROM login_attempts WHERE username = $1", attemptKey(username))
	must(err)
}

// registerUser is auth.register_user: the first account is the admin, and the implicit owner row
// (empty hash) is claimed rather than duplicated. Runs inside tx, with users locked.
func registerUser(ctx context.Context, tx pgx.Tx, username, password string) int64 {
	_, err := tx.Exec(ctx, "LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
	must(err)
	var existing int64
	must(tx.QueryRow(ctx, "SELECT count(*) FROM users").Scan(&existing))
	var orphan int64
	err = tx.QueryRow(ctx, "SELECT id FROM users WHERE password_hash = '' ORDER BY id LIMIT 1").Scan(&orphan)
	if err == nil {
		_, err = tx.Exec(ctx, `UPDATE users SET username = $1, password_hash = $2, role = 'admin',
			must_change_password = false WHERE id = $3`, strings.TrimSpace(username), hashPassword(password), orphan)
		must(err)
		return orphan
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		panic(err)
	}
	role := "user"
	if existing == 0 {
		role = "admin"
	}
	var id int64
	must(tx.QueryRow(ctx, "INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3) RETURNING id",
		strings.TrimSpace(username), hashPassword(password), role).Scan(&id))
	return id
}

// ── /api/v1/auth ───────────────────────────────────────────────────────────────

func loginBody(u *user) map[string]any {
	return map[string]any{"id": u.ID, "username": u.Username, "role": u.Role, "must_change_password": u.MustChangePassword}
}

func (s *Server) apiLogin(c *ctx) {
	b := c.body()
	username := strings.TrimSpace(str(b, "username"))
	password := str(b, "password")
	if username == "" || password == "" {
		c.error("Username and password are required.", 400)
		return
	}
	u, msg, status := s.checkPassword(c, username, password)
	if u == nil {
		c.error(msg, status)
		return
	}
	s.finishLogin(c, u, "password")
	c.json(loginBody(u))
}

// checkPassword applies the lockout and records the outcome; shared with the HTML form.
func (s *Server) checkPassword(c *ctx, username, password string) (*user, string, int) {
	ctx := c.Context()
	if s.lockedOut(ctx, username) {
		s.auditSignInFailed(c, username, "", "locked")
		return nil, "Too many failed attempts. Try again shortly.", 429
	}
	u := s.userByName(ctx, s.DB, username)
	if u == nil || u.PasswordHash == "" || !verifyPassword(u.PasswordHash, password) {
		s.recordFailure(ctx, username)
		var uid string
		if u != nil {
			uid = userIDString(u.ID) // the account exists; only the password was wrong
		}
		s.auditSignInFailed(c, username, uid, "bad_password")
		return nil, "Wrong username or password.", 401
	}
	return u, "", 0
}

// finishLogin is what every successful sign-in ends with: the failure counters
// clear, last_login_at moves, and a server-side session starts (audit
// signin.ok). method names how they proved it: "password" or "oidc".
func (s *Server) finishLogin(c *ctx, u *user, method string) {
	s.clearFailures(c.Context(), s.DB, u.Username)
	must(s.markLogin(c.Context(), u.ID))
	s.startSession(c, u, method)
}

// startSession opens the session row and records signin.ok. The cookie carries
// only a random token; gokit's Manager owns the row and the Set-Cookie header.
func (s *Server) startSession(c *ctx, u *user, method string) {
	uid := userIDString(u.ID)
	_, sess, err := s.sessions.Start(c.Context(), c.w, uid, deviceLabel(c.r))
	must(err)
	ip, userAgent := audit.RequestInfo(c.r, clientKey(c.r))
	audit.Activity(c.Context(), s.auditSink, audit.Event{
		Type: audit.SignInOK, UserID: uid, Login: u.Username, Method: method,
		SessionID: shortID(sess.ID), IP: ip, UserAgent: userAgent,
	})
}

// auditSignInFailed records a rejected sign-in attempt. login is what was typed
// (never the password); userID is "" unless the account was resolved.
func (s *Server) auditSignInFailed(c *ctx, login, userID, reason string) {
	ip, userAgent := audit.RequestInfo(c.r, clientKey(c.r))
	audit.Activity(c.Context(), s.auditSink, audit.Event{
		Type: audit.SignInFailed, UserID: userID, Login: login, Reason: reason, IP: ip, UserAgent: userAgent,
	})
}

// markLogin stamps last_login_at; separate from the session row because news
// has kept that column since Flask.
func (s *Server) markLogin(ctx context.Context, id int64) error {
	_, err := s.DB.Exec(ctx, "UPDATE users SET last_login_at = now() WHERE id = $1", id)
	return err
}

// signOut ends the request's session (Manager.End deletes the row, clears the
// cookie and records the sign-out). A request without a session is not an
// error; a server with no database has nothing to end.
func (s *Server) signOut(c *ctx) {
	if s.sessions != nil {
		must(s.sessions.End(c.Context(), c.w, c.r))
	}
}

// register validates like both front ends; returns the new user, or an error message + status.
func (s *Server) register(c *ctx, username, password string, confirm *string) (*user, string, int) {
	if username == "" {
		return nil, "Username is required.", 400
	}
	if len([]rune(username)) > 60 {
		return nil, "Username is too long.", 400
	}
	if p := passwordProblem(password, confirm); p != "" {
		return nil, p, 400
	}
	ctx := c.Context()
	if s.userByName(ctx, s.DB, username) != nil {
		return nil, "That username is taken.", 409
	}
	tx, err := s.DB.Begin(ctx)
	must(err)
	defer tx.Rollback(ctx)
	uid := registerUser(ctx, tx, username, password)
	must(tx.Commit(ctx))
	s.Log.Info("Registered user", "username", username, "id", uid)
	u := s.userByID(ctx, s.DB, uid)
	// The session row is written outside the transaction now (it lives in its
	// own table on its own connection), so sign-in happens after the commit.
	must(s.markLogin(ctx, uid))
	s.startSession(c, u, "password")
	return u, "", 0
}

func (s *Server) apiRegister(c *ctx) {
	b := c.body()
	username := strings.TrimSpace(str(b, "username"))
	password := str(b, "password")
	confirm := password
	if v, ok := b["confirm"]; ok {
		confirm, _ = v.(string)
	}
	u, msg, status := s.register(c, username, password, &confirm)
	if u == nil {
		c.error(msg, status)
		return
	}
	c.json(loginBody(u))
}

func (s *Server) apiLogout(c *ctx) {
	s.signOut(c)
	c.json(map[string]any{"ok": true})
}

func (s *Server) apiSSO(c *ctx) {
	if !s.oidcConfigured() {
		c.json(map[string]any{"enabled": false, "name": nil, "url": nil})
		return
	}
	c.json(map[string]any{"enabled": true, "name": s.oidcName(), "url": "/login/sso"})
}
