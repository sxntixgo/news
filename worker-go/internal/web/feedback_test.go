package web

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestFeedbackSettings(t *testing.T) {
	var auth, list string
	todo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseMultipartForm(1 << 20)
		auth, list = r.Header.Get("Authorization"), r.FormValue("list")
		w.WriteHeader(http.StatusCreated)
	}))
	defer todo.Close()
	const secret = "0123456789abcdef0123456789abcdef-news" // sensitive-ok: test-only app secret
	const pw = "correct horse battery"
	db := migratedDB(t)
	env := map[string]string{"FEEDBACK_URL": todo.URL + "/api/v1/feedback", "FEEDBACK_KEY": "todo_pat_env", "FEEDBACK_LIST": "From news"}
	start := func(secret string) *Server {
		s := New(db, secret, discardLogger())
		s.Getenv = func(k string) string { return env[k] }
		return s
	}
	s := start(secret)
	apiPost(t, s, "/api/v1/auth/register", `{"username":"alice","password":"`+pw+`"}`) // the first account is the admin
	admin := cookieOf(t, s, "alice", pw)

	doc := func(s *Server) map[string]any {
		rec := apiCall(t, s, http.MethodGet, "/api/v1/settings/feedback", admin, "")
		var out map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || rec.Code != 200 {
			t.Fatalf("GET settings: %d %s", rec.Code, rec.Body)
		}
		return out
	}
	save := func(s *Server, body string) (int, string) {
		rec := apiCall(t, s, http.MethodPost, "/api/v1/settings/feedback", admin, body)
		return rec.Code, rec.Body.String()
	}
	send := func(s *Server) int {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		_ = mw.WriteField("message", "The menu is cut off")
		_ = mw.Close()
		req := httptest.NewRequest(http.MethodPost, "/api/v1/feedback", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		req.AddCookie(&http.Cookie{Name: "session", Value: admin})
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, req)
		return rec.Code
	}

	if d := doc(s); d["source"] != "env" || d["enabled"] != true || d["key_set"] != true || d["available"] != true || d["key"] != nil {
		t.Fatalf("from the environment: %v", d)
	}
	if code := send(s); code != http.StatusCreated || auth != "Bearer todo_pat_env" || list != "From news" {
		t.Fatalf("env send: %d %q", code, auth)
	}

	// Off is off: the server refuses, with the environment still set.
	if code, body := save(s, `{"enabled":false}`); code != 200 || !strings.Contains(body, `"source":"app"`) {
		t.Fatalf("switch off: %d %s", code, body)
	}
	auth = ""
	if code := send(s); code != http.StatusNotFound || auth != "" {
		t.Fatalf("sent while off: %d", code)
	}
	// A restart keeps it off.
	if again := start(secret); doc(again)["enabled"] != false || send(again) != http.StatusNotFound {
		t.Fatal("a restart turned feedback back on")
	}

	if code, body := save(s, `{"enabled":true,"url":"nope"}`); code != 400 || !strings.Contains(body, "full address") {
		t.Fatalf("bad URL: %d %s", code, body)
	}
	if code, _ := save(s, `{"colour":"red"}`); code != 400 {
		t.Fatalf("unknown field: %d", code)
	}
	if code, body := save(s, `{"enabled":true,"key":"todo_pat_app","list":" News bugs "}`); code != 200 || strings.Contains(body, "todo_pat_app") ||
		!strings.Contains(body, `"list":"News bugs"`) {
		t.Fatalf("switch on with a new key and a list: %d %s", code, body)
	}
	if code := send(s); code != http.StatusCreated || auth != "Bearer todo_pat_app" || list != "News bugs" {
		t.Fatalf("app send: %d %q", code, auth)
	}
	var sealed string
	if err := db.QueryRow(context.Background(), "SELECT key_sealed FROM feedback_settings").Scan(&sealed); err != nil || strings.Contains(sealed, "todo_pat_app") {
		t.Fatalf("the key is stored as %q (%v)", sealed, err)
	}

	// Only admins.
	apiPost(t, s, "/api/v1/auth/register", `{"username":"bob","password":"`+pw+`"}`)
	if _, err := db.Exec(context.Background(), "UPDATE users SET status = 'active' WHERE username = 'bob'"); err != nil {
		t.Fatal(err)
	}
	if rec := apiCall(t, s, http.MethodGet, "/api/v1/settings/feedback", cookieOf(t, s, "bob", pw), ""); rec.Code != http.StatusForbidden {
		t.Fatalf("not an admin: %d", rec.Code)
	}

	// Without a usable FLASK_SECRET_KEY the panel explains and can't save.
	short := start("short")
	if d := doc(short); d["available"] != false || !strings.Contains(d["unavailable_reason"].(string), "FLASK_SECRET_KEY") {
		t.Fatalf("short secret: %v", d)
	}
	if code, _ := save(short, `{"enabled":false}`); code != 409 {
		t.Fatalf("save with a short secret: %d", code)
	}

	// A table that can't be read: off, and the panel says why.
	if _, err := db.Exec(context.Background(), "DROP TABLE feedback_settings"); err != nil {
		t.Fatal(err)
	}
	if code, body := save(s, `{"enabled":false}`); code != 500 || strings.Contains(body, "feedback_settings") {
		t.Fatalf("a failed save: %d %s", code, body)
	}
	broken := start(secret)
	if d := doc(broken); d["available"] != false || !strings.Contains(d["unavailable_reason"].(string), "migrated") || send(broken) != http.StatusNotFound {
		t.Fatalf("unreadable settings: %v", d)
	}
}
