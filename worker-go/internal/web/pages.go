package web

import (
	"html/template"
	"net/http"
	"strings"
	"time"
)

// The four server-rendered routes. The markup is the old templates/{base,login,register}.html,
// ported from Jinja and embedded here when Python was deleted on 2026-12-22; static/auth.css
// styles it.

const baseTmpl = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#1a1a1a">
  <link rel="stylesheet" href="/static/auth.css">
  <link rel="icon" type="image/svg+xml"
        href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%231a1a1a'/%3E%3Ctext x='16' y='22' font-family='system-ui,sans-serif' font-size='18' font-weight='700' fill='%23f0f0f0' text-anchor='middle'%3EB%3C/text%3E%3C/svg%3E">
  <title>{{template "title" .}}</title>
  <script>
    (function() {
      var stored = localStorage.getItem('theme');
      var t = stored || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      document.documentElement.dataset.theme = t;
    })();
  </script>
</head>
<body>
  <div class="site-layout site-layout-bare">
    <div class="site-content">
      <main class="site-main">
        {{template "content" .}}
      </main>
    </div>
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

const loginTmpl = `{{define "title"}}Sign in — Better News{{end}}{{define "content"}}
<div class="auth-card">
  <h2>Sign in</h2>
  {{if .FirstRun}}
    <p class="hint">No accounts yet — <a href="/register">create the first one</a>.
    It becomes the administrator.</p>
  {{end}}
  <form method="post" action="/login" class="models-form">
    <div class="models-row">
      <label for="username">Username</label>
      <input type="text" name="username" id="username" value="{{.Username}}"
             autocomplete="username" autofocus required>
    </div>
    <div class="models-row">
      <label for="password">Password</label>
      <input type="password" name="password" id="password"
             autocomplete="current-password" required>
    </div>
    {{if .Error}}<p class="ollama-result ollama-result-bad">{{.Error}}</p>{{end}}
    <div class="models-actions">
      <button type="submit">Sign in</button>
      {{if not .FirstRun}}
        <a class="hint" href="/register">Create an account</a>
      {{end}}
    </div>
  </form>
  {{if .SSOName}}
    <form method="get" action="/login/sso" class="models-form">
      <div class="models-actions">
        <button type="submit">Sign in with {{.SSOName}}</button>
      </div>
    </form>
  {{end}}
</div>
{{end}}`

const registerTmpl = `{{define "title"}}Create account — Better News{{end}}{{define "content"}}
<div class="auth-card">
  <h2>Create an account</h2>
  {{if .FirstRun}}
    <p class="hint">This is the first account, so it will be the administrator. Enter the setup
    code the server printed to its log when it started.</p>
  {{end}}
  <form method="post" action="/register" class="models-form">
    <div class="models-row">
      <label for="username">Username</label>
      <input type="text" name="username" id="username" value="{{.Username}}"
             autocomplete="username" autofocus required>
    </div>
    <div class="models-row">
      <label for="password">Password</label>
      <input type="password" name="password" id="password"
             autocomplete="new-password" required>
    </div>
    <div class="models-row">
      <label for="confirm">Repeat</label>
      <input type="password" name="confirm" id="confirm"
             autocomplete="new-password" required>
    </div>
    <p class="hint">At least 10 characters.</p>
    {{if .FirstRun}}
    <div class="models-row">
      <label for="setup_code">Setup code</label>
      <input type="text" name="setup_code" id="setup_code" autocomplete="off" required>
    </div>
    {{end}}
    {{if .Error}}<p class="ollama-result ollama-result-bad">{{.Error}}</p>{{end}}
    <div class="models-actions">
      <button type="submit">Create account</button>
      <a class="hint" href="/login">Sign in instead</a>
    </div>
  </form>
</div>
{{end}}`

var (
	loginPage    = template.Must(template.Must(template.New("base").Parse(baseTmpl)).Parse(loginTmpl))
	registerPage = template.Must(template.Must(template.New("base").Parse(baseTmpl)).Parse(registerTmpl))
)

type pageData struct {
	FirstRun bool
	Username string
	Error    string
	SSOName  string
}

func (c *ctx) render(t *template.Template, status int, d pageData) {
	if c.s.oidcConfigured() {
		d.SSOName = c.s.oidcName()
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

// staticFiles serves static/ (auth.css), as Flask's static route does.
func (s *Server) staticFiles(dir string) http.Handler {
	return http.StripPrefix("/static/", http.FileServer(http.Dir(dir)))
}
