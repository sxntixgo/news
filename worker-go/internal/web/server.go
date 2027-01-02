// Package web is the news web server: the JSON API under /api/v1, the four server-rendered routes
// (/login, /register, /logout, /health) and single sign-on. It is a port of the Flask app in
// , judged by the black-box suite in api-contract/: same routes, statuses, bodies, cookies.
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
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	pgxstd "github.com/jackc/pgx/v5/stdlib"
	"github.com/sxntixgo/gokit/accounts"
	"github.com/sxntixgo/gokit/audit"
	"github.com/sxntixgo/gokit/audit/sqlaudit"
	"github.com/sxntixgo/gokit/feedback"
	"github.com/sxntixgo/gokit/feedback/sqlfeedback"
	"github.com/sxntixgo/gokit/rolemap"
	"github.com/sxntixgo/gokit/session"
	"github.com/sxntixgo/gokit/session/sqlstore"
	"github.com/sxntixgo/gokit/setup"
	"github.com/sxntixgo/gokit/ssoconfig"
	"github.com/sxntixgo/news/worker-go/internal/config"
)

// Server holds what every handler needs.
type Server struct {
	DB         *pgxpool.Pool
	Log        *slog.Logger
	OllamaEnv  string        // OLLAMA_HOST, normalized
	LLMTimeout time.Duration // OLLAMA_TIMEOUT
	Getenv     func(string) string
	Cfg        *config.Config // model defaults, threshold, snippet size; nil in tests
	WebDir     string         // WEB_DIR: built SPA (web/dist); empty disables serving it

	sessions   *session.Manager // server-side sign-in; nil when there is no pool (unit-test servers)
	sessStore  *sqlstore.Store  // DeleteUserExcept lives here, not on the Manager
	auditSink  audit.Sink       // rows + log copy for every recorded event
	auditStore *sqlaudit.Store  // the rows again, for Settings, Activity
	flowKey    []byte           // sealing key for the pending-SSO cookie (deriveFlowKey)
	handler    http.Handler     // router, wrapped in session + audit middleware when there is a pool
	router     *router
	// feedback is the Feedback button's handler (gokit), made once by feedbackHandler.
	feedback     http.Handler
	feedbackOnce sync.Once
	// fbStore keeps the feedback settings an admin saves (nil without a pool or a usable
	// APP_SECRET); fbMgr is made from it with feedbackHandler, fbUnavailable says why not.
	fbStore       *sqlfeedback.Store
	fbMgr         *feedback.Manager
	fbUnavailable string
	oidc          *oidcState
	// ssoMgr holds the SSO settings an admin saves in the app (gokit ssoconfig);
	// nil without a pool or without a usable APP_SECRET (ssoUnavailable
	// says why). OIDC_ISSUER in the environment wins over it, per request.
	ssoMgr         *ssoconfig.Manager
	ssoUnavailable string
	// roles maps the IdP's groups claim to "admin" / "user" (news-admins,
	// news-users; NEWS_SSO_GROUPS overrides). Checked at every SSO sign-in.
	roles rolemap.Map
	// gate is the first-run setup gate (setup.go); nil without a pool or when it failed to start.
	gate *setup.Gate
	// accounts holds the rules of Settings, Users: roles, who waits, registration.
	accounts *accounts.Manager
}

// New builds a server. secret is APP_SECRET: it no longer signs sessions
// (those are rows now), only the short-lived SSO flow cookie. A nil pool — the
// unit-test servers that never reach the database — leaves the session and
// audit middleware out of the chain; nothing there can work without a store.
func New(pool *pgxpool.Pool, secret string, log *slog.Logger) *Server {
	s := &Server{DB: pool, Log: log, Getenv: os.Getenv, flowKey: deriveFlowKey(secret)}
	s.oidc = &oidcState{}
	if pool != nil {
		db := pgxstd.OpenDBFromPool(pool)
		// The trail: rows in audit_events plus a slog copy, so a broken table
		// still leaves operator-visible events.
		s.auditStore = sqlaudit.New(db, sqlstore.Postgres, auditTable)
		s.auditSink = audit.Multi(s.auditStore, audit.NewSlog(log))
		s.sessions, s.sessStore = newSessions(db, s.auditSink, sessionCookieSecure(s.Getenv))
		s.ssoMgr, s.ssoUnavailable = newSSOManager(db, secret, s.auditSink, log)
		s.fbStore = newFeedbackStore(db, secret)
		s.gate = newSetupGate(pool, s.auditSink, log)
	}
	s.roles = ssoRoles(log)
	s.accounts = s.newAccounts()
	s.routes()
	var h http.Handler = http.HandlerFunc(s.dispatch)
	if s.sessions != nil {
		h = audit.Middleware(audit.MiddlewareConfig{
			Sink:     s.auditSink,
			Who:      s.auditWho,
			ClientIP: clientKey, // no trusted-proxy logic in this app
			Skip: func(r *http.Request) bool {
				// Health checks are noise; the sign-in and sign-out routes
				// record their own events (signin.ok/failed, session end), so a
				// generic http.post row would only duplicate them.
				switch r.URL.Path {
				case "/health", "/login", "/register", "/logout",
					"/api/v1/auth/login", "/api/v1/auth/register", "/api/v1/auth/logout",
					"/api/v1/auth/sso/exchange":
					return true
				}
				return false
			},
		})(h)
		h = s.sessions.Middleware(h) // outermost: audit's Who sees the resolved session in ctx
	}
	s.handler = h
	return s
}

// dispatch is ServeHTTP's inner half: recover, then route. The middleware chain
// (when present) wraps this, so a panic still answers 500 with the recorded
// status intact.
func (s *Server) dispatch(w http.ResponseWriter, r *http.Request) {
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

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) { s.handler.ServeHTTP(w, r) }

// auditWho attributes a recorded API call: news' machine auth is the
// Authorization: Bearer token resolved inside the handler (api_token), and a
// browser session was loaded into the context by the session middleware. A
// phone app authenticates with its session token in the header — same rule as
// authenticate(): it counts only when the middleware resolved it and no cookie
// rides along. A request carrying both kinds names nobody.
func (s *Server) auditWho(r *http.Request) (userID, sessionPrefix, method string) {
	sess, haveSess := session.FromContext(r.Context())
	if r.Header.Get("Authorization") != "" {
		if bearerSessionCall(r) { // implies the middleware resolved a session and no cookie rides along
			return sess.UserID, shortID(sess.ID), "bearer"
		}
		return "", "", "api_token"
	}
	if haveSess {
		return sess.UserID, shortID(sess.ID), "cookie"
	}
	return "", "", ""
}

// ── request context ────────────────────────────────────────────────────────────

type ctx struct {
	s      *Server
	w      http.ResponseWriter
	r      *http.Request
	params map[string]string
	userID int64 // set by authentication
	// bearerSession marks a request authenticated by a session token in the
	// Authorization header (a phone app): its logout answers 204 and its audit
	// row says "bearer".
	bearerSession bool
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

func (c *ctx) json(v any) { writeJSON(c.w, 200, v) }

func (c *ctx) error(msg string, status int) { writeError(c.w, msg, status) }

func (c *ctx) redirect(to string) {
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
