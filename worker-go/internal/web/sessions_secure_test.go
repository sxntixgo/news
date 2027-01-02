package web

// The session cookie is Secure exactly when the app advertises an https address
// through PUBLIC_URL or OIDC_REDIRECT_URI — and not on http://localhost, where a
// Secure cookie would make sign-in impossible. These tests pin the decision
// function for both variables, and that newSessions carries the flag into both
// cookies: the one Start sets and the deletion marker End clears with (browsers
// only drop the old cookie when the attributes match).

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	pgxstd "github.com/jackc/pgx/v5/stdlib"
)

func envOf(kv map[string]string) func(string) string {
	return func(name string) string { return kv[name] }
}

func TestSessionCookieSecure(t *testing.T) {
	cases := []struct {
		name string
		env  map[string]string
		want bool
	}{
		{"nothing set", nil, false},
		{"redirect uri https", map[string]string{"OIDC_REDIRECT_URI": "https://news.example/login/sso/callback"}, true},
		{"redirect uri HTTPS (scheme is case-insensitive)", map[string]string{"OIDC_REDIRECT_URI": "HTTPS://News.Example/Login/SSO/Callback"}, true},
		{"redirect uri http", map[string]string{"OIDC_REDIRECT_URI": "http://news.example/login/sso/callback"}, false},
		{"public url https", map[string]string{"PUBLIC_URL": "https://news.example"}, true},
		{"public url HTTPS with trailing slash", map[string]string{"PUBLIC_URL": "HTTPS://News.Example/"}, true},
		{"public url http (the localhost case)", map[string]string{"PUBLIC_URL": "http://localhost:8000"}, false},
		{"redirect uri wins over public url", map[string]string{
			"OIDC_REDIRECT_URI": "http://tunnel.example/login/sso/callback",
			"PUBLIC_URL":        "https://news.example",
		}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := sessionCookieSecure(envOf(c.env)); got != c.want {
				t.Errorf("sessionCookieSecure(%v) = %t, want %t", c.env, got, c.want)
			}
		})
	}
}

// The deletion marker needs no database: End clears the cookie even when the
// row cannot be reached (gokit always drops it), so a malformed token never
// consults the store — nil is enough here.
func TestNewSessionsClearCookieSecureFlag(t *testing.T) {
	for _, secure := range []bool{true, false} {
		mgr, _ := newSessions(nil, nil, secure)
		req := httptest.NewRequest(http.MethodPost, "/logout", nil)
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: "junk"}) // malformed token: the store is never consulted
		rec := httptest.NewRecorder()
		mgr.End(context.Background(), rec, req)

		line := onlySessionSetCookie(t, rec)
		if got := strings.Contains(line, "Secure"); got != secure {
			t.Errorf("secure=%t: deletion marker %q Secure mismatch: %t", secure, line, got)
		}
		for _, attr := range []string{"Path=/", "HttpOnly", "SameSite=Strict"} {
			if !strings.Contains(line, attr) {
				t.Errorf("secure=%t: deletion marker %q lacks %s", secure, line, attr)
			}
		}
	}
}

// The full lifecycle on a real store: the cookie Start sets and the one End
// clears carry the same Secure flag (a mismatched marker leaves the session in
// the browser over https).
func TestNewSessionsStartCookieSecureFlag(t *testing.T) {
	db := pgxstd.OpenDBFromPool(migratedDB(t))
	ctx := context.Background()
	for _, secure := range []bool{true, false} {
		mgr, _ := newSessions(db, nil, secure)

		rec := httptest.NewRecorder()
		token, _, err := mgr.Start(ctx, rec, "1", "laptop")
		if err != nil {
			t.Fatalf("secure=%t: Start: %v", secure, err)
		}
		line := onlySessionSetCookie(t, rec)
		if !strings.Contains(line, token) {
			t.Errorf("secure=%t: Start cookie %q carries no token", secure, line)
		}
		if got := strings.Contains(line, "Secure"); got != secure {
			t.Errorf("secure=%t: Start cookie %q Secure mismatch: %t", secure, line, got)
		}

		req := httptest.NewRequest(http.MethodPost, "/logout", nil)
		req.AddCookie(&http.Cookie{Name: sessionCookie, Value: token})
		endRec := httptest.NewRecorder()
		mgr.End(ctx, endRec, req)
		if got := strings.Contains(onlySessionSetCookie(t, endRec), "Secure"); got != secure {
			t.Errorf("secure=%t: deletion marker does not match the Start cookie", secure)
		}
	}
}

// onlySessionSetCookie returns the single Set-Cookie line for the session
// cookie — raw header text, since Secure lives on the wire.
func onlySessionSetCookie(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var got []string
	for _, line := range rec.Result().Header["Set-Cookie"] {
		if strings.HasPrefix(line, sessionCookie+"=") {
			got = append(got, line)
		}
	}
	if len(got) != 1 {
		t.Fatalf("session Set-Cookie lines = %d (%v), want 1", len(got), rec.Result().Header["Set-Cookie"])
	}
	return got[0]
}
