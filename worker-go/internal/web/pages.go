package web

import (
	"html/template"
	"net/http"
	"strings"
	"time"

	"github.com/sxntixgo/gokit/accounts"
)

// The four server-rendered routes. The markup is the old templates/{base,login,register}.html,
// ported from Jinja and embedded here when Python was deleted on 2026-12-22. static/daylight/ styles
// it: its own copy of the design system, because these pages must work without the SPA bundle.

const baseTmpl = `<!DOCTYPE html>
<html lang="en" data-app="news">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#E9EEF6" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#10141C" media="(prefers-color-scheme: dark)">
  <link rel="stylesheet" href="/static/daylight/theme.css">
  <link rel="stylesheet" href="/static/daylight/daylight.css">
  <link rel="stylesheet" href="/static/daylight/shell.css">
  <link rel="icon" type="image/svg+xml" href="/static/daylight/icon.svg">
  <title>{{template "title" .}}</title>
  <script>
    (function() {
      var stored = localStorage.getItem('theme');
      var t = stored === 'light' || stored === 'dark' ? stored : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      document.documentElement.dataset.theme = t;
    })();
  </script>
</head>
<body>
  <div class="dl-signin">
    <main>
      <header>
        <img src="/static/daylight/icon.svg" alt="" width="64" height="64">
        {{template "heading" .}}
      </header>
      {{template "content" .}}
    </main>
  </div>

  <script>
    // Unregister only the pre-cut-over worker, scoped to /static/: the SPA's own worker shares
    // this origin (see CLAUDE.md).
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations()
        .then(function(rs) { rs.forEach(function(r) {
          var url = (r.active && r.active.scriptURL) || '';
          if (url.indexOf('/static/') !== -1) r.unregister();
        }); })
        .catch(function() {});
    }
  </script>
</body>
</html>`

const errorTmpl = `{{define "error"}}{{if .Error}}<div class="dl-note is-err" role="alert">
  <svg class="dl-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.500l8.500 15h-17zM12 10.500v4M12 17v.1"/></svg>
  <p>{{.Error}}</p>
</div>{{end}}{{end}}`

const loginTmpl = `{{define "title"}}Sign in to Better News{{end}}{{define "heading"}}
<h1>Sign in to Better News</h1>
{{if .FirstRun}}<p class="dl-muted">There are no accounts yet. The first one becomes the admin.</p>{{end}}
{{end}}{{define "content"}}
{{if .SSOName}}
<a class="dl-btn is-primary is-large is-wide" href="/login/sso">Sign in with {{.SSOName}}</a>
<div class="dl-or">or use a password</div>
{{end}}
{{with .Notice}}<div class="dl-note" role="status"><p>{{.}}</p></div>{{end}}
<form method="post" action="/login">
  {{template "error" .}}
  <label class="dl-field">Username
    <input class="dl-input" type="text" name="username" value="{{.Username}}"
           autocomplete="username" autocapitalize="none" autofocus required>
  </label>
  <label class="dl-field">Password
    <input class="dl-input" type="password" name="password" autocomplete="current-password" required>
  </label>
  <button type="submit" class="dl-btn is-large{{if not .SSOName}} is-primary{{end}}">Sign in</button>
</form>
<p class="last">{{if .Closed}}No account? Ask the owner of this server.{{else}}<a class="dl-link" href="/register">{{if .FirstRun}}Create the first account{{else}}Create an account{{end}}</a>{{end}}</p>
{{end}}`

const registerTmpl = `{{define "title"}}Create an account for Better News{{end}}{{define "heading"}}
<h1>Create an account</h1>
{{if .FirstRun}}<p class="dl-muted">This is the first account, so it becomes the admin. The setup code is in the server's log.</p>
{{else if not .Closed}}<p class="dl-muted">An admin has to accept it before you can sign in.</p>{{end}}
{{end}}{{define "content"}}
{{if .Closed}}<div class="dl-note" role="status"><p>{{.Closed}}</p></div>{{else}}
<form method="post" action="/register">
  {{template "error" .}}
  <label class="dl-field">Username
    <input class="dl-input" type="text" name="username" value="{{.Username}}"
           autocomplete="username" autocapitalize="none" autofocus required>
  </label>
  <label class="dl-field">Password
    <input class="dl-input" type="password" name="password" autocomplete="new-password" required>
    <span class="dl-hint">At least 10 characters.</span>
  </label>
  <label class="dl-field">Repeat the password
    <input class="dl-input" type="password" name="confirm" autocomplete="new-password" required>
  </label>
  {{if .FirstRun}}
  <label class="dl-field">Setup code
    <input class="dl-input" type="text" name="setup_code" autocomplete="off" required>
  </label>
  {{end}}
  <button type="submit" class="dl-btn is-primary is-large">Create account</button>
</form>{{end}}
<p class="last">Have an account? <a class="dl-link" href="/login">Sign in</a></p>
{{end}}`

func page(content string) *template.Template {
	t := template.New("base")
	for _, text := range []string{baseTmpl, errorTmpl, content} {
		template.Must(t.Parse(text))
	}
	return t
}

var (
	loginPage    = page(loginTmpl)
	registerPage = page(registerTmpl)
)

type pageData struct {
	FirstRun bool
	Username string
	Error    string
	SSOName  string
	Notice   string
	Closed   string // why nobody can register now, "" while people can
}

func (c *ctx) render(t *template.Template, status int, d pageData) {
	if c.s.oidcConfigured() {
		d.SSOName = c.s.oidcName()
	}
	if !d.FirstRun {
		d.Closed = c.s.registrationClosed(c.Context())
	}
	c.w.Header().Set("Content-Type", "text/html; charset=utf-8")
	c.w.WriteHeader(status)
	must(t.ExecuteTemplate(c.w, "base", d))
}

// noUsers is "the next account becomes the admin" — setup is pending (setup.go).
func (s *Server) noUsers(c *ctx) bool {
	pending, err := s.setupPending(c.Context())
	must(err)
	return pending
}

// form reads an urlencoded or multipart form field, as request.form.get(key, "").
func (c *ctx) form(key string) string {
	if c.r.Form == nil {
		c.r.ParseMultipartForm(16 << 20)
	}
	return c.r.PostFormValue(key)
}

func (s *Server) loginPage(c *ctx) {
	if c.currentUserID() != 0 {
		c.redirect("/")
		return
	}
	c.render(loginPage, 200, pageData{FirstRun: s.noUsers(c)})
}

func (s *Server) loginPost(c *ctx) {
	username := strings.TrimSpace(c.form("username"))
	password := c.form("password")
	ctx := c.Context()
	if s.lockedOut(ctx, username) {
		c.render(loginPage, 429, pageData{Error: "Too many failed attempts. Try again shortly.", Username: username})
		return
	}
	u, msg, status := s.checkPassword(c, username, password)
	if u == nil {
		c.render(loginPage, status, pageData{Error: msg, Username: username, FirstRun: s.noUsers(c)})
		return
	}
	s.finishLogin(c, u, "password")
	c.redirect("/")
}

func (s *Server) registerPage(c *ctx) {
	if c.currentUserID() != 0 {
		c.redirect("/")
		return
	}
	c.render(registerPage, 200, pageData{FirstRun: s.noUsers(c)})
}

func (s *Server) registerPost(c *ctx) {
	username := strings.TrimSpace(c.form("username"))
	password, confirm := c.form("password"), c.form("confirm")
	firstRun := s.noUsers(c)
	u, msg, status := s.register(c, username, password, &confirm, c.form("setup_code"))
	if u == nil {
		c.render(registerPage, status, pageData{Error: msg, Username: username, FirstRun: firstRun})
		return
	}
	if u.Status == accounts.Waiting {
		c.render(loginPage, 200, pageData{Username: username, Notice: "Your account waits for an admin. You can sign in as soon as they accept it."})
		return
	}
	c.redirect("/")
}

func (s *Server) logoutPage(c *ctx) {
	s.signOut(c)
	c.redirect("/login")
}

const staleAfter = 6 * time.Hour

// GET /health: liveness and ingestion; 503 when nothing has arrived for a while.
func (s *Server) health(c *ctx) {
	var total, paused, staleFeeds int64
	var last *time.Time
	cutoff := time.Now().Add(-staleAfter)
	must(s.DB.QueryRow(c.Context(), `SELECT COUNT(*), COUNT(*) FILTER (WHERE paused),
		COUNT(*) FILTER (WHERE NOT paused AND (last_success_at IS NULL OR last_success_at < $1)),
		MAX(last_success_at) FROM feeds`, cutoff).Scan(&total, &paused, &staleFeeds, &last))
	stale := total > 0 && (last == nil || last.Before(cutoff))
	healthy := total == 0 || (!stale && paused < total)
	status, code := "ok", 200
	if !healthy {
		status, code = "degraded", 503
	}
	writeJSON(c.w, code, map[string]any{"status": status, "feeds_total": total, "feeds_paused": paused,
		"feeds_stale": staleFeeds, "last_success_at": iso(last), "ingestion_stale": stale})
}

// staticFiles serves static/ (the design system of these pages), as Flask's static route does.
func (s *Server) staticFiles(dir string) http.Handler {
	return http.StripPrefix("/static/", http.FileServer(http.Dir(dir)))
}
