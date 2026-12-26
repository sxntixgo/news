package web

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/sxntixgo/gokit/audit"
)

// mobileToken signs username in through the phone route and returns its session token.
func mobileToken(t *testing.T, s *Server, username, password string) string {
	t.Helper()
	rec := apiPost(t, s, "/api/v1/auth/login", `{"username":"`+username+`","password":"`+password+`","client":"mobile"}`)
	var out struct{ Token string }
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || out.Token == "" {
		t.Fatalf("login %s: %d %s", username, rec.Code, rec.Body)
	}
	return out.Token
}

func TestAdminActivity(t *testing.T) {
	s := New(migratedDB(t), "test-secret", discardLogger())
	const pw = "correct horse battery"                                                 // sensitive-ok: test value
	apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"`+pw+`"}`) // first account: admin
	admin := mobileToken(t, s, "alice", pw)
	apiPost(t, s, "/api/v1/auth/login", `{"username":"alice","password":"wrong-wrong-wrong"}`)

	if rec := bearerCall(t, s, http.MethodGet, "/api/v1/admin/activity", "", ""); rec.Code != http.StatusUnauthorized && rec.Code != http.StatusForbidden {
		t.Errorf("anonymous: %d", rec.Code)
	}
	rec := bearerCall(t, s, http.MethodGet, "/api/v1/admin/activity?type=signin.ok,signin.failed", "", admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("admin: %d %s", rec.Code, rec.Body)
	}
	var page audit.Page
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	var ok, failed bool
	for _, e := range page.Events {
		switch e.Type {
		case audit.SignInOK:
			ok = ok || e.UserName == "alice"
		case audit.SignInFailed:
			failed = failed || e.Login == "alice"
		default:
			t.Fatalf("type filter let %+v through", e)
		}
	}
	if !ok || !failed {
		t.Fatalf("page = %+v, want alice's named sign-in and the failed one", page.Events)
	}
	// An admin's API token does everything else an admin does, but not this.
	rec = apiCall(t, s, http.MethodPost, "/api/v1/me/tokens", cookieOf(t, s, "alice", pw), `{"name":"script"}`)
	var tok struct{ Token string }
	if err := json.Unmarshal(rec.Body.Bytes(), &tok); err != nil || tok.Token == "" {
		t.Fatalf("token: %d %s", rec.Code, rec.Body)
	}
	if rec := bearerCall(t, s, http.MethodGet, "/api/v1/admin/activity", "", tok.Token); rec.Code != http.StatusForbidden {
		t.Errorf("admin API token: %d, want 403", rec.Code)
	}
	if rec := bearerCall(t, s, http.MethodGet, "/api/v1/admin/activity?limit=500", "", admin); rec.Code != http.StatusBadRequest {
		t.Errorf("bad limit: %d, want 400", rec.Code)
	}

	if got := s.userNames(context.Background(), []string{"x"}); len(got) != 0 {
		t.Fatalf("non-numeric id: %v", got)
	}
	s.DB.Close() // a broken lookup drops the names, never the page
	if got := s.userNames(context.Background(), []string{"1"}); len(got) != 0 {
		t.Fatalf("closed pool: %v", got)
	}
}
