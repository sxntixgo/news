package web

import (
	"context"
	"net/http"
)

const (
	get   = http.MethodGet
	post  = http.MethodPost
	del   = http.MethodDelete
	put   = http.MethodPut
	patch = http.MethodPatch
)

// routes is the whole URL map: views (four pages + SSO) and api (66 under /api/v1).
func (s *Server) routes() {
	rt := &router{}
	s.router = rt
	a := func(method, path string, level int, h func(*ctx)) { rt.add(method, apiPrefix+path, level, h) }

	// server-rendered
	rt.add(get, "/login", public, s.loginPage)
	rt.add(post, "/login", public, s.loginPost)
	rt.add(get, "/register", public, s.registerPage)
	rt.add(post, "/register", public, s.registerPost)
	rt.add(get, "/logout", public, s.logoutPage)
	rt.add(post, "/logout", public, s.logoutPage)
	rt.add(get, "/health", public, s.health)
	rt.add(get, "/login/sso", public, s.ssoStart)
	rt.add(get, "/login/sso/callback", public, s.ssoCallback)

	// auth
	a(post, "/auth/login", public, s.apiLogin)
	a(post, "/auth/register", public, s.apiRegister)
	a(get, "/auth/sso", public, s.apiSSO)
	a(post, "/auth/sso/exchange", public, s.apiSSOExchange)
	a(post, "/auth/logout", public, s.apiLogout)

	// me
	a(get, "/me", authed, s.me)
	a(post, "/me/password", authed, s.changePassword)
	a(get, "/me/tokens", authed, s.listTokens)
	a(post, "/me/tokens", authed, s.createToken)
	a(post, "/me/tokens/{id}/revoke", authed, s.revokeToken)
	a(get, "/me/preferences", authed, s.getPreferences)
	a(post, "/me/preferences", authed, s.savePreferences)
	a(post, "/me/preferences/regenerate", authed, s.regeneratePreferences)

	// the Feedback button: public, because the handler itself says who may send
	a(get, "/feedback", public, s.sendFeedback)
	a(post, "/feedback", public, s.sendFeedback)

	s.articleRoutes(a)
	s.feedRoutes(a)
	s.settingsRoutes(a)
	s.adminRoutes(a)
}

// Handler is the server plus /static/, for cmd/news-api.
func (s *Server) Handler(staticDir string) http.Handler {
	mux := http.NewServeMux()
	mux.Handle("/static/", s.staticFiles(staticDir))
	mux.Handle("/", s)
	return mux
}

func (s *Server) declickbait(ctx context.Context) bool {
	return s.setting(ctx, "declickbait_enabled", "") == "1"
}

var contentFilterModes = []string{"highlight", "off", "remove"}

func (s *Server) contentFilterMode(ctx context.Context) string {
	m := s.setting(ctx, "content_filter_mode", "remove")
	for _, x := range contentFilterModes {
		if m == x {
			return m
		}
	}
	return "remove"
}
