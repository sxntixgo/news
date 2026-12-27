package web

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestFeedback(t *testing.T) {
	// A stand-in for the todo app: it keeps the fields and the key it was sent.
	var got map[string]string
	var auth string
	todo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseMultipartForm(1 << 20)
		auth = r.Header.Get("Authorization")
		got = map[string]string{}
		for k, v := range r.MultipartForm.Value {
			got[k] = v[0]
		}
		w.WriteHeader(http.StatusCreated)
	}))
	defer todo.Close()

	post := func(s *Server, cookie, bearer string) int {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		_ = mw.WriteField("message", "Too many duplicates")
		_ = mw.WriteField("page", "/feeds")
		_ = mw.Close()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/feedback", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		if cookie != "" {
			req.AddCookie(&http.Cookie{Name: "session", Value: cookie})
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		return rec.Code
	}
	enabled := func(s *Server) bool {
		var out struct{ Enabled bool }
		_ = json.Unmarshal(apiGet(t, s, "/api/v1/feedback", "").Body.Bytes(), &out)
		return out.Enabled
	}
	const pw = "correct horse battery"
	signedIn := func(env map[string]string) (*Server, string) {
		s := New(migratedDB(t), "test-secret", discardLogger())
		s.Getenv = func(k string) string { return env[k] }
		apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"`+pw+`"}`)
		return s, cookieOf(t, s, "alice", pw)
	}

	// Without FEEDBACK_URL and FEEDBACK_KEY the button stays hidden.
	off, cookie := signedIn(map[string]string{})
	if enabled(off) {
		t.Error("enabled without a URL and key")
	}
	if code := post(off, cookie, ""); code != http.StatusNotFound {
		t.Errorf("POST without set-up: %d", code)
	}

	s, cookie := signedIn(map[string]string{"FEEDBACK_URL": " " + todo.URL + "/api/v1/feedback ", "FEEDBACK_KEY": "todo_pat_test"})
	if !enabled(s) {
		t.Error("not enabled with a URL and key")
	}
	if code := post(s, cookie, ""); code != http.StatusCreated {
		t.Fatalf("send: %d", code)
	}
	if auth != "Bearer todo_pat_test" || got["app"] != "news" || got["sender"] != "alice" ||
		got["message"] != "Too many duplicates" || got["page"] != "/feeds" {
		t.Errorf("todo got %v with %q", got, auth)
	}
	// Once SSO verified an e-mail, the task says it too.
	if _, err := s.DB.Exec(context.Background(), "UPDATE users SET email = 'alice@example.com'"); err != nil {
		t.Fatal(err)
	}
	if code := post(s, cookie, ""); code != http.StatusCreated || got["sender"] != "alice <alice@example.com>" {
		t.Errorf("with an e-mail: %d %q", code, got["sender"])
	}

	// Nobody signed in, or an API token (not a person), can't send.
	if code := post(s, "", ""); code != http.StatusUnauthorized {
		t.Errorf("not signed in: %d", code)
	}
	rec := apiCall(t, s, http.MethodPost, "/api/v1/me/tokens", cookie, `{"name":"script"}`)
	var tok struct{ Token string }
	if err := json.Unmarshal(rec.Body.Bytes(), &tok); err != nil || tok.Token == "" {
		t.Fatalf("token: %d %s", rec.Code, rec.Body)
	}
	if code := post(s, "", tok.Token); code != http.StatusUnauthorized {
		t.Errorf("with an API token: %d", code)
	}
	// An account turned off can't either.
	if _, err := s.DB.Exec(context.Background(), "UPDATE users SET status = 'off'"); err != nil {
		t.Fatal(err)
	}
	if code := post(s, cookie, ""); code != http.StatusUnauthorized {
		t.Errorf("account off: %d", code)
	}
}
