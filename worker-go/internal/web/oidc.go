package web

// Single sign-on: authorization code flow with PKCE (views/oidc.py), over the gokit OIDC package
// for discovery, the authorize URL, the token exchange and userinfo. The provider comes from
// the settings an admin saved in the app (ssosettings.go), or from OIDC_* in the environment until
// somebody saves. Who may sign in is the groups claim (gokit rolemap: news-admins → admin,
// news-users → user): membership is the invitation, so the first SSO sign-in creates the account
// (matched case-insensitively on preferred_username), and accounts SSO created take their role
// from the groups at every sign-in; accounts with a password keep theirs. The identity
// comes from the userinfo endpoint, called with an access token this server just received from
// the provider; only `state` is trusted from the browser, and only for which attempt this is.
// The pending flow lives in a sealed gokit cookie (news_oidc) scoped to the SSO routes, not in
// the session — signing out or rotating the session must never disturb a login in progress.

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/sxntixgo/gokit/accounts"
	gokitoidc "github.com/sxntixgo/gokit/oidc"
	"github.com/sxntixgo/gokit/ssoconfig"
)

const (
	flowCookie = "news_oidc"
	flowPath   = "/login/sso" // the SSO routes' prefix: the cookie is sent to no other endpoint
	flowMaxAge = 10 * time.Minute
)

// oidcState caches one provider per configured issuer. A gokit Provider is safe for concurrent
// use and caches its discovery document; this map only exists so a Server whose Getenv can change
// between issuers (tests, Settings-driven restarts) never talks to the wrong one.
type oidcState struct {
	mu        sync.Mutex
	providers map[string]*gokitoidc.Provider
}

// envSSO reports whether SSO is what the environment says and can't be changed in the app: there is
// no manager, for want of a APP_SECRET to seal a client secret with.
func (s *Server) envSSO() bool { return s.ssoMgr == nil && s.Getenv("OIDC_ISSUER") != "" }

// envSSOSettings is OIDC_* as the manager's start.
func envSSOSettings(getenv func(string) string) ssoconfig.Settings {
	issuer := strings.TrimRight(getenv("OIDC_ISSUER"), "/")
	if issuer == "" {
		return ssoconfig.Settings{}
	}
	return ssoconfig.Settings{
		Enabled: true, Issuer: issuer + "/", ClientID: getenv("OIDC_CLIENT_ID"), ClientSecret: getenv("OIDC_CLIENT_SECRET"),
		ButtonLabel: envSSOName(getenv), Scopes: []string{"openid", "profile"},
	}
}

func envSSOName(getenv func(string) string) string {
	if n := getenv("OIDC_NAME"); n != "" {
		return n
	}
	return "SSO"
}

func (s *Server) oidcConfigured() bool {
	return s.envSSO() || (s.ssoMgr != nil && s.ssoMgr.Provider() != nil)
}

func (s *Server) oidcName() string {
	if s.ssoMgr != nil {
		return s.ssoMgr.ButtonLabel()
	}
	return envSSOName(s.Getenv)
}

// provider returns the cached gokit provider for the configured issuer. Building one performs no
// network I/O; discovery happens on first use, so callers that must fail at the redirect (ssoStart)
// force it with Metadata.
func (s *Server) provider() *gokitoidc.Provider {
	if !s.envSSO() {
		if s.ssoMgr == nil {
			return nil
		}
		return s.ssoMgr.Provider() // nil when an admin just turned SSO off
	}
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
		Scopes:       []string{"openid", "profile", "email", "groups"},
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

// GET /login/sso — `?client=mobile&code_challenge=<S256>` starts the phone flow
func (s *Server) ssoStart(c *ctx) {
	if !s.oidcConfigured() {
		http.NotFound(c.w, c.r)
		return
	}
	// The phone flow differs only in its handoff (a one-time code instead of a
	// cookie), so it shares every step here; the challenge is what makes that
	// handoff redeemable by this device alone — required for phones, and
	// meaningless on a web attempt, where the verifier never leaves this server.
	mobile := c.r.URL.Query().Get("client") == "mobile"
	challenge := c.r.URL.Query().Get("code_challenge")
	if mobile {
		if !validPKCEChallenge(challenge) {
			s.ssoFail(c, "A phone sign-in must bring a PKCE code_challenge.", 400)
			return
		}
	} else if challenge != "" {
		s.ssoFail(c, "code_challenge belongs to a phone sign-in.", 400)
		return
	}
	p := s.provider()
	if p == nil {
		http.NotFound(c.w, c.r)
		return
	}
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
	sealed, err := gokitoidc.SealFlow(flow, s.flowKey)
	if mobile {
		sealed, err = sealMobileFlow(s.flowKey, flow, challenge)
	}
	if err != nil {
		s.Log.Warn("SSO flow sealing failed", "err", err)
		s.ssoFail(c, "Single sign-on is unavailable right now. Sign in with your password.", 502)
		return
	}
	http.SetCookie(c.w, gokitoidc.FlowCookie(flowCookie, sealed, flowPath, false, flowMaxAge))
	c.redirect(loc)
}

// GET /login/sso/callback
func (s *Server) ssoCallback(c *ctx) {
	if !s.oidcConfigured() {
		http.NotFound(c.w, c.r)
		return
	}
	// Consume the flow cookie whatever happens next: one callback per attempt,
	// a replay or a failed state must not leave a usable flow behind. The phone
	// seal is tried first; anything it refuses falls back to gokit's web seal,
	// so the browser path decodes exactly as it always did.
	var flow gokitoidc.Flow
	mobile := false
	var challenge string
	if ck, err := c.r.Cookie(flowCookie); err == nil && ck.Value != "" {
		if mf, merr := openMobileFlow(s.flowKey, ck.Value); merr == nil {
			flow, mobile, challenge = mf.Flow, true, mf.Challenge
		} else if f, werr := gokitoidc.OpenFlow(ck.Value, s.flowKey, flowMaxAge); werr == nil {
			flow = f
		} else {
			s.Log.Warn("SSO flow cookie refused", "err", merr)
		}
	}
	http.SetCookie(c.w, gokitoidc.ClearCookie(flowCookie, flowPath, false))
	args := c.r.URL.Query()
	if args.Get("error") != "" {
		s.auditSignInFailed(c, "", "", "sso_refused")
		s.ssoRefused(c, mobile, "sso_refused", "Single sign-on was cancelled or refused.", 403)
		return
	}
	code := args.Get("code")
	hasFlow := flow.State != "" && flow.Verifier != ""
	if !hasFlow || code == "" || !gokitoidc.SameState(args.Get("state"), flow.State) {
		s.auditSignInFailed(c, "", "", "sso_state")
		s.ssoRefused(c, mobile, "sso_state", "That sign-in attempt expired. Try again.", 400)
		return
	}
	claims, err := s.exchange(c.Context(), code, flow.Verifier)
	if err != nil {
		// Discovery, exchange and userinfo failures all answered this page before gokit too:
		// from here the browser can only retry or use its password. The phone gets the same
		// message as a reason code on its redirect — its tab has nothing else to offer.
		s.Log.Warn("SSO code exchange failed", "err", err)
		s.auditSignInFailed(c, "", "", "sso_exchange")
		s.ssoRefused(c, mobile, "sso_exchange", "Single sign-on failed. Try again, or sign in with your password.", 502)
		return
	}
	username, _ := claims["preferred_username"].(string)
	username = strings.TrimSpace(username)
	role, err := s.roles.Resolve(claims)
	if err != nil { // rolemap.ErrNoGroup: membership in news-users / news-admins is the invitation
		s.Log.Info("SSO sign-in refused: in no news group", "username", username)
		s.auditSignInFailed(c, username, "", "sso_no_group")
		s.ssoRefused(c, mobile, "sso_no_group", "Your sign-in account is not in a group that may use news.", 403)
		return
	}
	subject, _ := claims["sub"].(string)
	if subject == "" {
		s.auditSignInFailed(c, username, "", "sso_no_account")
		s.ssoRefused(c, mobile, "sso_no_account", "The sign-in provider sent no subject.", 403)
		return
	}
	email, _ := gokitoidc.VerifiedEmail(claims) // "" unless the provider verified it
	u := s.ssoAccount(c.Context(), ssoIdentity{subject: subject, email: email, username: username}, role)
	if err := accounts.MaySignIn(u.Status); err != nil {
		s.auditSignInFailed(c, username, userIDString(u.ID), "sso_off")
		s.ssoRefused(c, mobile, "sso_off", accountOff, 403)
		return
	}
	if mobile { // the app redeems a one-time code for its session token; this leg never sets a cookie
		s.issueSSOCode(c, u, challenge)
		return
	}
	s.finishLogin(c, u, "oidc")
	s.Log.Info("SSO sign-in", "username", u.Username)
	c.redirect("/")
}

// exchange trades the code for a token and asks the provider who this is. Every failure —
// discovery (ErrDiscovery), the token endpoint (ErrExchange), userinfo (ErrUserinfo) — returns an
// error; ssoCallback answers all of them with the same retry page it always did.
func (s *Server) exchange(ctx context.Context, code, verifier string) (map[string]any, error) {
	p := s.provider()
	if p == nil {
		return nil, errors.New("SSO was turned off during the sign-in")
	}
	tok, err := p.Exchange(ctx, code, verifier)
	if err != nil {
		return nil, err
	}
	return p.Userinfo(ctx, tok.AccessToken)
}

func countAdmins(ctx context.Context, q querier) int64 {
	var n int64
	must(q.QueryRow(ctx, "SELECT count(*) FROM users WHERE role = 'admin' AND status = 'active'").Scan(&n))
	return n
}

// ssoIdentity is who the provider says signed in: its subject, the e-mail it verified ("" when
// none) and the user name it suggests ("" when none).
type ssoIdentity struct{ subject, email, username string }

// ssoAccount returns the account an SSO sign-in lands on: the one the subject is linked to; else
// the one with the verified e-mail; else, once, an account from before links were kept (no link,
// no e-mail) by its user name; else a new one (no usable password, sso_managed), named by the
// provider's user name unless a linked account has it, then by the subject. The subject and the
// e-mail are linked to the account every time. For sso_managed accounts the role follows the
// groups, except that the last admin is never demoted — someone must be able to fix settings.
func (s *Server) ssoAccount(ctx context.Context, id ssoIdentity, role string) *user {
	tx, err := s.DB.Begin(ctx)
	must(err)
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, "LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
	must(err)
	username := id.username
	u := s.userWhere(ctx, tx, "id = (SELECT user_id FROM user_sso WHERE subject = $1)", id.subject)
	if u == nil && id.email != "" {
		if u = s.userWhere(ctx, tx, "email = $1", id.email); u != nil && u.Status == accounts.Waiting {
			u = nil // nobody accepted that registration: an e-mail typed there opens nothing
		}
	}
	if u == nil && username != "" {
		u = s.userByName(ctx, tx, username)
		switch {
		case u != nil && u.Status == accounts.Waiting:
			// Somebody registered this name and nobody accepted it. The group decides now, and that
			// password must not open the account made for this person.
			_, err = tx.Exec(ctx, "DELETE FROM users WHERE id = $1", u.ID)
			must(err)
			u = nil
		case u != nil && linked(ctx, tx, u.ID):
			u, username = nil, id.subject // a user name never opens an account that is linked already
		}
	}
	if username == "" {
		username = id.subject
	}
	if u == nil {
		var id int64
		must(tx.QueryRow(ctx, `INSERT INTO users (username, password_hash, role, sso_managed) VALUES ($1, '', $2, true)
			RETURNING id`, username, role).Scan(&id))
		u = &user{ID: id, Username: username, Role: role, Status: accounts.Active}
		s.Log.Info("SSO sign-in created an account", "username", username, "role", role)
	} else if u.Role != role {
		var managed bool
		must(tx.QueryRow(ctx, "SELECT sso_managed FROM users WHERE id = $1", u.ID).Scan(&managed))
		if managed && !(u.Role == "admin" && countAdmins(ctx, tx) <= 1) {
			_, err = tx.Exec(ctx, "UPDATE users SET role = $1 WHERE id = $2", role, u.ID)
			must(err)
			u.Role = role
		}
	}
	_, err = tx.Exec(ctx, `INSERT INTO user_sso (subject, user_id) VALUES ($1, $2)
		ON CONFLICT (subject) DO UPDATE SET user_id = excluded.user_id`, id.subject, u.ID)
	must(err)
	if id.email != "" {
		_, err = tx.Exec(ctx, "UPDATE users SET email = '' WHERE email = $1 AND id <> $2", id.email, u.ID)
		must(err)
		_, err = tx.Exec(ctx, "UPDATE users SET email = $1 WHERE id = $2", id.email, u.ID)
		must(err)
	}
	must(tx.Commit(ctx))
	return u
}

// userWhere returns the one user matching the condition, or nil.
func (s *Server) userWhere(ctx context.Context, q querier, cond string, args ...any) *user {
	u, err := scanUser(q.QueryRow(ctx, "SELECT "+userCols+" FROM users WHERE "+cond, args...))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	must(err)
	return u
}

// linked reports whether a subject or a verified e-mail was ever recorded for the account.
func linked(ctx context.Context, q querier, id int64) bool {
	var yes bool
	must(q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM user_sso WHERE user_id = $1)
		OR EXISTS (SELECT 1 FROM users WHERE id = $1 AND email <> '')`, id).Scan(&yes))
	return yes
}
