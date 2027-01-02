package web

// SSO settings an admin edits in the app (gokit ssoconfig): GET/POST /api/v1/settings/sso and
// POST /api/v1/settings/sso/test. OIDC_* in the environment is used until an admin saves
// here. Without a usable APP_SECRET the panel is read-only and saving answers 409. The client
// secret is sealed at rest with a key derived from APP_SECRET and never leaves the server. Roles from groups live in oidc.go (ssoAccount).

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"

	"github.com/sxntixgo/gokit/audit"
	gokitoidc "github.com/sxntixgo/gokit/oidc"
	"github.com/sxntixgo/gokit/rolemap"
	"github.com/sxntixgo/gokit/session/sqlstore"
	"github.com/sxntixgo/gokit/ssoconfig"
	"github.com/sxntixgo/gokit/ssoconfig/sqlsso"
)

const (
	ssoSettingsTable = "sso_settings"
	ssoCallbackPath  = "/login/sso/callback"
	noKeyReason      = "Saving SSO settings in the app needs APP_SECRET set to a random value of at least 32 characters (openssl rand -base64 48). Until then, SSO can only come from OIDC_* environment variables."
)

// newSSOManager builds the manager, or explains why there is none. A stored secret that no longer
// opens (APP_SECRET rotated) is not fatal: SSO starts off and the panel asks for it again.
func newSSOManager(db *sql.DB, secret string, sink audit.Sink, log *slog.Logger) (*ssoconfig.Manager, string) {
	if len(secret) < 32 {
		return nil, noKeyReason
	}
	sealer, err := ssoconfig.NewSealer([]byte(secret))
	if err != nil {
		return nil, noKeyReason
	}
	mgr, err := ssoconfig.New(context.Background(), ssoconfig.Config{
		Store:       sqlsso.New(db, sqlstore.Postgres, ssoSettingsTable, sealer),
		Env:         envSSOSettings(os.Getenv),
		RedirectURL: ssoRedirectURL(os.Getenv),
		NeedScopes:  []string{"email", "groups"}, // e-mail finds people, groups decide who may sign in (Authelia sends them only when asked)
		Audit:       sink,
	})
	if err != nil {
		log.Error("SSO settings could not be loaded; in-app SSO is off", "err", err)
		return nil, "The saved SSO settings could not be read (is the database migrated?). Check the server log."
	}
	return mgr, ""
}

// ssoRedirectURL is OIDC_REDIRECT_URI, or PUBLIC_URL + the callback path.
func ssoRedirectURL(getenv func(string) string) string {
	if u := strings.TrimSpace(getenv("OIDC_REDIRECT_URI")); u != "" {
		return u
	}
	if base := strings.TrimRight(strings.TrimSpace(getenv("PUBLIC_URL")), "/"); base != "" {
		return base + ssoCallbackPath
	}
	return ""
}

// sessionCookieSecure decides the session cookie's Secure flag from the address
// the app advertises: an https PUBLIC_URL or OIDC_REDIRECT_URI means the reader
// only ever reaches it over TLS, so the 30-day cookie must never travel plain
// http. Schemes are case-insensitive (RFC 3986), hence the lowercase compare;
// nothing set — like http://localhost in dev — keeps the cookie usable over http.
func sessionCookieSecure(getenv func(string) string) bool {
	return strings.HasPrefix(strings.ToLower(ssoRedirectURL(getenv)), "https://")
}

// ssoRoles is the groups → role mapping; a malformed NEWS_SSO_GROUPS refuses every SSO sign-in
// (and says so in the log) rather than guessing.
func ssoRoles(log *slog.Logger) rolemap.Map {
	m, err := rolemap.FromEnv("news", os.Getenv)
	if err != nil {
		log.Error("NEWS_SSO_GROUPS is malformed; every SSO sign-in will be refused", "err", err)
		return rolemap.Map{}
	}
	for _, r := range m.Rules {
		if r.Role != "user" && r.Role != "admin" {
			log.Error("NEWS_SSO_GROUPS names a role news does not have; every SSO sign-in will be refused", "role", r.Role)
			return rolemap.Map{}
		}
	}
	return m
}

// ssoSettingsDoc is GET /settings/sso: the manager's View plus whether the panel can save.
type ssoSettingsDoc struct {
	ssoconfig.View
	Available         bool   `json:"available"`
	UnavailableReason string `json:"unavailable_reason"`
}

func (s *Server) ssoSettingsDoc() ssoSettingsDoc {
	if s.envSSO() {
		return ssoSettingsDoc{View: ssoconfig.View{
			Source: ssoconfig.SourceEnv, Enabled: true,
			Issuer: s.Getenv("OIDC_ISSUER"), ClientID: s.Getenv("OIDC_CLIENT_ID"),
			ButtonLabel: s.oidcName(), Scopes: []string{"openid", "profile"},
			HasSecret: s.Getenv("OIDC_CLIENT_SECRET") != "", RedirectURL: s.Getenv("OIDC_REDIRECT_URI"),
		}, Available: false, UnavailableReason: s.ssoUnavailable}
	}
	if s.ssoMgr == nil {
		reason := s.ssoUnavailable
		if reason == "" {
			reason = noKeyReason
		}
		return ssoSettingsDoc{View: ssoconfig.View{Source: "off", Scopes: []string{}}, UnavailableReason: reason}
	}
	v := s.ssoMgr.View()
	if v.Scopes == nil {
		v.Scopes = []string{}
	}
	return ssoSettingsDoc{View: v, Available: true}
}

func (s *Server) ssoSettingsGet(c *ctx) { c.json(s.ssoSettingsDoc()) }

func (s *Server) ssoSettingsSave(c *ctx) {
	if s.ssoMgr == nil {
		c.error(s.ssoSettingsDoc().UnavailableReason, 409)
		return
	}
	var patch ssoconfig.Patch
	if err := json.NewDecoder(http.MaxBytesReader(c.w, c.r.Body, 64<<10)).Decode(&patch); err != nil {
		c.error("Send the settings as a JSON object.", 400)
		return
	}
	_, err := s.ssoMgr.Update(c.Context(), strconv.FormatInt(c.userID, 10), patch)
	var ve *ssoconfig.ValidationError
	switch {
	case errors.As(err, &ve):
		writeJSON(c.w, 400, map[string]any{"error": ve.Reason, "field": ve.Field, "status": 400})
	case errors.Is(err, gokitoidc.ErrDiscovery):
		c.error("The issuer did not answer OIDC discovery. Check the URL with Test first.", 502)
	case err != nil:
		s.Log.Error("SSO settings save failed", "err", err)
		c.error("Saving the SSO settings failed.", 500)
	default:
		c.json(s.ssoSettingsDoc())
	}
}

func (s *Server) ssoSettingsTest(c *ctx) {
	if s.ssoMgr == nil {
		c.error(s.ssoSettingsDoc().UnavailableReason, 409)
		return
	}
	issuer := strings.TrimSpace(str(c.body(), "issuer"))
	if issuer == "" {
		writeJSON(c.w, 400, map[string]any{"error": "Enter the issuer URL.", "field": "issuer", "status": 400})
		return
	}
	meta, err := s.ssoMgr.Test(c.Context(), issuer)
	if err != nil {
		c.error("The issuer did not answer OIDC discovery.", 502)
		return
	}
	c.json(map[string]any{"ok": true, "authorization_endpoint": meta.AuthorizationEndpoint})
}
