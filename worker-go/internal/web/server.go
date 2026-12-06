// Package web is the news web server: the JSON API under /api/v1, the four server-rendered routes
// (/login, /register, /logout, /health) and single sign-on. It is a port of the Flask app in
// app/, judged by the black-box suite in api-contract/: same routes, statuses, bodies, cookies.
package web

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sxntixgo/news/worker-go/internal/jobs"
)

const sessionLifetime = 90 * 24 * time.Hour

// Server holds what every handler needs.
type Server struct {
	DB         *pgxpool.Pool
	Log        *slog.Logger
	OllamaEnv  string        // OLLAMA_HOST, normalized
	LLMTimeout time.Duration // OLLAMA_TIMEOUT
	Getenv     func(string) string
	// Background runs work the Python server starts on a thread (poll, rescore, regenerate).
	Background func(name string, fn func(ctx context.Context) error)
	Jobs       *jobs.Deps

	codec  *sessionCodec
	router *router
	oidc   *oidcState
}

// New builds a server. secret is FLASK_SECRET_KEY; the same value the Python server uses keeps
// sessions valid across the two.
func New(pool *pgxpool.Pool, secret string, log *slog.Logger) *Server {
	s := &Server{DB: pool, Log: log, Getenv: os.Getenv, codec: newSessionCodec(secret, sessionLifetime)}
	s.oidc = &oidcState{}
	s.routes()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	defer func() {
		if v := recover(); v != nil {
			s.Log.Error("unhandled error", "path", r.URL.Path, "panic", fmt.Sprint(v))
			if strings.HasPrefix(r.URL.Path, apiPrefix) {
				writeError(w, "Internal error.", 500)
			} else {
				http.Error(w, "Internal Server Error", 500)
			}
		}
	}()
	s.router.serve(s, w, r)
}

// ── request context ────────────────────────────────────────────────────────────

type ctx struct {
	s       *Server
	w       http.ResponseWriter
	r       *http.Request
	params  map[string]string
	session map[string]any
	dirty   bool // session changed: write the cookie before the body
	cleared bool
	userID  int64 // set by authentication
}

func (c *ctx) Context() context.Context { return c.r.Context() }

func (c *ctx) intParam(name string) int64 {
	n, _ := strconv.ParseInt(c.params[name], 10, 64)
	return n
}

// ── responses ──────────────────────────────────────────────────────────────────

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	enc.Encode(v)
}

func writeError(w http.ResponseWriter, msg string, status int) {
	writeJSON(w, status, map[string]any{"error": msg, "status": status})
}

func (c *ctx) json(v any) {
	c.flushSession()
	writeJSON(c.w, 200, v)
}

func (c *ctx) error(msg string, status int) {
	c.flushSession()
	writeError(c.w, msg, status)
}

func (c *ctx) redirect(to string) {
	c.flushSession()
	c.w.Header().Set("Location", to)
	c.w.WriteHeader(http.StatusFound)
}

// ── request bodies ─────────────────────────────────────────────────────────────

// body is `request.get_json(silent=True) or {}`: a JSON object, or empty for anything else.
func (c *ctx) body() map[string]any {
	ct := c.r.Header.Get("Content-Type")
	if i := strings.IndexByte(ct, ';'); i >= 0 {
		ct = ct[:i]
	}
	ct = strings.TrimSpace(strings.ToLower(ct))
	if ct != "application/json" && !(strings.HasPrefix(ct, "application/") && strings.HasSuffix(ct, "+json")) {
		return map[string]any{}
	}
	var out map[string]any
	dec := json.NewDecoder(http.MaxBytesReader(c.w, c.r.Body, 16<<20))
	dec.UseNumber()
	if err := dec.Decode(&out); err != nil || out == nil {
		return map[string]any{}
	}
	return out
}

// str is `(body.get(key) or "")` for a string value.
func str(b map[string]any, key string) string {
	if v, ok := b[key].(string); ok {
		return v
	}
	return ""
}

// truthy is Python's bool() on a decoded JSON value.
func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return x != ""
	case json.Number:
		f, err := x.Float64()
		return err != nil || f != 0
	case []any:
		return len(x) > 0
	case map[string]any:
		return len(x) > 0
	}
	return true
}

// ── session ────────────────────────────────────────────────────────────────────

const sessionCookie = "session"

func (c *ctx) loadSession() {
	c.session = map[string]any{}
	if ck, err := c.r.Cookie(sessionCookie); err == nil && ck.Value != "" {
		if s, err := c.s.codec.Decode(ck.Value); err == nil {
			c.session = s
		}
	}
}

func (c *ctx) sessionUserID() int64 {
	switch v := c.session["user_id"].(type) {
	case json.Number:
		n, _ := v.Int64()
		return n
	case float64:
		return int64(v)
	case int64:
		return v
	case int:
		return int64(v)
	}
	return 0
}

// login rotates the session to hold only this user, as auth.login_user does.
func (c *ctx) login(ctx context.Context, q querier, userID int64) error {
	c.session = map[string]any{"user_id": userID, "_permanent": true}
	c.dirty = true
	_, err := q.Exec(ctx, "UPDATE users SET last_login_at = now() WHERE id = $1", userID)
	return err
}

func (c *ctx) clearSession() {
	if len(c.session) > 0 {
		c.cleared = true
	}
	c.session = map[string]any{}
	c.dirty = true
}

func (c *ctx) flushSession() {
	if !c.dirty {
		return
	}
	c.dirty = false
	if len(c.session) == 0 {
		if c.cleared {
			http.SetCookie(c.w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1,
				Expires: time.Unix(0, 0), HttpOnly: true, SameSite: http.SameSiteStrictMode})
		}
		return
	}
	val, err := c.s.codec.Encode(c.session)
	if err != nil {
		panic(err)
	}
	ck := &http.Cookie{Name: sessionCookie, Value: val, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode}
	if p, _ := c.session["_permanent"].(bool); p {
		ck.Expires = time.Now().Add(sessionLifetime).UTC()
	}
	http.SetCookie(c.w, ck)
}

// ── database helpers ───────────────────────────────────────────────────────────

type querier interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (s *Server) setting(ctx context.Context, key, def string) string {
	var v *string
	err := s.DB.QueryRow(ctx, "SELECT value FROM settings WHERE key = $1", key).Scan(&v)
	if errors.Is(err, pgx.ErrNoRows) || err != nil || v == nil {
		return def
	}
	return *v
}

func (s *Server) setSetting(ctx context.Context, q querier, key, value string) error {
	_, err := q.Exec(ctx, `INSERT INTO settings (key, value) VALUES ($1, $2)
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, key, value)
	return err
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

// iso is Python's datetime.isoformat() on a timestamptz read in UTC.
func iso(t *time.Time) any {
	if t == nil {
		return nil
	}
	u := t.UTC()
	if u.Nanosecond()/1000 == 0 {
		return u.Format("2006-01-02T15:04:05+00:00")
	}
	return u.Format("2006-01-02T15:04:05.000000+00:00")
}
