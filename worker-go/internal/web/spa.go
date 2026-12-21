// spa.go serves the built SPA (web/dist, pointed at by WEB_DIR) behind every path the router
// does not route: "/" and unknown paths answer with index.html so client-side routes deep-link,
// real files are served from dist. It is the behaviour news-web's Caddy had; with that container
// gone there is no second front door to keep in sync.

package web

import (
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// noBuildHTML is the friendly page for a checkout without npm run build: a missing dist under a
// configured WEB_DIR is a 200 that says what to run, never a 500 and never an empty 404.
const noBuildHTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Better News - frontend not built</title>
<style>
body{font:16px/1.6 system-ui,sans-serif;max-width:40rem;
     margin:4rem auto;padding:0 1.25rem}
code{background:#f2f2ec;padding:.15em .4em;border-radius:4px}
</style>
</head><body>
<h1>Frontend not built yet</h1>
<p>The server is running and <code>/api/v1/</code> works, but there is no
<code>index.html</code> in WEB_DIR to serve.</p>
<ul>
<li>For development: <code>cd web &amp;&amp; npm run dev</code>
(the dev server proxies <code>/api</code> to a backend on port 5001).</li>
<li>To serve the SPA from this server:
<code>cd web &amp;&amp; npm run build</code>, then reload.</li>
</ul>
</body></html>
`

// handleSPA is the catch-all behind every route the mux and router do not know. Unknown /api/v1
// paths never reach it: router.serve answers those with its JSON 404 first, as before.
func (s *Server) handleSPA(w http.ResponseWriter, r *http.Request) {
	// The SPA is files; files answer safe methods only, with the same Allow a static server gives.
	switch r.Method {
	case http.MethodGet, http.MethodHead:
	default:
		w.Header().Set("Allow", "GET, HEAD")
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}

	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/") // "/" is "" here
	if name == "" || hasDotSegment(name) {
		// A request for "/" is a request for the shell; dotfiles are not served, so they fall
		// through to it like any other client-side route.
		name = "index.html"
	}
	if f, info, ok := openDistFile(s.WebDir, name); ok {
		defer f.Close()
		if strings.HasPrefix(name, "assets/") {
			// Vite content-hashed bundles: they never change under this URL.
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			// index.html and the PWA files (sw.js, manifest, icons) must be revalidated or a
			// new build never lands.
			w.Header().Set("Cache-Control", "no-cache")
		}
		if strings.HasSuffix(name, ".webmanifest") {
			// Go's mime.TypeByExtension doesn't know it and browsers refuse an octet-stream manifest.
			w.Header().Set("Content-Type", "application/manifest+json")
		}
		// An empty Content-Type lets ServeContent pick it from the extension and sniff if that
		// fails; it also gives Range, If-Modified-Since and HEAD for free.
		http.ServeContent(w, r, name, info.ModTime(), f)
		return
	}
	if strings.HasPrefix(name, "assets/") {
		// A bundle of an older build (a tab open across a deploy): a 404 lets the page fail loudly
		// instead of parsing the HTML shell as JavaScript or CSS.
		http.NotFound(w, r)
		return
	}
	s.serveIndex(w, r)
}

// serveIndex answers with dist/index.html — read per request, so a redeploy of files takes
// effect without a restart — or noBuildHTML when there is none.
func (s *Server) serveIndex(w http.ResponseWriter, r *http.Request) {
	f, info, ok := openDistFile(s.WebDir, "index.html")
	if !ok {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		io.WriteString(w, noBuildHTML)
		return
	}
	defer f.Close()
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, "index.html", info.ModTime(), f)
}

// openDistFile opens a cleaned slash name under dist. path.Clean ran already, so no ".." can
// escape; anything that is not a plain regular file — missing, a directory (no listings),
// unreadable — reports false and the caller falls back to index.html.
func openDistFile(dist, name string) (*os.File, os.FileInfo, bool) {
	f, err := os.Open(filepath.Join(dist, filepath.FromSlash(name)))
	if err != nil {
		return nil, nil, false
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		f.Close()
		return nil, nil, false
	}
	return f, info, true
}

// hasDotSegment reports a path with any dotfile or dotdirectory segment; those are never served.
func hasDotSegment(name string) bool {
	for _, seg := range strings.Split(name, "/") {
		if strings.HasPrefix(seg, ".") {
			return true
		}
	}
	return false
}
