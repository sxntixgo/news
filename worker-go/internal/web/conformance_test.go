package web

// The app owns the migration, so gokit's conformance suites must pass against
// news' real test database (migration 9d4e6a8c2f71 via internal/migrate), not
// just against gokit's own in-memory stores. Each subtest gets a "fresh" store
// by wiping the table first — one shared database per suite run keeps it cheap.
// Everything here skips without NEWS_GO_TEST_DATABASE_URL, like the migrate tests.

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	pgxstd "github.com/jackc/pgx/v5/stdlib"
	"github.com/sxntixgo/gokit/audit"
	"github.com/sxntixgo/gokit/audit/audittest"
	"github.com/sxntixgo/gokit/audit/sqlaudit"
	"github.com/sxntixgo/gokit/session"
	"github.com/sxntixgo/gokit/session/sessiontest"
	"github.com/sxntixgo/gokit/session/sqlstore"
	"github.com/sxntixgo/news/worker-go/internal/migrate"
)

var dbSeq atomic.Int64

// migratedDB creates a throwaway database, runs the whole migration chain on it
// and returns a connected pool (dropped when the test ends).
func migratedDB(t *testing.T) *pgxpool.Pool {
	t.Helper()
	admin := os.Getenv("NEWS_GO_TEST_DATABASE_URL")
	if admin == "" {
		t.Skip("NEWS_GO_TEST_DATABASE_URL not set — skipping database-backed web tests")
	}
	name := fmt.Sprintf("w1_%d_%d", os.Getpid(), dbSeq.Add(1))
	url := admin[:strings.LastIndex(admin, "/")] + "/" + name

	ctx := context.Background()
	exec := func(stmt string) error {
		conn, err := pgx.Connect(ctx, admin)
		if err != nil {
			return err
		}
		defer conn.Close(ctx)
		_, err = conn.Exec(ctx, stmt)
		return err
	}
	if err := exec("CREATE DATABASE " + name); err != nil {
		t.Fatalf("create %s: %v", name, err)
	}
	t.Cleanup(func() { _ = exec("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)") })

	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatalf("connect %s: %v", name, err)
	}
	t.Cleanup(pool.Close)
	if err := migrate.Up(ctx, pool); err != nil {
		t.Fatalf("migrate %s: %v", name, err)
	}
	return pool
}

func TestSessionStoreConformance(t *testing.T) {
	pool := migratedDB(t)
	db := pgxstd.OpenDBFromPool(pool)
	sessiontest.Conformance(t, func() session.Store {
		if _, err := db.Exec(`DELETE FROM ` + sessionsTable); err != nil {
			t.Fatalf("wipe %s: %v", sessionsTable, err)
		}
		return sqlstore.New(db, sqlstore.Postgres, sessionsTable)
	})
}

func TestAuditStoreConformance(t *testing.T) {
	pool := migratedDB(t)
	db := pgxstd.OpenDBFromPool(pool)
	audittest.Conformance(t, func() audittest.Store {
		if _, err := db.Exec(`DELETE FROM ` + auditTable); err != nil {
			t.Fatalf("wipe %s: %v", auditTable, err)
		}
		return sqlaudit.New(db, sqlstore.Postgres, auditTable)
	})
}

// Named delete events are activity: Type "activity", the name in Action,
// findable by target — that is what an admin screen would query.
func TestDeleteEventIsActivity(t *testing.T) {
	pool := migratedDB(t)
	s := New(pool, "test-secret", discardLogger())
	r := httptest.NewRequest(http.MethodDelete, "/api/v1/feeds/42", nil)
	s.deleteEvent(r, 7, "feed.delete", "feed:42")
	got, err := sqlaudit.New(pgxstd.OpenDBFromPool(pool), sqlstore.Postgres, auditTable).
		ListTarget(context.Background(), "feed:42", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Type != audit.ActivityType || got[0].Action != "feed.delete" ||
		got[0].UserID != "7" || got[0].Target != "feed:42" {
		t.Fatalf("events for feed:42 = %+v", got)
	}
}

// The whole sign-in lifecycle against the real chain: register starts a session
// row and records signin.ok, /me reads it back from the database (not the
// cookie), logout deletes the row. This is what the signed-cookie code could
// never do — revoke server-side, leave a trail.
func TestSignInLifecycle(t *testing.T) {
	pool := migratedDB(t)
	s := New(pool, "test-secret", discardLogger())

	rec := apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"correct horse battery"}`)
	if rec.Code != 200 {
		t.Fatalf("register: %d %s", rec.Code, rec.Body.String())
	}
	token := cookieValue(rec, "session")
	if token == "" {
		t.Fatal("register set no session cookie")
	}

	// The row exists, keyed by the user id as a string.
	var n int
	must2(t, pool.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE user_id = '1'`).Scan(&n))
	if n != 1 {
		t.Fatalf("sessions rows for user 1 = %d, want 1", n)
	}

	// signin.ok: method password, the session hash prefix, alice as login.
	// (Manager also files its own session.start row; filter to the app's event.)
	var mtype, method, login string
	must2(t, pool.QueryRow(context.Background(),
		`SELECT type, method, login FROM audit_events WHERE type = 'signin.ok'`).Scan(&mtype, &method, &login))
	if mtype != audit.SignInOK || method != "password" || login != "alice" {
		t.Fatalf("audit row = %q/%q/%q, want signin.ok/password/alice", mtype, method, login)
	}

	// /me reads the session from the database.
	rec = apiGet(t, s, "/api/v1/me", token)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "alice") {
		t.Fatalf("me with cookie: %d %s", rec.Code, rec.Body.String())
	}

	// Logout kills the row; the same cookie is now anonymous.
	rec = apiCall(t, s, http.MethodPost, "/api/v1/auth/logout", token, `{}`)
	if rec.Code != 200 {
		t.Fatalf("logout: %d", rec.Code)
	}
	must2(t, pool.QueryRow(context.Background(), `SELECT count(*) FROM sessions`).Scan(&n))
	if n != 0 {
		t.Fatalf("sessions rows after logout = %d, want 0", n)
	}
	if rec := apiGet(t, s, "/api/v1/me", token); rec.Code != 401 {
		t.Fatalf("me after logout: %d, want 401", rec.Code)
	}
}

// A failed sign-in lands in the trail with a short reason and no session row.
func TestFailedSignInIsRecorded(t *testing.T) {
	pool := migratedDB(t)
	s := New(pool, "test-secret", discardLogger())
	apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"correct horse battery"}`)

	rec := apiPost(t, s, "/api/v1/auth/login", `{"username":"alice","password":"wrong-password"}`)
	if rec.Code != 401 {
		t.Fatalf("bad login: %d", rec.Code)
	}
	var mtype, reason string
	must2(t, pool.QueryRow(context.Background(),
		`SELECT type, reason FROM audit_events WHERE type = 'signin.failed' ORDER BY time DESC LIMIT 1`).
		Scan(&mtype, &reason))
	if reason != "bad_password" {
		t.Fatalf("failure reason = %q, want bad_password", reason)
	}
}

// Password change is a privilege change: the request's session rotates (the old
// token dies) and every other session of the account goes with it.
func TestPasswordChangeRotatesSessions(t *testing.T) {
	pool := migratedDB(t)
	s := New(pool, "test-secret", discardLogger())

	rec := apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"correct horse battery"}`)
	current := cookieValue(rec, "session")
	other := loginCookie(t, s, "alice", "correct horse battery") // a second device

	rec = apiCall(t, s, http.MethodPost, "/api/v1/me/password", current,
		`{"current":"correct horse battery","new":"a brand new password","confirm":"a brand new password"}`)
	if rec.Code != 200 {
		t.Fatalf("password change: %d %s", rec.Code, rec.Body.String())
	}
	rotated := cookieValue(rec, "session")
	if rotated == "" || rotated == current {
		t.Fatal("password change did not rotate the session token")
	}
	if rec := apiGet(t, s, "/api/v1/me", current); rec.Code != 401 {
		t.Fatalf("pre-change token still works: %d", rec.Code)
	}
	if rec := apiGet(t, s, "/api/v1/me", other); rec.Code != 401 {
		t.Fatalf("other device's session survived a password change: %d", rec.Code)
	}
	if rec := apiGet(t, s, "/api/v1/me", rotated); rec.Code != 200 {
		t.Fatalf("rotated token rejected: %d", rec.Code)
	}
}

// Deleting (unfollowing) a feed records the named event with its typed target. The caller must
// follow it, so register through the API first and subscribe the first account (id 1).
func TestDeleteFeedRecordsEvent(t *testing.T) {
	pool := migratedDB(t)
	s := New(pool, "test-secret", discardLogger())
	rec := apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"correct horse battery"}`)
	if rec.Code != 200 {
		t.Fatalf("register: %d", rec.Code)
	}
	token := cookieValue(rec, "session")

	var id int64
	must2(t, pool.QueryRow(context.Background(),
		`WITH f AS (INSERT INTO feeds (url, title) VALUES ('https://example.com/feed.xml', 'Example') RETURNING id),
		sub AS (INSERT INTO feed_subscriptions (user_id, feed_id) SELECT 1, id FROM f) SELECT id FROM f`).Scan(&id))

	rec = apiCall(t, s, http.MethodDelete, "/api/v1/feeds/"+fmt.Sprint(id), token, ``)
	if rec.Code != 200 {
		t.Fatalf("delete feed: %d %s", rec.Code, rec.Body.String())
	}
	var action, target string
	must2(t, pool.QueryRow(context.Background(),
		`SELECT action, target FROM audit_events WHERE type = 'activity' AND action = 'feed.delete'`).
		Scan(&action, &target))
	if target != fmt.Sprintf("feed:%d", id) {
		t.Fatalf("event target = %q, want feed:%d", target, id)
	}
}

// helpers ----------------------------------------------------------------------

// testLog keeps what test servers log, so registration can read the first-run setup code the way
// an operator would; discardLogger is that logger (the name predates the capture).
var testLog struct {
	sync.Mutex
	bytes.Buffer
}

type testLogWriter struct{}

func (testLogWriter) Write(p []byte) (int, error) {
	testLog.Lock()
	defer testLog.Unlock()
	return testLog.Buffer.Write(p)
}

func discardLogger() *slog.Logger { return slog.New(slog.NewTextHandler(testLogWriter{}, nil)) }

var setupCodeRE = regexp.MustCompile(`enter code ([0-9A-Z-]+)`)

// lastSetupCode is the code the most recently started test server printed.
func lastSetupCode() string {
	testLog.Lock()
	defer testLog.Unlock()
	m := setupCodeRE.FindAllStringSubmatch(testLog.String(), -1)
	if len(m) == 0 {
		return ""
	}
	return m[len(m)-1][1]
}

func apiPost(t *testing.T, s *Server, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	if path == "/api/v1/auth/register" { // the first admin needs the setup code; later ones ignore it
		var m map[string]any
		if json.Unmarshal([]byte(body), &m) == nil {
			m["setup_code"] = lastSetupCode()
			b, _ := json.Marshal(m)
			body = string(b)
		}
	}
	return apiCall(t, s, http.MethodPost, path, "", body)
}

func apiGet(t *testing.T, s *Server, path, token string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if token != "" {
		req.AddCookie(&http.Cookie{Name: "session", Value: token})
	}
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	return rec
}

func apiCall(t *testing.T, s *Server, method, path, token, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.AddCookie(&http.Cookie{Name: "session", Value: token})
	}
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	return rec
}

func cookieValue(rec *httptest.ResponseRecorder, name string) string {
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == name && ck.Value != "" {
			return ck.Value
		}
	}
	return ""
}

// loginCookie signs in through the API and returns the session token.
func loginCookie(t *testing.T, s *Server, username, password string) string {
	t.Helper()
	rec := apiPost(t, s, "/api/v1/auth/login", `{"username":"`+username+`","password":"`+password+`"}`)
	if rec.Code != 200 {
		t.Fatalf("login %s: %d %s", username, rec.Code, rec.Body.String())
	}
	token := cookieValue(rec, "session")
	if token == "" {
		t.Fatal("login set no session cookie")
	}
	return token
}

func must2(t *testing.T, err error) {
	t.Helper()
	if err != nil && err != sql.ErrNoRows {
		t.Fatal(err)
	}
}
