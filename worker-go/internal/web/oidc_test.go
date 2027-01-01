package web

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// Characterization tests for the SSO handlers: they pin what a browser and the
// api-contract suite observe — statuses, page wording, authorize-URL parameters
// and session handling — so the OIDC plumbing can change underneath them.
// None of these paths touch the database; sign-in success is covered by
// api-contract/test_sso.py against a fake provider end to end.

type fakeIdP struct {
	srv      *httptest.Server
	tokenSt  int  // status the token endpoint answers with (0 = 200)
	userinfo bool // advertise a userinfo_endpoint in the discovery document
}

func newFakeIdP(t *testing.T, tokenStatus int, userinfo bool) *fakeIdP {
	t.Helper()
	f := &fakeIdP{tokenSt: tokenStatus, userinfo: userinfo}
	mux := http.NewServeMux()
	mux.HandleFunc("/realms/news/.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		doc := map[string]any{
			"issuer":                 f.srv.URL + "/realms/news",
			"authorization_endpoint": f.srv.URL + "/idp/authorize",
			"token_endpoint":         f.srv.URL + "/idp/token",
		}
		if f.userinfo {
			doc["userinfo_endpoint"] = f.srv.URL + "/idp/userinfo"
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(doc)
	})
	mux.HandleFunc("/idp/token", func(w http.ResponseWriter, r *http.Request) {
		if f.tokenSt != 0 && f.tokenSt != http.StatusOK {
			http.Error(w, `{"error":"server_error"}`, f.tokenSt)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"access_token":"tok","token_type":"Bearer"}`)
	})
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

// ssoTestServer builds a Server with no database whose environment is the fake
// provider; idP == nil means SSO is not configured at all.
func ssoTestServer(idP *fakeIdP) *Server {
	env := map[string]string{}
	if idP != nil {
		env = map[string]string{
			"OIDC_ISSUER":        idP.srv.URL + "/realms/news",
			"OIDC_CLIENT_ID":     "news",
			"OIDC_CLIENT_SECRET": "s3cret",
			"OIDC_REDIRECT_URI":  "http://localhost:5000/login/sso/callback",
		}
	}
	s := New(nil, "test-secret", slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.Getenv = func(k string) string { return env[k] }
	return s
}

func ssoGet(t *testing.T, s *Server, target string, flow string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, target, nil)
	if flow != "" {
		req.AddCookie(&http.Cookie{Name: flowCookie, Value: flow})
	}
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	return rec
}

// startSSO runs the redirect half and returns (sealed flow cookie value, state sent).
func startSSO(t *testing.T, s *Server) (string, string) {
	t.Helper()
	rec := ssoGet(t, s, "/login/sso", "")
	if rec.Code != http.StatusFound {
		t.Fatalf("ssoStart: got %d, want 302 (body: %s)", rec.Code, rec.Body.String())
	}
	loc, err := url.Parse(rec.Header().Get("Location"))
	if err != nil {
		t.Fatalf("authorize URL unparseable: %v", err)
	}
	var flow string
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == flowCookie && ck.Value != "" {
			flow = ck.Value
		}
	}
	if flow == "" {
		t.Fatal("ssoStart set no flow cookie; the attempt would be lost at the callback")
	}
	return flow, loc.Query().Get("state")
}

func TestSSOStartNotConfigured(t *testing.T) {
	rec := ssoGet(t, ssoTestServer(nil), "/login/sso", "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unconfigured SSO: got %d, want 404", rec.Code)
	}
}

func TestSSOStartDiscoveryFailureIs502(t *testing.T) {
	s := ssoTestServer(nil)
	s.Getenv = func(k string) string {
		if k == "OIDC_ISSUER" {
			return "http://127.0.0.1:1/realms/news" // connection refused
		}
		return ""
	}
	rec := ssoGet(t, s, "/login/sso", "")
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "Single sign-on is unavailable") {
		t.Fatalf("discovery failure: got %d, want 502 + page; body: %s", rec.Code, rec.Body.String())
	}
}

func TestSSOStartRequiresUserinfoEndpoint(t *testing.T) {
	rec := ssoGet(t, ssoTestServer(newFakeIdP(t, 0, false)), "/login/sso", "")
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "Single sign-on is unavailable") {
		t.Fatalf("discovery without userinfo_endpoint: got %d, want 502 + page; body: %s", rec.Code, rec.Body.String())
	}
}

func TestSSOStartRedirect(t *testing.T) {
	idP := newFakeIdP(t, 0, true)
	rec := ssoGet(t, ssoTestServer(idP), "/login/sso", "")
	if rec.Code != http.StatusFound {
		t.Fatalf("ssoStart: got %d, want 302 (body: %s)", rec.Code, rec.Body.String())
	}
	loc := rec.Header().Get("Location")
	if !strings.HasPrefix(loc, idP.srv.URL+"/idp/authorize?") {
		t.Fatalf("Location = %q", loc)
	}
	q, err := url.ParseQuery(strings.TrimPrefix(loc, idP.srv.URL+"/idp/authorize?"))
	if err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]string{
		"response_type":         "code",
		"client_id":             "news",
		"redirect_uri":          "http://localhost:5000/login/sso/callback",
		"scope":                 "openid profile email groups",
		"code_challenge_method": "S256",
	} {
		if got := q.Get(key); got != want {
			t.Errorf("authorize %s = %q, want %q", key, got, want)
		}
	}
	if len(q.Get("state")) < 20 {
		t.Errorf("state too short: %q", q.Get("state"))
	}
	if len(q.Get("code_challenge")) != 43 {
		t.Errorf("code_challenge = %q, want 43 base64url chars", q.Get("code_challenge"))
	}
	var flow *http.Cookie
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == flowCookie && ck.Value != "" {
			flow = ck
		}
	}
	if flow == nil {
		t.Fatal("ssoStart set no flow cookie; the attempt would be lost at the callback")
	}
	if !flow.Secure || !flow.HttpOnly || flow.SameSite != http.SameSiteLaxMode {
		t.Errorf("flow cookie = %+v, want Secure + HttpOnly + SameSite=Lax", flow)
	}
}

func TestSSOCallbackStateMismatch(t *testing.T) {
	s := ssoTestServer(newFakeIdP(t, 0, true))
	flow, state := startSSO(t, s)

	rec := ssoGet(t, s, "/login/sso/callback?code=c1&state="+url.QueryEscape(state+"tampered"), flow)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "expired") {
		t.Fatalf("bad state: got %d, want 400 + \"expired\"; body: %s", rec.Code, rec.Body.String())
	}
	if !hasClearedFlowCookie(rec) {
		t.Error("the pending flow was not consumed: no clearing flow cookie on the response")
	}

	rec = ssoGet(t, s, "/login/sso/callback?code=c1&state="+url.QueryEscape(state), "")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("no flow cookie at all: got %d, want 400", rec.Code)
	}
}

func hasClearedFlowCookie(rec *httptest.ResponseRecorder) bool {
	for _, ck := range rec.Result().Cookies() {
		// Secure must match the setting cookie or browsers keep the old one.
		if ck.Name == flowCookie && ck.Value == "" && ck.Secure && (ck.MaxAge < 0 || !ck.Expires.IsZero()) {
			return true
		}
	}
	return false
}

func TestSSOCallbackProviderRefused(t *testing.T) {
	rec := ssoGet(t, ssoTestServer(newFakeIdP(t, 0, true)), "/login/sso/callback?error=access_denied", "")
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "cancelled or refused") {
		t.Fatalf("provider error: got %d, want 403 + \"cancelled or refused\"; body: %s", rec.Code, rec.Body.String())
	}
}

func TestSSOCallbackExchangeFailure(t *testing.T) {
	s := ssoTestServer(newFakeIdP(t, http.StatusInternalServerError, true))
	flow, state := startSSO(t, s)
	rec := ssoGet(t, s, "/login/sso/callback?code=c1&state="+url.QueryEscape(state), flow)
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "Single sign-on failed.") {
		t.Fatalf("failing token endpoint: got %d, want 502 + \"Single sign-on failed.\"; body: %s", rec.Code, rec.Body.String())
	}
}
