package web

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A busy server is not a dead one, and the reader has to be able to tell them
// apart: "retry in a few minutes" asks for patience, "nothing listening" asks
// for a fix. The server's own explanation is the only thing that says which.

func stubModels(t *testing.T, status int, contentType, body string) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", contentType)
		w.WriteHeader(status)
		io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestProbeBusyKeepsTheServersOwnMessage(t *testing.T) {
	target := stubModels(t, http.StatusServiceUnavailable, "application/json",
		`{"error":{"message":"LLM Bench is running a benchmark on atlas; retry in a few minutes","type":"server_busy"}}`)

	ok, message, models := probe(target)
	if ok {
		t.Fatal("a 503 must not report success")
	}
	want := target + " is busy (HTTP 503): LLM Bench is running a benchmark on atlas; retry in a few minutes."
	if message != want {
		t.Errorf("\n got %q\nwant %q", message, want)
	}
	if len(models) != 0 {
		t.Errorf("a failed probe must report no models, got %v", models)
	}
}

func TestProbeTooManyRequestsIsBusy(t *testing.T) {
	target := stubModels(t, http.StatusTooManyRequests, "application/json",
		`{"error":"too many requests in flight"}`)

	ok, message, _ := probe(target)
	if ok {
		t.Fatal("a 429 must not report success")
	}
	want := target + " is busy (HTTP 429): too many requests in flight."
	if message != want {
		t.Errorf("\n got %q\nwant %q", message, want)
	}
}

func TestProbeOtherStatusReportsWhatTheServerSaid(t *testing.T) {
	target := stubModels(t, http.StatusInternalServerError, "text/plain",
		"upstream model process crashed")

	ok, message, _ := probe(target)
	if ok {
		t.Fatal("a 500 must not report success")
	}
	want := target + " returned HTTP 500: upstream model process crashed."
	if message != want {
		t.Errorf("\n got %q\nwant %q", message, want)
	}
}

func TestProbeUnparsableBodyIsQuotedNotDumped(t *testing.T) {
	body := "<html><body>" + strings.Repeat("x", 300) + "SECRET</body></html>"
	target := stubModels(t, http.StatusBadGateway, "text/html", body)

	_, message, _ := probe(target)
	if strings.Contains(message, "SECRET") {
		t.Errorf("the quote must stop at 200 characters, got %q", message)
	}
	if !strings.HasPrefix(message, target+" returned HTTP 502: <html><body>"+strings.Repeat("x", 188)) {
		t.Errorf("expected the first 200 characters quoted, got %q", message)
	}
}

func TestProbeConnectionRefusedUnchanged(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	target := srv.URL
	srv.Close() // nothing is listening any more

	ok, message, _ := probe(target)
	if ok {
		t.Fatal("a refused connection must not report success")
	}
	want := "Connection refused — nothing listening on " + target + "."
	if message != want {
		t.Errorf("\n got %q\nwant %q", message, want)
	}
}

func TestProbeStillReportsSuccess(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"data":[{"id":"llama3.1:8b"},{"id":"llama3.2:3b"}]}`)
	}))
	defer srv.Close()

	ok, message, models := probe(srv.URL)
	if !ok {
		t.Fatalf("a healthy server must report success: %q", message)
	}
	want := "Connected to " + srv.URL + " — 2 model(s) installed."
	if message != want {
		t.Errorf("\n got %q\nwant %q", message, want)
	}
	if strings.Join(models, ",") != "llama3.1:8b,llama3.2:3b" {
		t.Errorf("models = %v", models)
	}
}

// The Models panel needs the same wording as Test connection, or the two say
// different things about one server.
func TestListModelsWithReasonMatchesProbe(t *testing.T) {
	target := stubModels(t, http.StatusServiceUnavailable, "application/json",
		`{"error":{"message":"warming up","type":"server_busy"}}`)

	models, reason := listModelsWithReason(target)
	if len(models) != 0 {
		t.Errorf("a failed list must be empty, got %v", models)
	}
	if want := target + " is busy (HTTP 503): warming up."; reason != want {
		t.Errorf("\n got %q\nwant %q", reason, want)
	}

	dead := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	deadTarget := dead.URL
	dead.Close()

	refusedModels, refusedReason := listModelsWithReason(deadTarget)
	if refusedReason == "" {
		t.Error("a refused connection must produce a reason too")
	}
	if len(refusedModels) != 0 {
		t.Errorf("a failed list must be empty, got %v", refusedModels)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, `{"data":[{"id":"llama3.2:3b"}]}`)
	}))
	defer srv.Close()

	models, reason = listModelsWithReason(srv.URL)
	if reason != "" {
		t.Errorf("a loaded list must report no error, got %q", reason)
	}
	if strings.Join(models, ",") != "llama3.2:3b" {
		t.Errorf("models = %v", models)
	}
}
