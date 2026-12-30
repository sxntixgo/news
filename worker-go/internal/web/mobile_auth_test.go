package web

// Phone sign-in, end to end against a real migrated database: the bearer half
// of authenticate(), the mobile password login (token out, no cookie), bearer
// logout, and the SSO one-time-code dance with a fake issuer. The browser-side
// flow assertions live in oidc_test.go; these are the app's side of the wire.

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	gokitoidc "github.com/sxntixgo/gokit/oidc"
)

// bearerCall is apiCall for phone apps: Authorization instead of a cookie.
func bearerCall(t *testing.T, s *Server, method, path, body, tok string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	return rec
}

// hasSessionCookie reports whether a response tried to set (or clear) the
// browser session cookie — a phone login must never do either.
func hasSessionCookie(rec *httptest.ResponseRecorder) bool {
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == "session" {
			return true
		}
	}
	return false
}

func sessionCount(t *testing.T, s *Server, where string) int {
	t.Helper()
	var n int
	must2(t, s.DB.QueryRow(context.Background(), "SELECT count(*) FROM sessions "+where).Scan(&n))
	return n
}

func TestMobilePasswordLogin(t *testing.T) {
	s := New(migratedDB(t), "test-secret", discardLogger()) // alice becomes the first account, hence admin

	// A wrong password on the mobile route fails exactly like the web one: 401,
	// no token, and a signin.failed row with the same reason.
	apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"correct horse battery"}`)
	rec := apiPost(t, s, "/api/v1/auth/login", `{"username":"alice","password":"nope-nope-nope","client":"mobile"}`)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("bad mobile login: %d, want 401", rec.Code)
	}
	var reason string
	must2(t, s.DB.QueryRow(context.Background(),
		`SELECT reason FROM audit_events WHERE type = 'signin.failed' ORDER BY time DESC LIMIT 1`).Scan(&reason))
	if reason != "bad_password" {
		t.Fatalf("failure reason = %q, want bad_password", reason)
	}

	// Unknown client values are refused rather than silently treated as mobile.
	if rec := apiPost(t, s, "/api/v1/auth/login", `{"username":"alice","password":"x","client":"watch"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("bogus client: %d, want 400", rec.Code)
	}

	rec = apiPost(t, s, "/api/v1/auth/login", `{"username":"alice","password":"correct horse battery","client":"mobile","device":"Pixel 8"}`)
	if rec.Code != 200 {
		t.Fatalf("mobile login: %d %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Token string         `json:"token"`
		User  map[string]any `json:"user"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out.Token == "" || out.User["username"] != "alice" {
		t.Fatalf("mobile login answered %s (%v)", rec.Body.String(), err)
	}
	if hasSessionCookie(rec) {
		t.Fatal("mobile login set a session cookie")
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", got)
	}
	tok := out.Token

	// The session row says it is a phone and names the device when given one.
	var n int
	must2(t, s.DB.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE device = 'phone: Pixel 8'`).Scan(&n))
	if n != 1 {
		t.Fatalf("sessions labelled \"phone: Pixel 8\" = %d, want 1", n)
	}

	// signin.ok was recorded with method password (register's row is also password).
	must2(t, s.DB.QueryRow(context.Background(),
		`SELECT count(*) FROM audit_events WHERE type = 'signin.ok' AND method = 'password'`).Scan(&n))
	if n != 2 { // register + this mobile login
		t.Fatalf("signin.ok password rows = %d, want 2", n)
	}

	// The token authenticates /api/v1/me as a bearer credential.
	if rec := bearerCall(t, s, http.MethodGet, "/api/v1/me", "", tok); rec.Code != 200 || !strings.Contains(rec.Body.String(), "alice") {
		t.Fatalf("me with bearer session: %d %s", rec.Code, rec.Body.String())
	}

	// …but never alongside a cookie: which identity should answer? Nobody.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: tok})
	if rec := do(t, s, req); rec.Code != http.StatusUnauthorized {
		t.Fatalf("bearer + cookie: %d, want 401", rec.Code)
	}

	// A malformed Authorization header is still a 401, never a fallback to the cookie.
	req = httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.Header.Set("Authorization", "Token "+tok)
	if rec := do(t, s, req); rec.Code != http.StatusUnauthorized {
		t.Fatalf("non-bearer header: %d, want 401", rec.Code)
	}

	// A bn_ value is an API token and nothing else — never a session.
	rec = apiCall(t, s, http.MethodPost, "/api/v1/me/tokens", cookieOf(t, s, "alice", "correct horse battery"), `{"name":"phone"}`)
	var tr struct{ Token string }
	if err := json.Unmarshal(rec.Body.Bytes(), &tr); err != nil || !strings.HasPrefix(tr.Token, tokenPrefix) {
		t.Fatalf("createToken: %d %s (%v)", rec.Code, rec.Body.String(), err)
	}
	if rec := bearerCall(t, s, http.MethodGet, "/api/v1/me", "", tr.Token); rec.Code != 200 {
		t.Fatalf("real API token as bearer: %d %s", rec.Code, rec.Body.String())
	}
	// A bogus bn_ is refused even while a live session cookie could answer.
	req = httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.Header.Set("Authorization", "Bearer "+tokenPrefix+"deadbeef")
	req.AddCookie(&http.Cookie{Name: sessionCookie, Value: cookieOf(t, s, "alice", "correct horse battery")})
	if rec := do(t, s, req); rec.Code != http.StatusUnauthorized {
		t.Fatalf("bogus bn_ with cookie: %d, want 401", rec.Code)
	}

	// The audit trail labels a bearer call's method. (A real feed delete is the
	// cheapest audited call whose outcome cannot drift.)
	var feedID int64
	must2(t, s.DB.QueryRow(context.Background(),
		`WITH f AS (INSERT INTO feeds (url, title) VALUES ('https://example.com/feed.xml', 'Example') RETURNING id),
		sub AS (INSERT INTO feed_subscriptions (user_id, feed_id) SELECT 1, id FROM f) SELECT id FROM f`).Scan(&feedID))
	if rec := bearerCall(t, s, http.MethodDelete, "/api/v1/feeds/"+fmt.Sprint(feedID), "", tok); rec.Code != 200 {
		t.Fatalf("delete feed: %d %s", rec.Code, rec.Body.String())
	}
	var method string
	must2(t, s.DB.QueryRow(context.Background(),
		`SELECT method FROM audit_events WHERE user_id = '1' AND method <> '' ORDER BY time DESC LIMIT 1`).Scan(&method))
	if method != "bearer" {
		t.Fatalf("audit method for bearer call = %q, want \"bearer\"", method)
	}

	// Logout over the bearer ends exactly that session and answers 204.
	rec = bearerCall(t, s, http.MethodPost, "/api/v1/auth/logout", "", tok)
	if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
		t.Fatalf("bearer logout: %d body %q, want 204 empty", rec.Code, rec.Body.String())
	}
	if n := sessionCount(t, s, "WHERE device LIKE 'phone%'"); n != 0 { // that one phone login was the only one
		t.Errorf("phone sessions after bearer logout = %d, want 0", n)
	}
	if rec := bearerCall(t, s, http.MethodGet, "/api/v1/me", "", tok); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me with logged-out token: %d, want 401", rec.Code)
	}

	// The web path is untouched: cookie login still gets its cookie and a JSON logout.
	rec = apiPost(t, s, "/api/v1/auth/login", `{"username":"alice","password":"correct horse battery"}`)
	web := cookieValue(rec, "session")
	if rec.Code != 200 || web == "" {
		t.Fatalf("web login: %d, cookie %q", rec.Code, web)
	}
	rec = apiCall(t, s, http.MethodPost, "/api/v1/auth/logout", web, `{}`)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"ok"`) {
		t.Fatalf("cookie logout: %d %s, want 200 ok", rec.Code, rec.Body.String())
	}
}

// do is a raw request through the server (for headers apiCall cannot express).
func do(t *testing.T, s *Server, req *http.Request) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	return rec
}

// cookieOf signs in over the web route and returns the session cookie.
func cookieOf(t *testing.T, s *Server, username, password string) string {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"username": username, "password": password})
	rec := apiPost(t, s, "/api/v1/auth/login", string(body))
	if rec.Code != 200 {
		t.Fatalf("web login %s: %d %s", username, rec.Code, rec.Body.String())
	}
	return cookieValue(rec, "session")
}

// ── mobile SSO ────────────────────────────────────────────────────────────────

// mobileIdP is oidc_test.go's fake issuer plus the userinfo endpoint a signed-in
// identity actually needs: discovery, tokens and userinfo (info; alice by default).
type mobileIdP struct {
	srv  *httptest.Server
	info map[string]any
}

func newMobileIdP(t *testing.T) *mobileIdP {
	t.Helper()
	m := &mobileIdP{info: map[string]any{"sub": "sub-alice", "preferred_username": "alice", "groups": []string{"news-users"}}}
	mux := http.NewServeMux()
	mux.HandleFunc("/realms/news/.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{
			"issuer":                 m.srv.URL + "/realms/news",
			"authorization_endpoint": m.srv.URL + "/idp/authorize",
			"token_endpoint":         m.srv.URL + "/idp/token",
			"userinfo_endpoint":      m.srv.URL + "/idp/userinfo",
		})
	})
	mux.HandleFunc("/idp/token", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{"access_token": "tok", "token_type": "Bearer"})
	})
	mux.HandleFunc("/idp/userinfo", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(m.info)
	})
	m.srv = httptest.NewServer(mux)
	t.Cleanup(m.srv.Close)
	return m
}

func mobileSSOServer(t *testing.T, idp *mobileIdP) *Server {
	t.Helper()
	s := New(migratedDB(t), "test-secret", discardLogger())
	env := map[string]string{
		"OIDC_ISSUER":        idp.srv.URL + "/realms/news",
		"OIDC_CLIENT_ID":     "news",
		"OIDC_CLIENT_SECRET": "s3cret",
		"OIDC_REDIRECT_URI":  "https://news.example/login/sso/callback",
	}
	s.Getenv = func(k string) string { return env[k] }
	return s
}

func newVerifier(t *testing.T) (verifier, challenge string) {
	t.Helper()
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		t.Fatal(err)
	}
	verifier = b64.EncodeToString(b[:])
	return verifier, gokitoidc.PKCEChallenge(verifier)
}

// startMobileFlow runs the app's half: GET /login/sso?client=mobile and returns
// (flow cookie, state sent to the provider, verifier the app kept).
func startMobileFlow(t *testing.T, s *Server) (flow, state, verifier string) {
	t.Helper()
	var challenge string
	verifier, challenge = newVerifier(t)
	rec := ssoGet(t, s, "/login/sso?client=mobile&code_challenge="+url.QueryEscape(challenge), "")
	if rec.Code != http.StatusFound {
		t.Fatalf("mobile ssoStart: %d (body: %s)", rec.Code, rec.Body.String())
	}
	loc := rec.Header().Get("Location")
	i := strings.Index(loc, "?")
	q, err := url.ParseQuery(loc[i+1:])
	if err != nil {
		t.Fatalf("authorize URL %q: %v", loc, err)
	}
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == flowCookie && ck.Value != "" {
			flow = ck.Value
		}
	}
	if flow == "" {
		t.Fatal("mobile ssoStart set no flow cookie")
	}
	return flow, q.Get("state"), verifier
}

// callback drives the provider's return leg and returns the Location (the app's
// redirect) so each test can decide what it should carry.
func callback(t *testing.T, s *Server, flow, state string) string {
	t.Helper()
	rec := ssoGet(t, s, "/login/sso/callback?code=idp-code&state="+url.QueryEscape(state), flow)
	if rec.Code != http.StatusFound {
		t.Fatalf("mobile callback: %d (body: %s)", rec.Code, rec.Body.String())
	}
	return rec.Header().Get("Location")
}

func exchange(t *testing.T, s *Server, body string) (*httptest.ResponseRecorder, struct {
	Token string         `json:"token"`
	User  map[string]any `json:"user"`
}) {
	t.Helper()
	rec := apiPost(t, s, "/api/v1/auth/sso/exchange", body)
	var out struct {
		Token string         `json:"token"`
		User  map[string]any `json:"user"`
	}
	json.Unmarshal(rec.Body.Bytes(), &out) // failures answer {"error":…}; left zero
	return rec, out
}

func TestMobileSSOStartValidation(t *testing.T) {
	s := ssoTestServer(newFakeIdP(t, 0, true))

	// A phone attempt without the app's PKCE challenge has no redeemable handoff.
	if rec := ssoGet(t, s, "/login/sso?client=mobile", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("mobile without challenge: %d, want 400 (body: %s)", rec.Code, rec.Body.String())
	}
	// The challenge must be a real S256 value.
	if rec := ssoGet(t, s, "/login/sso?client=mobile&code_challenge=shorty", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("mobile with junk challenge: %d, want 400", rec.Code)
	}
	// A browser has no verifier to show anyone; its PKCE stays server-side.
	if rec := ssoGet(t, s, "/login/sso?code_challenge="+strings.Repeat("A", 43), ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("web with challenge: %d, want 400", rec.Code)
	}
	// The web flow without one is untouched.
	if rec := ssoGet(t, s, "/login/sso?client=web", ""); rec.Code != http.StatusFound {
		t.Fatalf("plain web attempt: %d, want 302", rec.Code)
	}
}

func TestMobileSSOCodeExchange(t *testing.T) {
	s := mobileSSOServer(t, newMobileIdP(t))
	if rec := apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"correct horse battery"}`); rec.Code != 200 {
		t.Fatalf("register: %d", rec.Code)
	}

	flow, state, verifier := startMobileFlow(t, s)

	// The provider's redirect hands the app a one-time code on its fixed scheme.
	loc := callback(t, s, flow, state)
	const prefix = ssoAppRedirect + "?code="
	if !strings.HasPrefix(loc, prefix) {
		t.Fatalf("callback Location = %q, want %s<code>", loc, prefix)
	}
	code := strings.TrimPrefix(loc, prefix)
	if len(code) != 43 || code == "" {
		t.Fatalf("one-time code = %q, want 43 base64url chars", code)
	}
	var n int
	must2(t, s.DB.QueryRow(context.Background(), `SELECT count(*) FROM sso_codes`).Scan(&n))
	if n != 1 {
		t.Fatalf("sso_codes rows = %d, want 1", n)
	}

	rec, out := exchange(t, s, `{"code":"`+code+`","code_verifier":"`+verifier+`","device":"Pixel 8"}`)
	if rec.Code != 200 || out.Token == "" || out.User["username"] != "alice" {
		t.Fatalf("exchange: %d %s", rec.Code, rec.Body.String())
	}
	if rec := bearerCall(t, s, http.MethodGet, "/api/v1/me", "", out.Token); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"can_change_password":false`) {
		t.Fatalf("me with exchanged token: %d %s", rec.Code, rec.Body.String())
	}
	must2(t, s.DB.QueryRow(context.Background(),
		`SELECT count(*) FROM sessions WHERE device = 'phone: Pixel 8'`).Scan(&n))
	if n != 1 {
		t.Errorf("sessions labelled \"phone: Pixel 8\" = %d, want 1", n)
	}
	var method string
	must2(t, s.DB.QueryRow(context.Background(),
		`SELECT method FROM audit_events WHERE type = 'signin.ok' ORDER BY time DESC LIMIT 1`).Scan(&method))
	if method != "oidc" {
		t.Errorf("signin.ok method = %q, want \"oidc\"", method)
	}

	// Spent is spent: the same code cannot buy a second session.
	if rec, _ := exchange(t, s, `{"code":"`+code+`","code_verifier":"`+verifier+`"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("reused code: %d, want 400", rec.Code)
	}

	// Every refusal records the failure.
	var reason string
	must2(t, s.DB.QueryRow(context.Background(),
		`SELECT reason FROM audit_events WHERE type = 'signin.failed' ORDER BY time DESC LIMIT 1`).Scan(&reason))
	if reason != "sso_exchange" {
		t.Errorf("failure reason = %q, want sso_exchange", reason)
	}
}

func TestMobileSSOCodeRefusals(t *testing.T) {
	s := mobileSSOServer(t, newMobileIdP(t))
	if rec := apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"correct horse battery"}`); rec.Code != 200 {
		t.Fatalf("register: %d", rec.Code)
	}

	// A wrong verifier loses — and burns the code on the way out, so it cannot
	// be retried with guesses.
	flow, state, verifier := startMobileFlow(t, s)
	code := strings.TrimPrefix(callback(t, s, flow, state), ssoAppRedirect+"?code=")
	if rec, _ := exchange(t, s, `{"code":"`+code+`","code_verifier":"`+strings.Repeat("z", 43)+`"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("wrong verifier: %d, want 400", rec.Code)
	}
	var n int
	must2(t, s.DB.QueryRow(context.Background(), `SELECT count(*) FROM sso_codes`).Scan(&n))
	if n != 0 {
		t.Fatalf("sso_codes after failed exchange = %d, want 0 (the code must die on first use)", n)
	}
	if rec, _ := exchange(t, s, `{"code":"`+code+`","code_verifier":"`+verifier+`"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("right verifier after a burned code: %d, want 400", rec.Code)
	}

	// An unredeemed code expires: two minutes is all the redirect hop needs.
	flow, state, verifier = startMobileFlow(t, s)
	code = strings.TrimPrefix(callback(t, s, flow, state), ssoAppRedirect+"?code=")
	_, uerr := s.DB.Exec(context.Background(), // expire it by hand; the sweep would do this hourly
		`UPDATE sso_codes SET expires_at = now() - interval '30 seconds'`)
	must2(t, uerr)
	if rec, _ := exchange(t, s, `{"code":"`+code+`","code_verifier":"`+verifier+`"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("expired code: %d, want 400", rec.Code)
	}

	// A code nobody ever claimed simply ages out of the table.
	flow, state, _ = startMobileFlow(t, s)
	callback(t, s, flow, state)
	_, uerr = s.DB.Exec(context.Background(),
		`UPDATE sso_codes SET expires_at = now() - interval '1 minute'`)
	must2(t, uerr)
	if gone, err := deleteExpiredSSOCodes(context.Background(), s.DB); err != nil || gone != 1 {
		t.Fatalf("sweep deleted %d rows (%v), want 1", gone, err)
	}

	// Missing fields are the same refusal, with nothing to attribute.
	if rec, _ := exchange(t, s, `{"code":"","code_verifier":""}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty exchange: %d, want 400", rec.Code)
	}
}

// The subject and the verified e-mail find people; a user name only bridges an account that was
// never linked, once.
func TestSSOLinksBySubjectAndVerifiedEmail(t *testing.T) {
	idp := newMobileIdP(t)
	s := mobileSSOServer(t, idp)
	ctx := context.Background()
	signIn := func(info map[string]any) string {
		t.Helper()
		info["groups"] = []string{"news-users"}
		idp.info = info
		flow, state, _ := startMobileFlow(t, s)
		return callback(t, s, flow, state)
	}
	owner := func(subject string) (name, email string) {
		t.Helper()
		err := s.DB.QueryRow(ctx, `SELECT u.username, u.email FROM user_sso l JOIN users u ON u.id = l.user_id
			WHERE l.subject = $1`, subject).Scan(&name, &email)
		if err != nil {
			t.Fatalf("subject %s: %v", subject, err)
		}
		return name, email
	}
	if _, err := s.DB.Exec(ctx, "INSERT INTO users (username, password_hash, role) VALUES ('erin', 'x', 'user')"); err != nil {
		t.Fatal(err)
	}

	// An account from before links were kept: its name bridges it once, and the link and the
	// e-mail are recorded.
	signIn(map[string]any{"sub": "authentik-1", "preferred_username": "erin", "email": "Erin@Example.com", "email_verified": true})
	if name, email := owner("authentik-1"); name != "erin" || email != "erin@example.com" {
		t.Fatalf("first sign-in linked %q <%s>, want erin <erin@example.com>", name, email)
	}
	// A new provider: another subject and user name, the same verified e-mail.
	signIn(map[string]any{"sub": "authelia-1", "preferred_username": "erin.w", "email": "erin@example.com", "email_verified": true})
	if name, _ := owner("authelia-1"); name != "erin" {
		t.Fatalf("new provider linked %q, want erin", name)
	}
	// An unverified e-mail finds nobody, and a stranger with a linked account's name gets an
	// account named by the subject.
	signIn(map[string]any{"sub": "someone-else", "preferred_username": "erin", "email": "erin@example.com", "email_verified": false})
	if name, email := owner("someone-else"); name != "someone-else" || email != "" {
		t.Fatalf("stranger linked to %q <%s>, want a new account someone-else", name, email)
	}
	var n int
	if err := s.DB.QueryRow(ctx, "SELECT count(*) FROM users").Scan(&n); err != nil || n != 2 {
		t.Fatalf("users = %d (%v), want erin and someone-else", n, err)
	}
	// No subject: refused.
	if loc := signIn(map[string]any{"preferred_username": "gina"}); !strings.HasSuffix(loc, "error=sso_no_account") {
		t.Fatalf("no subject: %q, want sso_no_account", loc)
	}
}
