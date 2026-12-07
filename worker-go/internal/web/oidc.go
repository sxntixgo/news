package web

// Single sign-on: authorization code flow with PKCE (app/views/oidc.py). SSO signs in an existing
// account, matched case-insensitively on preferred_username, and never creates one. The identity
// comes from the userinfo endpoint, called with an access token this server just received from
// the provider; only `state` is trusted from the browser, and only for which attempt this is.

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

const oidcPending = "oidc_pending"

type oidcState struct {
	mu        sync.Mutex
	discovery map[string]map[string]string
}

func (s *Server) oidcConfigured() bool { return s.Getenv("OIDC_ISSUER") != "" }

func (s *Server) oidcName() string {
	if n := s.Getenv("OIDC_NAME"); n != "" {
		return n
	}
	return "SSO"
}

var oidcClient = &http.Client{Timeout: 10 * time.Second}

// provider fetches the discovery document once per process.
func (s *Server) provider() (map[string]string, error) {
	issuer := strings.TrimRight(s.Getenv("OIDC_ISSUER"), "/") + "/"
	s.oidc.mu.Lock()
	defer s.oidc.mu.Unlock()
	if d, ok := s.oidc.discovery[issuer]; ok {
		return d, nil
	}
	resp, err := oidcClient.Get(issuer + ".well-known/openid-configuration")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("discovery: HTTP %d", resp.StatusCode)
	}
	var doc map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil {
		return nil, err
	}
	out := map[string]string{}
	for _, k := range []string{"authorization_endpoint", "token_endpoint", "userinfo_endpoint"} {
		v, _ := doc[k].(string)
		if v == "" {
			return nil, fmt.Errorf("discovery document lacks the endpoints")
		}
		out[k] = v
	}
	if s.oidc.discovery == nil {
		s.oidc.discovery = map[string]map[string]string{}
	}
	s.oidc.discovery[issuer] = out
	return out, nil
}

func urlsafeToken(n int) string {
	buf := make([]byte, n)
	rand.Read(buf)
	return b64.EncodeToString(buf)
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
	p, err := s.provider()
	if err != nil {
		s.Log.Warn("SSO provider discovery failed", "err", err)
		s.ssoFail(c, "Single sign-on is unavailable right now. Sign in with your password.", 502)
		return
	}
	verifier, state := urlsafeToken(48), urlsafeToken(24)
	c.session[oidcPending] = map[string]any{"state": state, "verifier": verifier}
	c.dirty = true
	sum := sha256.Sum256([]byte(verifier))
	q := url.Values{
		"response_type":         {"code"},
		"client_id":             {s.Getenv("OIDC_CLIENT_ID")},
		"redirect_uri":          {s.Getenv("OIDC_REDIRECT_URI")},
		"scope":                 {"openid profile"},
		"state":                 {state},
		"code_challenge":        {b64.EncodeToString(sum[:])},
		"code_challenge_method": {"S256"},
	}
	c.redirect(p["authorization_endpoint"] + "?" + q.Encode())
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
	if pending == nil || code == "" ||
		subtle.ConstantTimeCompare([]byte(args.Get("state")), []byte(wantState)) != 1 {
		s.ssoFail(c, "That sign-in attempt expired. Try again.", 400)
		return
	}
	username, err := s.exchange(code, verifier)
	if err != nil {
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

func (s *Server) exchange(code, verifier string) (string, error) {
	p, err := s.provider()
	if err != nil {
		return "", err
	}
	form := url.Values{"grant_type": {"authorization_code"}, "code": {code},
		"redirect_uri": {s.Getenv("OIDC_REDIRECT_URI")}, "code_verifier": {verifier}}
	req, _ := http.NewRequest("POST", p["token_endpoint"], strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.SetBasicAuth(s.Getenv("OIDC_CLIENT_ID"), s.Getenv("OIDC_CLIENT_SECRET"))
	var tok struct {
		AccessToken *string `json:"access_token"`
	}
	if err := doJSON(req, &tok); err != nil {
		return "", err
	}
	if tok.AccessToken == nil {
		return "", fmt.Errorf("token response has no access_token")
	}
	req, _ = http.NewRequest("GET", p["userinfo_endpoint"], nil)
	req.Header.Set("Authorization", "Bearer "+*tok.AccessToken)
	var info map[string]any
	if err := doJSON(req, &info); err != nil {
		return "", err
	}
	name, _ := info["preferred_username"].(string)
	return strings.TrimSpace(name), nil
}

func doJSON(req *http.Request, out any) error {
	resp, err := oidcClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("%s: HTTP %d", req.URL.Path, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}
