package web

// Single sign-on: authorization code flow with PKCE (views/oidc.py), over the gokit OIDC package
// for discovery, the authorize URL, the token exchange and userinfo. SSO signs in an existing
// account, matched case-insensitively on preferred_username, and never creates one. The identity
// comes from the userinfo endpoint, called with an access token this server just received from
// the provider; only `state` is trusted from the browser, and only for which attempt this is.
// The flow itself stays in this app's signed session (not a gokit flow cookie), so ssoCallback
// consumes it exactly as before.

import (
	"context"
	"net/http"
	"strings"
	"sync"

	gokitoidc "github.com/sxntixgo/gokit/oidc"
)

const oidcPending = "oidc_pending"

// oidcState caches one provider per configured issuer. A gokit Provider is safe for concurrent
// use and caches its discovery document; this map only exists so a Server whose Getenv can change
// between issuers (tests, Settings-driven restarts) never talks to the wrong one.
type oidcState struct {
	mu        sync.Mutex
	providers map[string]*gokitoidc.Provider
}

func (s *Server) oidcConfigured() bool { return s.Getenv("OIDC_ISSUER") != "" }

func (s *Server) oidcName() string {
	if n := s.Getenv("OIDC_NAME"); n != "" {
		return n
	}
	return "SSO"
}

// provider returns the cached gokit provider for the configured issuer. Building one performs no
// network I/O; discovery happens on first use, so callers that must fail at the redirect (ssoStart)
// force it with Metadata.
func (s *Server) provider() *gokitoidc.Provider {
	issuer := strings.TrimRight(s.Getenv("OIDC_ISSUER"), "/") + "/"
	s.oidc.mu.Lock()
	defer s.oidc.mu.Unlock()
	if p, ok := s.oidc.providers[issuer]; ok {
		return p
	}
	p := gokitoidc.New(gokitoidc.Config{
		Issuer:       issuer,
		ClientID:     s.Getenv("OIDC_CLIENT_ID"),
		ClientSecret: s.Getenv("OIDC_CLIENT_SECRET"),
		RedirectURL:  s.Getenv("OIDC_REDIRECT_URI"),
		Scopes:       []string{"openid", "profile"},
	})
	if s.oidc.providers == nil {
		s.oidc.providers = map[string]*gokitoidc.Provider{}
	}
	s.oidc.providers[issuer] = p
	return p
}

func (s *Server) ssoFail(c *ctx, msg string, status int) {
	c.render(loginPage, status, pageData{Error: msg})
}

// GET /login/sso
func (s *Server) ssoStart(c *ctx) {
	if !s.oidcConfigured() {
		http.NotFound(c.w, c.r)
		return
	}
	p := s.provider()
	meta, err := p.Metadata(c.Context())
	if err != nil {
		s.Log.Warn("SSO provider discovery failed", "err", err)
		s.ssoFail(c, "Single sign-on is unavailable right now. Sign in with your password.", 502)
		return
	}
	if meta.UserinfoEndpoint == "" {
		// Without userinfo there is no identity to match an account on; gokit's Metadata only
		// requires the authorization and token endpoints, so refuse here as the old client did.
		s.Log.Warn("SSO provider advertises no userinfo endpoint", "issuer", s.Getenv("OIDC_ISSUER"))
		s.ssoFail(c, "Single sign-on is unavailable right now. Sign in with your password.", 502)
		return
	}
	flow, err := gokitoidc.NewFlow("")
	if err != nil {
		s.Log.Warn("SSO flow generation failed", "err", err)
		s.ssoFail(c, "Single sign-on is unavailable right now. Sign in with your password.", 502)
		return
	}
	loc, err := p.AuthCodeURL(c.Context(), flow, nil)
	if err != nil {
		s.Log.Warn("SSO provider discovery failed", "err", err)
		s.ssoFail(c, "Single sign-on is unavailable right now. Sign in with your password.", 502)
		return
	}
	c.session[oidcPending] = map[string]any{"state": flow.State, "verifier": flow.Verifier}
	c.dirty = true
	c.redirect(loc)
}

// GET /login/sso/callback
func (s *Server) ssoCallback(c *ctx) {
	if !s.oidcConfigured() {
		http.NotFound(c.w, c.r)
		return
	}
	pending, _ := c.session[oidcPending].(map[string]any)
	if _, ok := c.session[oidcPending]; ok {
		delete(c.session, oidcPending)
		c.dirty = true
		if len(c.session) == 0 {
			c.cleared = true
		}
	}
	args := c.r.URL.Query()
	if args.Get("error") != "" {
		s.ssoFail(c, "Single sign-on was cancelled or refused.", 403)
		return
	}
	code := args.Get("code")
	wantState, _ := pending["state"].(string)
	verifier, _ := pending["verifier"].(string)
	if pending == nil || code == "" || !gokitoidc.SameState(args.Get("state"), wantState) {
		s.ssoFail(c, "That sign-in attempt expired. Try again.", 400)
		return
	}
	username, err := s.exchange(c.Context(), code, verifier)
	if err != nil {
		// Discovery, exchange and userinfo failures all answered this page before gokit too:
		// from here the browser can only retry or use its password.
		s.Log.Warn("SSO code exchange failed", "err", err)
		s.ssoFail(c, "Single sign-on failed. Try again, or sign in with your password.", 502)
		return
	}
	var u *user
	if username != "" {
		u = s.userByName(c.Context(), s.DB, username)
	}
	if u == nil {
		s.Log.Info("SSO sign-in refused: no account", "username", username)
		s.ssoFail(c, "There is no news account for that sign-in.", 403)
		return
	}
	s.finishLogin(c, u)
	s.Log.Info("SSO sign-in", "username", u.Username)
	c.redirect("/")
}

// exchange trades the code for a token and asks the provider who this is. Every failure —
// discovery (ErrDiscovery), the token endpoint (ErrExchange), userinfo (ErrUserinfo) — returns an
// error; ssoCallback answers all of them with the same retry page it always did.
func (s *Server) exchange(ctx context.Context, code, verifier string) (string, error) {
	p := s.provider()
	tok, err := p.Exchange(ctx, code, verifier)
	if err != nil {
		return "", err
	}
	claims, err := p.Userinfo(ctx, tok.AccessToken)
	if err != nil {
		return "", err
	}
	name, _ := claims["preferred_username"].(string)
	return strings.TrimSpace(name), nil
}
