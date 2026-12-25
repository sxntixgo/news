package web

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// shellMarker is what identifies dist/index.html in these tests; a response that
// must not be the shell is checked against it, and one that must be the shell for it.
const shellMarker = "<title>SPA SHELL</title>"

func spaFixture(t *testing.T) (*Server, string) {
	t.Helper()
	dist := t.TempDir()
	write := func(name, body string) {
		path := filepath.Join(dist, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", "<!doctype html><html><head>"+shellMarker+"</head></html>")
	write("assets/app-9f8e7d.js", "console.log('bundle')")
	write("manifest.webmanifest", `{"name":"Better News"}`)
	write(".hidden", "SECRET DOTFILE")
	s := New(nil, "secret", slog.New(slog.NewTextHandler(io.Discard, nil)))
	s.WebDir = dist
	return s, dist
}

func spaGet(t *testing.T, s *Server, target string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	return rec
}

func TestSPARootServesIndexNoCache(t *testing.T) {
	s, _ := spaFixture(t)
	rec := spaGet(t, s, "/")
	if rec.Code != 200 {
		t.Fatalf("GET / -> %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), shellMarker) {
		t.Errorf("GET / did not serve index.html: %q", rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Errorf("Cache-Control = %q, want no-cache", got)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Errorf("Content-Type = %q, want text/html", ct)
	}
}

func TestSPADeepLinkServesIndex(t *testing.T) {
	s, _ := spaFixture(t)
	rec := spaGet(t, s, "/articles/42")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), shellMarker) {
		t.Fatalf("deep link -> %d %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Errorf("Cache-Control = %q, want no-cache", got)
	}
}

func TestSPAAssetImmutableCaching(t *testing.T) {
	s, _ := spaFixture(t)
	rec := spaGet(t, s, "/assets/app-9f8e7d.js")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "bundle") {
		t.Fatalf("asset -> %d %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
		t.Errorf("Cache-Control = %q, want immutable year", got)
	}
}

func TestSPAMissingAssetIs404NotIndex(t *testing.T) {
	s, _ := spaFixture(t)
	rec := spaGet(t, s, "/assets/app-000000.js") // a bundle from an older build
	if rec.Code != 404 {
		t.Fatalf("missing asset -> %d", rec.Code)
	}
	if strings.Contains(rec.Body.String(), shellMarker) {
		t.Error("a missing asset served the HTML shell, which parses as broken JS")
	}
}

func TestSPAOtherFilesNoCacheAndWebmanifestType(t *testing.T) {
	s, _ := spaFixture(t)
	rec := spaGet(t, s, "/manifest.webmanifest")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "Better News") {
		t.Fatalf("manifest -> %d %q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Errorf("Cache-Control = %q, want no-cache", got)
	}
	if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/manifest+json") {
		t.Errorf("Content-Type = %q, want application/manifest+json", got)
	}
}

func TestSPAPostIs405WithAllow(t *testing.T) {
	s, _ := spaFixture(t)
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/articles/42", strings.NewReader("{}")))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /articles/42 -> %d, want 405", rec.Code)
	}
	if got := rec.Header().Get("Allow"); got != "GET, HEAD" {
		t.Errorf("Allow = %q, want \"GET, HEAD\"", got)
	}
}

func TestSPAUnknownAPIPathKeepsJSON404(t *testing.T) {
	s, _ := spaFixture(t)
	rec := spaGet(t, s, "/api/v1/nope")
	if rec.Code != 404 {
		t.Fatalf("GET /api/v1/nope -> %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("API 404 is not JSON: %q", ct)
	}
	if strings.Contains(rec.Body.String(), shellMarker) {
		t.Error("unknown API path served the SPA shell")
	}
}

func TestSPAHealthNotSwallowed(t *testing.T) {
	s, _ := spaFixture(t)
	rec := spaGet(t, s, "/health")
	// The fixture server has no database: /health still reaches its own handler
	// (the nil pool panics and ServeHTTP recovers into a 500). What must never
	// happen is /health answering with the index.html shell.
	if strings.Contains(rec.Body.String(), shellMarker) {
		t.Error("/health served the SPA shell")
	}
	if rec.Code == 200 && strings.HasPrefix(rec.Header().Get("Content-Type"), "text/html") {
		t.Errorf("/health served HTML: %q", rec.Body.String())
	}
}

func TestSPADotfileNotServed(t *testing.T) {
	s, _ := spaFixture(t)
	rec := spaGet(t, s, "/.hidden")
	if strings.Contains(rec.Body.String(), "SECRET DOTFILE") {
		t.Error("a dotfile was served")
	}
	if !strings.Contains(rec.Body.String(), shellMarker) {
		t.Errorf("dot request should fall through to the shell, got %q", rec.Body.String())
	}
}

func TestSPAPathEscapeNotServed(t *testing.T) {
	s, dist := spaFixture(t)
	outside := filepath.Join(filepath.Dir(dist), "secret.txt")
	if err := os.WriteFile(outside, []byte("SECRET OUTSIDE"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dist, "link.txt")); err != nil {
		t.Fatal(err)
	}
	for _, target := range []string{"/../secret.txt", "/assets/../../secret.txt", "/%2e%2e/%2e%2e/etc/passwd", "/link.txt"} {
		rec := spaGet(t, s, target)
		if strings.Contains(rec.Body.String(), "SECRET OUTSIDE") || strings.Contains(rec.Body.String(), "root:") {
			t.Errorf("%s escaped the dist directory", target)
		}
	}
}

func TestSPAIndexReadFreshPerRequest(t *testing.T) {
	s, dist := spaFixture(t)
	if rec := spaGet(t, s, "/some/route"); !strings.Contains(rec.Body.String(), shellMarker) {
		t.Fatalf("first read: %q", rec.Body.String())
	}
	if err := os.WriteFile(filepath.Join(dist, "index.html"), []byte("<html><head>REDEPLOYED</head></html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	rec := spaGet(t, s, "/some/route")
	if !strings.Contains(rec.Body.String(), "REDEPLOYED") {
		t.Error("index.html was cached in memory across requests")
	}
}

func TestSPAWebDirWithoutBuild(t *testing.T) {
	s, _ := spaFixture(t)
	s.WebDir = t.TempDir() // configured but empty: npm run build never ran here
	rec := spaGet(t, s, "/")
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "npm run build") {
		t.Fatalf("empty WEB_DIR -> %d %q, want the not-built page", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), shellMarker) {
		t.Error("served a shell that is not there")
	}
}

func TestSPADisabledKeepsOldBehaviour(t *testing.T) {
	s, _ := spaFixture(t)
	s.WebDir = "" // WEB_DIR unset: the server behaves exactly as before
	rec := spaGet(t, s, "/")
	if rec.Code != 404 || strings.Contains(rec.Body.String(), shellMarker) {
		t.Errorf("GET / with no WEB_DIR -> %d %q, want plain 404", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/articles/42", nil))
	if rec.Code != 404 {
		t.Errorf("POST with no WEB_DIR -> %d, want today's 404", rec.Code)
	}
	rec = spaGet(t, s, "/api/v1/nope")
	if rec.Code != 404 || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") {
		t.Errorf("API 404 changed with no WEB_DIR: %d", rec.Code)
	}
}
