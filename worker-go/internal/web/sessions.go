package web

// Server-side sessions and the audit trail, on gokit v0.2.0 (session.Manager +
// sqlstore over the same pgx pool; sqlaudit for the events). The Flask-era
// signed cookie this replaces carried the user id itself — nothing could revoke
// it before expiry, and a sign-in left no trace. Now the cookie holds a random
// token, the row lives in `sessions` (migration 9d4e6a8c2f71), and every
// lifecycle step plus every state-changing API call lands in `audit_events`.

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"log/slog"
	"net"
	"net/http"
	"strconv"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgxpool"
	pgxstd "github.com/jackc/pgx/v5/stdlib"
	"github.com/sxntixgo/gokit/audit"
	"github.com/sxntixgo/gokit/audit/sqlaudit"
	"github.com/sxntixgo/gokit/session"
	"github.com/sxntixgo/gokit/session/sqlstore"
)

// Tables revision 9d4e6a8c2f71 creates; the DDL is gokit's own Schema() SQL.
const (
	sessionsTable = "sessions"
	auditTable    = "audit_events"
)

// sessionCookie is the browser cookie holding a session token — and its name is
// what authenticate() checks to refuse mixing a bearer session token with a
// cookie on one request.
const sessionCookie = "session"

// sessionCookiePresent reports whether the request carries a non-empty session
// cookie, whatever else it authenticates with. gokit's Load lets the cookie win
// when both are present; authenticate() refuses that combination outright, so a
// bearer session token is never silently shadowed by an old cookie.
func sessionCookiePresent(r *http.Request) bool {
	ck, err := r.Cookie(sessionCookie)
	return err == nil && ck.Value != ""
}

// auditRetention is how long audit_events rows live before the sweep drops them.
const auditRetention = 180 * 24 * time.Hour

// clientKey is the peer IP for the trail: news has no trusted-proxy logic, so
// it is RemoteAddr's host (gokit strips the port itself when this is empty).
func clientKey(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr // no port to split: keep whatever came in
}

// deviceLabel summarises the User-Agent for a session row; sqlstore rejects
// labels over gokit's 128-byte limit, so cut on a rune boundary.
func deviceLabel(r *http.Request) string {
	ua := r.UserAgent()
	if len(ua) <= session.MaxDeviceLen {
		return ua
	}
	cut := session.MaxDeviceLen
	for cut > 0 && !utf8.RuneStart(ua[cut]) {
		cut--
	}
	return ua[:cut]
}

// shortID is the first 12 chars of a session ID hash — what audit events carry
// instead of tokens (gokit's own shortID, mirrored for app-recorded events).
func shortID(id string) string {
	if len(id) > 12 {
		return id[:12]
	}
	return id
}

// newAuditSink builds the trail: rows in audit_events plus a slog copy, so a
// broken table still leaves operator-visible events. Never nil.
func newAuditSink(db *sql.DB, log *slog.Logger) audit.Sink {
	return audit.Multi(sqlaudit.New(db, sqlstore.Postgres, auditTable), audit.NewSlog(log))
}

// newSessions builds the session manager on news' own database: cookie
// "session" under path /, HttpOnly, SameSite Strict (news has no CSRF tokens —
// Strict is its protection, as before; the old cookie never set Secure and
// neither does this one), 30-day idle / 90-day absolute lifetimes. The store is
// returned too: change-password needs DeleteUserExcept, which the Manager does
// not expose.
//
// AllowBearer lets Load resolve a session from an Authorization: Bearer header,
// which is how phone-app sessions authenticate; it only widens what Load and
// the middleware accept — auth.go's authenticate() still decides who may use a
// bearer session (never together with a cookie), and API tokens keep their own
// "bn_" path there.
func newSessions(db *sql.DB, sink audit.Sink) (*session.Manager, *sqlstore.Store) {
	store := sqlstore.New(db, sqlstore.Postgres, sessionsTable)
	return session.New(session.Config{
		Store:       store,
		CookieName:  sessionCookie,
		SameSite:    http.SameSiteStrictMode,
		IdleTTL:     30 * 24 * time.Hour,
		AbsoluteTTL: 90 * 24 * time.Hour,
		AllowBearer: true,
		Audit:       sink,
		ClientIP:    clientKey, // no trusted-proxy logic in this app: RemoteAddr's host
	}), store
}

// deriveFlowKey is the sealing key for the pending-SSO flow cookie:
// HMAC-SHA256(FLASK_SECRET_KEY, "news-oidc-flow") — always 32 bytes, and the
// context string keeps it separate from anything else the app signs with.
func deriveFlowKey(secret string) []byte {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte("news-oidc-flow"))
	return mac.Sum(nil)
}

// StartMaintenance runs the hourly sweep of expired sessions and old audit
// events (one goroutine until ctx is done). It never returns on its own.
func StartMaintenance(ctx context.Context, pool *pgxpool.Pool) {
	db := pgxstd.OpenDBFromPool(pool)
	store := sqlstore.New(db, sqlstore.Postgres, sessionsTable)
	trail := sqlaudit.New(db, sqlstore.Postgres, auditTable)
	go func() {
		t := time.NewTicker(time.Hour)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-t.C:
				if n, err := store.DeleteExpired(ctx, now); err != nil {
					slog.Warn("sessions sweep failed", "err", err)
				} else if n > 0 {
					slog.Info("sessions sweep", "deleted", n)
				}
				if n, err := deleteExpiredSSOCodes(ctx, pool); err != nil {
					slog.Warn("sso code sweep failed", "err", err)
				} else if n > 0 {
					slog.Info("sso code sweep", "deleted", n)
				}
				if n, err := trail.DeleteBefore(ctx, now.Add(-auditRetention)); err != nil {
					slog.Warn("audit sweep failed", "err", err)
				} else if n > 0 {
					slog.Info("audit sweep", "deleted", n)
				}
			}
		}
	}()
}

// deleteEvent records one named activity event (feed.delete, folder.delete)
// with the object as Target. audit.Middleware files the generic row for the
// HTTP call itself; this is the human-meaningful "who deleted what".
func (s *Server) deleteEvent(r *http.Request, userID int64, action, target string) {
	ip, userAgent := audit.RequestInfo(r, clientKey(r))
	audit.Activity(r.Context(), s.auditSink, audit.Event{
		Type: audit.ActivityType, Action: action, UserID: userIDString(userID), Target: target,
		IP: ip, UserAgent: userAgent,
	})
}

// userIDString is how user ids cross into the trail and session rows: news keys
// users by int64, gokit's API carries strings. One spelling everywhere keeps
// auditWho, startSession and deleteEvent consistent.
func userIDString(id int64) string { return strconv.FormatInt(id, 10) }
